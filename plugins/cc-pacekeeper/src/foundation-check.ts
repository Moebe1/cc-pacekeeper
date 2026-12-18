/**
 * The foundation check: a save that leaves out a rule or a decision gets it
 * back. Compares the Constraints and Decisions items of the previous
 * checkpoint with the new body; items missing from the new body are put back,
 * word for word, at the start of their section (`keepDropped`), unless the
 * save lets one go with `--drop "<words>"` (`resolveDrops`).
 *
 * An item is a bullet (with its wrapped lines) or a paragraph. A line ending
 * in a colon, or a `###` sub-heading, is a LABEL, not an item: it governs the
 * items under it, and a line put back comes with its labels in front
 * (`- [under "Rejected, do not retry:"] one giant index`), so it can never
 * read as the opposite. Lines cut by the resume view are not items. Matching is by content words (stopwords and plurals removed),
 * measured (on the text without its labels) as the share of the OLD item's
 * words found in a new item of
 * Constraints or Decisions (moving between them is free; words in other
 * sections do not count, they hid real losses):
 *   - identical ignoring case and punctuation: kept;
 *   - at least 0.5 (0.8 when both lines start with a different `label:`; lines
 *     with the same `label:` always pair): the line changed (reworded, new
 *     value, flipped negation): listed, not re-added. The same text under a
 *     label that means something else is listed as changed too;
 *   - else missing.
 * Pairing is one to one, best match first, so a surviving look-alike (or a
 * numbered neighbour) cannot hide a rule that disappeared.
 */
export interface FoundationLine {
    section: string;
    /** The line's text without its labels. */
    was: string;
    /** The labels that govern it, outermost first. */
    label: string[];
    /** The original lines with the labels in front, ready to be put back. */
    raw: string;
}
/** `Never do any of these: → edit the production config`. */
export const describeLine = (l: { was: string; label: string[] }): string => (l.label.length > 0 ? `${l.label.join(' › ')} → ${l.was}` : l.was);
export interface FoundationDiff {
    /** Old lines that a new line rewrites or updates (or moves to another label): saved, but listed. */
    changed: { section: string; was: string; now: string; wasLabel: string[]; nowLabel: string[] }[];
    /** Old lines with nothing like them in the new body. */
    dropped: FoundationLine[];
}

/** Marks lines pacekeeper put back; it is never a rule, however it is copied or reworded. */
export const KEPT_MARKER = '[pacekeeper kept these lines from an earlier save, each with the heading it was under; if a line below replaces one, the newer line wins]';
const isMarker = (l: string): boolean => /^\s*(?:[-*+]\s+)?\[?\s*pacekeeper kept\b/i.test(l);

const STOP = new Set(('a an the to of in on for and or but is are be was were it its this that with as at by from no not never always must ' +
    'should do does did dont don t can cannot will would only any all if then so than into via per we you our i').split(' '));

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
const tokens = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Lowercase words only: case and punctuation do not make a change. */
const keyOf = (s: string): string => tokens(s).join(' ');
const hasRun = (haystackKey: string, key: string): boolean => key !== '' && ` ${haystackKey} `.includes(` ${key} `);

function stem(w: string): string {
    if (w.length <= 3 || w.endsWith('ss')) return w;
    if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
    if (/(sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
    return w.endsWith('s') ? w.slice(0, -1) : w;
}

/** Content words of a line; all its words when it has no content word. */
function words(s: string): Set<string> {
    const all = tokens(s).map(stem);
    const content = all.filter(w => !STOP.has(w));
    return new Set(content.length > 0 ? content : all);
}

const share = (old: Set<string>, now: Set<string>): number =>
    old.size === 0 || (old.size === 1 && now.size > 3) // a one-word rule is not carried by a long line that mentions the word
        ? 0
        : [...old].filter(w => now.has(w)).length / old.size;

const label = (t: string): string | null => { const m = /^([^:]{1,40}):\s/.exec(t); return m ? keyOf(m[1]!) : null; };
const isBullet = (l: string): boolean => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l);
const isCut = (t: string): boolean => /…cut\]|\(\d+ (?:later|earlier) lines? not shown\)/.test(t);
const isRule = (t: string): boolean => t !== '' && !/^(none|n\/a|-)\.?$/i.test(t) && !/^<[^>]*>$/.test(t) && !t.endsWith(':') && !isCut(t);

/** `## Key decisions` is the Decisions section, `## Hard constraints` the Constraints one; `## Open questions (decisions needed)` is neither. */
const sectionOf = (heading: string): string | undefined => {
    const h = heading.replace(/\s*\([^)]*\)\s*$/, '');
    const m = /\b(constraint|decision)s?\b/i.exec(h);
    return m && !/\b(questions?|status|todo|next)\b/i.test(h) ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}s` : undefined;
};
const SECTIONS = ['Constraints', 'Decisions'];

/** 'f' inside or on a code fence, 'h' a `## ` heading, 't' text. An unclosed fence ends at the next Constraints/Decisions heading. */
function structure(lines: string[]): ('f' | 'h' | 't')[] {
    let fence = false;
    return lines.map(l => {
        if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return 'f'; }
        if (/^## /.test(l) && (!fence || sectionOf(l))) { fence = false; return 'h'; }
        return fence ? 'f' : 't';
    });
}

interface Item { section: string; text: string; raw: string; label: string[]; prefixed: boolean }

const PREFIX = /^\[under ("(?:[^"\\]|\\.)*"(?: › "(?:[^"\\]|\\.)*")*)\]\s+/;
const prefixOf = (label: string[]): string => `[under ${label.map(l => JSON.stringify(l.length > 160 ? `${l.slice(0, 159)}…` : l)).join(' › ')}]`;
/** Headings are compared by their exact words (case, punctuation and emphasis ignored): "Approved by the user" and "Not approved by the user" differ. */
const sameLabel = (a: string[], b: string[]): boolean => keyOf(a.join(' ')) === keyOf(b.join(' '));

const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const EMPH = /^(\*\*|__|\*|_|`)(.+?)\1(:?)$/;
/** The text without a bold, italic or code wrapper around the whole of it (`**Rejected:**`, `**Rejected**:`, `_Rejected:_`). */
const unwrap = (t: string): string => { const m = EMPH.exec(t); return m ? `${m[2]}${m[3] && !m[2]!.endsWith(':') ? ':' : ''}` : t; };

/** Items under Constraints and Decisions, each with the labels that govern it. */
export function itemsOf(body: string): Item[] {
    const lines = body.replace(/\r\n?/g, '\n').split('\n');
    const kinds = structure(lines);
    const out: Item[] = [];
    let section = '';
    let want = false;
    let cur: { text: string[]; raw: string[]; indent: number; label: string[]; prefixed: boolean; para: boolean; last: number } | null = null;
    // Labels in force. One that ends in a colon, is a bullet, a `###` heading or a line in bold or italic is explicit; a plain line that merely
    // introduces a list is weak and ends at the next plain paragraph. A label governs items at its own indentation and deeper, and ends at a
    // free-standing paragraph (after an empty line, at its own indentation or shallower) that follows a list under it: that paragraph is not
    // under the heading, and a wrong heading can reverse a rule as surely as a missing one. A paragraph before any list item stays under it.
    let stack: { indent: number; text: string; weak: boolean; list: boolean }[] = [];
    const eff = (e: { indent: number }): number => Math.max(e.indent, 0);
    const push = (indent: number, text: string, weak: boolean): void => {
        // a plain introducer never replaces an explicit heading: the list belongs to both
        while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent && !(weak && !stack[stack.length - 1]!.weak)) stack.pop();
        stack.push({ indent, text, weak, list: false });
    };
    const listFollows = (i: number): boolean => {
        for (let j = i + 1; j < lines.length; j++) if (lines[j]!.trim() !== '') return kinds[j] === 't' && BULLET.test(lines[j]!);
        return false;
    };
    const flush = (): void => {
        if (!cur) return;
        const t = norm(cur.text.join(' '));
        const c = unwrap(t);
        const explicit = c !== t || c.endsWith(':');
        if (isRule(c)) out.push({ section, text: c, raw: cur.raw.join('\n'), label: cur.label, prefixed: cur.prefixed });
        if (cur.para && (explicit || listFollows(cur.last))) push(cur.indent, c, !explicit);
        cur = null;
    };
    let blank = false;
    lines.forEach((l, i) => {
        if (kinds[i] === 'f') { flush(); blank = false; return; }
        if (kinds[i] === 'h') {
            flush();
            blank = false;
            stack = [];
            const name = sectionOf(l.slice(3));
            want = name !== undefined;
            if (name !== undefined) section = name;
            return;
        }
        if (!want) return;
        // a list item waits across an empty line: indented text after it can still belong to it
        if (l.trim() === '') { if (cur && !cur.para) blank = true; else { flush(); blank = true; } return; }
        const blankBefore = blank;
        blank = false;
        if (isMarker(l)) { flush(); return; }
        const h = /^(#{3,})\s+(.*)$/.exec(l);
        const b = BULLET.exec(l);
        const indent = (b ? b[1]! : /^\s*/.exec(l)![0]).length;
        const text = b ? b[2]! : l.trim();
        if (cur && !cur.para && blankBefore && !h && !b && indent > cur.indent) { cur.raw.push('', l); cur.text.push(text); cur.last = i; return; }
        if (blankBefore) flush();
        if (h) { flush(); push(h[1]!.length - 10, h[2]!.trim(), false); return; }
        // a heading line is complete in itself: the paragraph under it starts a new item, it is not a lazy continuation
        const headingLine = cur !== null && cur.para && ((t) => unwrap(t) !== t || t.endsWith(':'))(norm(cur.text.join(' ')));
        if (!b && cur && !headingLine && !(unwrap(text).endsWith(':') && indent <= cur.indent)) { cur.text.push(text); cur.raw.push(l); cur.last = i; return; }
        flush();
        if (b) for (const e of stack) if (eff(e) <= indent) e.list = true;
        if (b && unwrap(text).endsWith(':')) { push(indent, unwrap(text), false); return; }
        // a `###` heading (negative indent) governs its whole section: no paragraph ends it, only the next heading of the same or a shallower level
        if (!b) stack = stack.filter(e => e.indent < 0 || (!e.weak && eff(e) <= indent && !(blankBefore && e.list && eff(e) >= indent)));
        else while (stack.length > 0 && stack[stack.length - 1]!.indent > indent) stack.pop();
        const pm = PREFIX.exec(text);
        cur = pm
            ? { text: [text.slice(pm[0].length)], raw: [l], indent, label: [...pm[1]!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => JSON.parse(`"${x[1]}"`) as string), prefixed: true, para: !b, last: i }
            : { text: [text], raw: [l], indent, label: stack.map(e => e.text), prefixed: false, para: !b, last: i };
    });
    flush();
    return out;
}

/** The item's original lines with its labels in front (unless they already are). */
function withLabels(it: Item): string {
    if (it.label.length === 0 || it.prefixed) return it.raw;
    const [first, ...rest] = it.raw.split('\n');
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+|\s*)(.*)$/.exec(first!)!;
    return [`${m[1]}${prefixOf(it.label)} ${m[2]}`, ...rest].join('\n');
}

/** One new item stands in for one old item, best match first (identical text first). */
export function pairItems(prev: Item[], next: Item[]): Map<number, { j: number; s: number }> {
    const nextW = next.map(n => words(n.text));
    const pairs: { i: number; j: number; s: number; rank: number }[] = [];
    prev.forEach((p, i) => {
        const pw = words(p.text);
        const pl = label(p.text);
        nextW.forEach((nw, j) => {
            const nl = label(next[j]!.text);
            const same = keyOf(next[j]!.text) === keyOf(p.text);
            const s = same ? 2 : pl !== null && pl === nl ? Math.max(0.6, share(pw, nw)) : share(pw, nw);
            if (s >= (pl !== null && nl !== null && pl !== nl ? 0.8 : 0.5)) pairs.push({ i, j, s, rank: s + (sameLabel(p.label, next[j]!.label) ? 0.01 : 0) });
        });
    });
    pairs.sort((a, b) => b.rank - a.rank || a.i - b.i);
    const matched = new Map<number, { j: number; s: number }>();
    const taken = new Set<number>();
    for (const { i, j, s } of pairs) {
        if (matched.has(i) || taken.has(j)) continue;
        matched.set(i, { j, s });
        taken.add(j);
    }
    return matched;
}

export function foundationDiff(prevBody: string, nextBody: string): FoundationDiff {
    const diff: FoundationDiff = { changed: [], dropped: [] };
    const prev = itemsOf(prevBody);
    const next = itemsOf(nextBody);
    const matched = pairItems(prev, next);
    prev.forEach((p, i) => {
        const m = matched.get(i);
        if (!m) diff.dropped.push({ section: p.section, was: p.text, label: p.label, raw: withLabels(p) });
        else if (m.s < 2 || !sameLabel(p.label, next[m.j]!.label)) diff.changed.push({ section: p.section, was: p.text, now: next[m.j]!.text, wasLabel: p.label, nowLabel: next[m.j]!.label });
    });
    return diff;
}

/** foundationDiff that can never block a save: an error means "no opinion". */
export function safeFoundationDiff(prevBody: string, nextBody: string): FoundationDiff | null {
    try { return foundationDiff(prevBody, nextBody); } catch { return null; }
}

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/**
 * Apply the `--drop` arguments to the missing lines. Each argument's words,
 * ignoring case and punctuation, must appear as a run in exactly one missing
 * line: that line is let go. Anything else drops nothing and says why.
 */
export function resolveDrops(missing: FoundationLine[], drops: string[], body: string): { keep: FoundationLine[]; letGo: FoundationLine[]; notes: string[] } {
    const letGo = new Set<FoundationLine>();
    const notes: string[] = [];
    const list = (ls: { text: string }[]): string => ls.slice(0, 5).map(l => `\n    ${cut(l.text, 100)}`).join('') + (ls.length > 5 ? `\n    ... and ${ls.length - 5} more` : '');
    for (const d of drops) {
        const key = keyOf(d);
        const toks = tokens(d);
        if (toks.length < 2 && (toks.length === 0 || STOP.has(toks[0]!))) { notes.push(`--drop "${d}" is too short to name one line, so nothing was dropped; use at least two words, or one distinctive word.`); continue; }
        const hits = missing.filter(m => hasRun(keyOf(m.was), key));
        // the same text under the same label (say once in each section) is one rule
        if (hits.length >= 1 && hits.every(h => keyOf(h.was) === keyOf(hits[0]!.was) && sameLabel(h.label, hits[0]!.label))) { hits.forEach(h => letGo.add(h)); continue; }
        if (hits.length > 1) { notes.push(`--drop "${d}" matches ${hits.length} lines, so none was dropped; use more of the words. It could mean:${list(hits.map(h => ({ text: describeLine(h) })))}`); continue; }
        const inBody = itemsOf(body).find(it => hasRun(keyOf(it.text), key));
        notes.push(inBody
            ? `--drop "${d}" matches a line that is still in the body, so nothing was dropped; remove it from the body itself: ${cut(inBody.text, 100)}`
            : `--drop "${d}" matches none of the kept lines, so nothing was dropped.${key && missing.length > 0 ? ` The kept lines are:${list(missing.map(m => ({ text: describeLine(m) })))}` : ''}`);
    }
    return { keep: missing.filter(m => !letGo.has(m)), letGo: [...letGo], notes };
}

/** A few consecutive words of the first kept line that appear in no other kept line, for the example in the message. */
export function exampleDrop(missing: FoundationLine[]): string {
    const toks = missing[0]?.was.match(/[\p{L}\p{N}]+/gu) ?? [];
    for (const len of [3, 4, 2, 5]) {
        for (let s = 0; s + len <= toks.length; s++) {
            const run = toks.slice(s, s + len).join(' ');
            if (missing.filter(m => hasRun(keyOf(m.was), keyOf(run))).length === 1) return run;
        }
    }
    return toks.slice(0, 3).join(' ');
}

const dedent = (raw: string): string => {
    const ls = raw.split('\n');
    const ind = /^\s*/.exec(ls[0]!)![0].length;
    return ls.map(l => l.slice(Math.min(ind, /^\s*/.exec(l)![0].length))).join('\n');
};
/**
 * The body with the missing lines put back, word for word, at the start of
 * their sections under one marker (a missing section is created at the end of
 * the body; a section holding only `none` or a placeholder loses those lines
 * so it reads sensibly). Kept bullets lose their indentation so they do not
 * become children of another line; kept plain lines are separated by blank
 * lines so they do not merge. Nothing else in the body is touched.
 */
export function keepDropped(body: string, dropped: FoundationLine[]): string {
    const eol = body.includes('\r\n') ? '\r\n' : '\n';
    let lines = body.replace(/\r\n?/g, '\n').split('\n');
    for (const section of SECTIONS) {
        const raws = dropped.filter(d => d.section === section).map(d => dedent(d.raw));
        if (raws.length === 0) continue;
        const block = raws.flatMap((r, k) => {
            const ls = r.split('\n');
            return k > 0 && !(isBullet(raws[k - 1]!) && isBullet(r)) ? ['', ...ls] : ls;
        });
        const kinds = structure(lines);
        const h = lines.findIndex((l, i) => kinds[i] === 'h' && sectionOf(l.slice(3)) === section);
        if (h < 0) {
            while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
            lines = [...lines, '', `## ${section}`, KEPT_MARKER, ...block, ''];
            continue;
        }
        let end = kinds.findIndex((k, i) => i > h && k === 'h');
        if (end < 0) end = lines.length;
        let content = lines.slice(h + 1, end);
        let trail = 0;
        while (content.length > 0 && content[content.length - 1]!.trim() === '') { content.pop(); trail++; }
        if (!content.some(l => isRule(norm(l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))) && !isMarker(l))) content = content.filter(isMarker);
        const m = content.findIndex(isMarker);
        const at = m >= 0 ? m + 1 : 0;
        const rest = content.slice(at);
        content = [...content.slice(0, at), ...(m >= 0 ? [] : [KEPT_MARKER]), ...block, ...(rest[0] !== undefined && rest[0].trim() !== '' && (m < 0 || !(isBullet(block[block.length - 1]!) && isBullet(rest[0]))) ? [''] : []), ...rest];
        lines = [...lines.slice(0, h + 1), ...content, ...Array<string>(end < lines.length ? Math.max(trail, 1) : trail).fill(''), ...lines.slice(end)];
    }
    return lines.join(eol);
}

/** keepDropped that saves Claude's body unchanged if anything goes wrong. */
export function safeKeepDropped(body: string, dropped: FoundationLine[]): string {
    try { return keepDropped(body, dropped); } catch { return body; }
}
