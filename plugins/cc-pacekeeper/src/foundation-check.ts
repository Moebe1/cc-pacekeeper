/**
 * The foundation check: a save that leaves out a rule or a decision gets it
 * back. Compares the Constraints and Decisions items of the previous
 * checkpoint with the new body; items missing from the new body are put back,
 * word for word, at the start of their section (`keepDropped`), unless the
 * save lets one go with `--drop "<words>"` (`resolveDrops`).
 *
 * An item is a bullet (with its wrapped lines) or a paragraph; group labels
 * ending in a colon, sub-headings and lines cut by the resume view are not
 * items. Matching is by content words (stopwords and plurals removed),
 * measured as the share of the OLD item's words found in a new item of
 * Constraints or Decisions (moving between them is free; words in other
 * sections do not count, they hid real losses):
 *   - identical ignoring case and punctuation: kept;
 *   - at least 0.5 (0.8 when both lines start with a different `label:`): the
 *     line changed (reworded, new value, flipped negation): listed, not re-added;
 *   - else missing.
 * Pairing is one to one, best match first, so a surviving look-alike (or a
 * numbered neighbour) cannot hide a rule that disappeared.
 */
export interface FoundationLine { section: string; was: string; raw: string }
export interface FoundationDiff {
    /** Old lines that a new line rewrites or updates: saved, but listed. */
    changed: { section: string; was: string; now: string }[];
    /** Old lines with nothing like them in the new body. */
    dropped: FoundationLine[];
}

/** Marks lines pacekeeper put back; it is never a rule, however it is copied or reworded. */
export const KEPT_MARKER = '[pacekeeper kept these from an earlier save, up to the blank line; if a line below replaces one, the newer line wins]';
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

/** `## Key decisions` is the Decisions section, `## Hard constraints` the Constraints one. */
const sectionOf = (heading: string): string | undefined => {
    const m = /\b(constraint|decision)s?\b/i.exec(heading);
    return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1).toLowerCase()}s` : undefined;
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

interface Item { section: string; text: string; raw: string }

/** Items under Constraints and Decisions. */
export function itemsOf(body: string): Item[] {
    const lines = body.replace(/\r\n?/g, '\n').split('\n');
    const kinds = structure(lines);
    const out: Item[] = [];
    let section = '';
    let want = false;
    let cur: { text: string[]; raw: string[] } | null = null;
    const flush = (): void => {
        if (cur) { const t = norm(cur.text.join(' ')); if (isRule(t)) out.push({ section, text: t, raw: cur.raw.join('\n') }); }
        cur = null;
    };
    lines.forEach((l, i) => {
        if (kinds[i] === 'f') { flush(); return; }
        if (kinds[i] === 'h') {
            flush();
            const name = sectionOf(l.slice(3));
            want = name !== undefined;
            if (name !== undefined) section = name;
            return;
        }
        if (!want) return;
        if (l.trim() === '' || isMarker(l) || /^#{3,}\s/.test(l)) { flush(); return; }
        const b = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
        if (b) { flush(); cur = { text: [b[1]!], raw: [l] }; }
        else if (cur) { cur.text.push(l.trim()); cur.raw.push(l); }
        else cur = { text: [l.trim()], raw: [l] };
    });
    flush();
    return out;
}

/** One new item stands in for one old item, best match first (identical text first). */
export function pairItems(prev: Item[], next: Item[]): Map<number, { j: number; s: number }> {
    const nextW = next.map(n => words(n.text));
    const pairs: { i: number; j: number; s: number }[] = [];
    prev.forEach((p, i) => {
        const pw = words(p.text);
        const pl = label(p.text);
        nextW.forEach((nw, j) => {
            const nl = label(next[j]!.text);
            const s = keyOf(next[j]!.text) === keyOf(p.text) ? 2 : share(pw, nw);
            if (s >= (pl !== null && nl !== null && pl !== nl ? 0.8 : 0.5)) pairs.push({ i, j, s });
        });
    });
    pairs.sort((a, b) => b.s - a.s || a.i - b.i);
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
        if (!m) diff.dropped.push({ section: p.section, was: p.text, raw: p.raw });
        else if (m.s < 2) diff.changed.push({ section: p.section, was: p.text, now: next[m.j]!.text });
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
        const hits = missing.filter(m => hasRun(keyOf(m.was), key));
        if (hits.length === 1) { letGo.add(hits[0]!); continue; }
        if (hits.length > 1) { notes.push(`--drop "${d}" matches ${hits.length} lines, so none was dropped; use more of the words. It could mean:${list(hits.map(h => ({ text: h.was })))}`); continue; }
        const inBody = itemsOf(body).find(it => hasRun(keyOf(it.text), key));
        notes.push(inBody
            ? `--drop "${d}" matches a line that is still in the body, so nothing was dropped; remove it from the body itself: ${cut(inBody.text, 100)}`
            : `--drop "${d}" matches none of the kept lines, so nothing was dropped.${key && missing.length > 0 ? ` The kept lines are:${list(missing.map(m => ({ text: m.was })))}` : ''}`);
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
