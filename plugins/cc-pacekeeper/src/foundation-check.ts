/**
 * The foundation check: a save that leaves out a rule or a decision gets it
 * back. Compares the Constraints and Decisions items of the previous
 * checkpoint with the new body; items missing from the new body are appended,
 * word for word, to the end of their section (`keepDropped`), unless the save
 * says `--dropped-ok`.
 *
 * An item is a bullet (with its wrapped lines) or a paragraph. Matching is by
 * content words (stopwords and plurals removed), measured as the share of the
 * OLD item's words found in a new item of Constraints or Decisions (either:
 * moving between them is free):
 *   - identical (ignoring case and punctuation): kept;
 *   - at least 0.5 in a new item: changed (a reworded line, a new value, a
 *     flipped negation), listed but not re-added;
 *   - else missing. Words in other sections do not count: they hid real losses.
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

/** Marks lines pacekeeper added back; it is not a rule and is never compared. */
export const KEPT_MARKER = '[pacekeeper kept these from the previous save]';

const SECTIONS = ['Constraints', 'Decisions'];
const STOP = new Set(('a an the to of in on for and or but is are be was were it its this that with as at by from no not never always must ' +
    'should do does did dont don t can cannot will would only any all if then so than into via per we you our i').split(' '));

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

function stem(w: string): string {
    if (w.length <= 3 || w.endsWith('ss')) return w;
    if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
    if (/(sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
    return w.endsWith('s') ? w.slice(0, -1) : w;
}

/** Content words of a line; all its words when it has no content word. */
function words(s: string): Set<string> {
    const all = (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
    const content = all.filter(w => !STOP.has(w));
    return new Set(content.length > 0 ? content : all);
}

const share = (old: Set<string>, now: Set<string>): number =>
    old.size === 0 || (old.size === 1 && now.size > 3) // a one-word rule is not carried by a long line that mentions the word
        ? 0
        : [...old].filter(w => now.has(w)).length / old.size;

const isRule = (t: string): boolean => t !== '' && !/^(none|n\/a|-)\.?$/i.test(t) && !/^<[^>]*>$/.test(t);

interface Item { section: string; text: string; raw: string }

/** Lowercase words only: case and punctuation do not make a change. */
const keyOf = (s: string): string => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

/** Items under Constraints and Decisions. */
function itemsOf(body: string): Item[] {
    const out: Item[] = [];
    let section = '';
    let want = false;
    let fence = false;
    let cur: { text: string[]; raw: string[] } | null = null;
    const flush = (): void => {
        if (cur) { const t = norm(cur.text.join(' ')); if (isRule(t)) out.push({ section, text: t, raw: cur.raw.join('\n') }); }
        cur = null;
    };
    for (const l of body.split('\n')) {
        if (/^\s*(```|~~~)/.test(l)) { fence = !fence; flush(); continue; }
        if (fence) continue;
        const h = /^## (.*)$/.exec(l);
        if (h) {
            flush();
            const name = SECTIONS.find(s => new RegExp(`^${s}\\b`, 'i').test(h[1]!.trim()));
            want = name !== undefined;
            if (name !== undefined) section = name;
            continue;
        }
        if (!want) continue;
        if (l.trim() === '') { flush(); continue; }
        if (l.trim() === KEPT_MARKER) { flush(); continue; }
        const b = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
        if (b) { flush(); cur = { text: [b[1]!], raw: [l] }; }
        else if (cur) { cur.text.push(l.trim()); cur.raw.push(l); }
        else cur = { text: [l.trim()], raw: [l] };
    }
    flush();
    return out;
}

export function foundationDiff(prevBody: string, nextBody: string): FoundationDiff {
    const diff: FoundationDiff = { changed: [], dropped: [] };
    const prev = itemsOf(prevBody);
    if (prev.length === 0) return diff;
    const next = itemsOf(nextBody);
    const nextW = next.map(n => words(n.text));
    // One new line stands in for one old line, best match first (identical text first).
    // A look-alike that survives cannot hide a rule that disappeared; two old
    // lines merged into one new line leave one of them to be kept as an extra.
    const pairs: { i: number; j: number; s: number }[] = [];
    prev.forEach((p, i) => {
        const pw = words(p.text);
        nextW.forEach((nw, j) => {
            const s = keyOf(next[j]!.text) === keyOf(p.text) ? 2 : share(pw, nw);
            if (s >= 0.5) pairs.push({ i, j, s });
        });
    });
    pairs.sort((a, b) => b.s - a.s || a.i - b.i);
    const matched = new Set<number>();
    const taken = new Set<number>();
    for (const { i, j, s } of pairs) {
        if (matched.has(i) || taken.has(j)) continue;
        matched.add(i); taken.add(j);
        if (s < 2) diff.changed.push({ section: prev[i]!.section, was: prev[i]!.text, now: next[j]!.text });
    }
    prev.forEach((p, i) => { if (!matched.has(i)) diff.dropped.push({ section: p.section, was: p.text, raw: p.raw }); });
    return diff;
}

/** foundationDiff that can never block a save: an error means "no opinion". */
export function safeFoundationDiff(prevBody: string, nextBody: string): FoundationDiff | null {
    try { return foundationDiff(prevBody, nextBody); } catch { return null; }
}

/**
 * The body with the missing lines appended, word for word, to the end of their
 * sections under one marker (a missing section is created at the end of the
 * body; a section holding only `none` or a placeholder loses those lines so it
 * reads sensibly). Nothing else in the body is touched.
 */
export function keepDropped(body: string, dropped: FoundationLine[]): string {
    let lines = body.split('\n');
    for (const section of SECTIONS) {
        const raws = dropped.filter(d => d.section === section).map(d => d.raw);
        if (raws.length === 0) continue;
        const heading = new RegExp(`^## ${section}\\b`, 'i');
        let fence = false;
        let h = -1;
        let end = lines.length;
        for (let i = 0; i < lines.length; i++) {
            if (/^\s*(```|~~~)/.test(lines[i]!)) { fence = !fence; continue; }
            if (fence || !/^## /.test(lines[i]!)) continue;
            if (h >= 0) { end = i; break; }
            if (heading.test(lines[i]!)) h = i;
        }
        const added = raws.flatMap(r => r.split('\n'));
        if (h < 0) {
            while (lines.length > 0 && lines[lines.length - 1]!.trim() === '') lines.pop();
            lines = [...lines, '', `## ${section}`, KEPT_MARKER, ...added, ''];
            continue;
        }
        let content = lines.slice(h + 1, end);
        let trail = 0;
        while (content.length > 0 && content[content.length - 1]!.trim() === '') { content.pop(); trail++; }
        const hasMarker = content.some(l => l.trim() === KEPT_MARKER);
        if (!content.some(l => l.trim() !== '' && l.trim() !== KEPT_MARKER && isRule(norm(l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))))) {
            content = content.filter(l => l.trim() === KEPT_MARKER);
        }
        content = [...content, ...(hasMarker || content.some(l => l.trim() === KEPT_MARKER) ? [] : [KEPT_MARKER]), ...added];
        lines = [...lines.slice(0, h + 1), ...content, ...Array(end < lines.length ? Math.max(trail, 1) : trail).fill(''), ...lines.slice(end)];
    }
    return lines.join('\n');
}

/** keepDropped that saves Claude's body unchanged if anything goes wrong. */
export function safeKeepDropped(body: string, dropped: FoundationLine[]): string {
    try { return keepDropped(body, dropped); } catch { return body; }
}
