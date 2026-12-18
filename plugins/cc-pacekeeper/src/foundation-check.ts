/**
 * The foundation check: a save that silently drops a rule or a decision is
 * refused until Claude confirms it. Compares the Constraints and Decisions
 * items of the previous checkpoint with the new body.
 *
 * An item is a bullet (with its wrapped lines) or a paragraph. Matching is by
 * content words (stopwords and plurals removed), measured as the share of the
 * OLD item's words found in a new item:
 *   - at least 0.8 in any new item: kept (verbatim, shortened or merged);
 *   - at least 0.5 in a new item no other old item claimed: changed (a
 *     reworded line or a new value), one new item per old one, best first, so
 *     a surviving look-alike cannot hide a rule that disappeared;
 *   - else, at least 0.8 (and two content words) in a line of any OTHER
 *     section: moved there, kept;
 *   - else dropped.
 * A rule moved between Constraints and Decisions is just a match in the other
 * section's items.
 */
export interface FoundationLine { section: string; was: string }
export interface FoundationDiff {
    /** Old lines that a new line rewrites or updates: saved, but reported. */
    changed: { section: string; was: string; now: string }[];
    /** Old lines with nothing like them in the new body: the save is refused until confirmed. */
    dropped: FoundationLine[];
}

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

interface Item { section: string; text: string }

/** Items of the body: those under Constraints/Decisions (`inside`) or everywhere else. */
function itemsOf(body: string, inside: boolean): Item[] {
    const out: Item[] = [];
    let section = '';
    let want = !inside; // before the first heading counts as "elsewhere"
    let fence = false;
    let cur: string[] | null = null;
    const flush = (): void => {
        if (cur) { const t = norm(cur.join(' ')); if (isRule(t)) out.push({ section, text: t }); }
        cur = null;
    };
    for (const l of body.split('\n')) {
        if (/^\s*(```|~~~)/.test(l)) { fence = !fence; flush(); continue; }
        if (fence) continue;
        const h = /^## (.*)$/.exec(l);
        if (h) {
            flush();
            const name = SECTIONS.find(s => new RegExp(`^${s}\\b`, 'i').test(h[1]!.trim()));
            section = name ?? h[1]!.trim();
            want = inside ? name !== undefined : name === undefined;
            if (name !== undefined) section = name;
            continue;
        }
        if (!want) continue;
        if (l.trim() === '') { flush(); continue; }
        const b = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
        if (b) { flush(); cur = [b[1]!]; }
        else if (cur) cur.push(l.trim());
        else cur = [l.trim()];
    }
    flush();
    return out;
}

export function foundationDiff(prevBody: string, nextBody: string): FoundationDiff {
    const diff: FoundationDiff = { changed: [], dropped: [] };
    const prev = itemsOf(prevBody, true);
    if (prev.length === 0) return diff;
    const next = itemsOf(nextBody, true);
    const elsewhere = itemsOf(nextBody, false);
    const nextW = next.map(n => words(n.text));
    const claimed = new Set<number>();
    const pending: number[] = [];
    // 1. Kept: verbatim, shortened or merged.
    prev.forEach((p, i) => {
        const pw = words(p.text);
        let best = -1, bestScore = 0;
        nextW.forEach((nw, j) => { const s = next[j]!.text === p.text ? 2 : share(pw, nw); if (s > bestScore) { best = j; bestScore = s; } });
        if (best >= 0 && bestScore >= 0.8) {
            claimed.add(best);
            if (next[best]!.text !== p.text) diff.changed.push({ section: p.section, was: p.text, now: next[best]!.text });
        } else pending.push(i);
    });
    // 2. Changed: a reworded line or a new value, one new line per old one, best first.
    const pairs: { i: number; j: number; s: number }[] = [];
    for (const i of pending) {
        const pw = words(prev[i]!.text);
        nextW.forEach((nw, j) => { if (!claimed.has(j)) { const s = share(pw, nw); if (s >= 0.5) pairs.push({ i, j, s }); } });
    }
    pairs.sort((a, b) => b.s - a.s || a.i - b.i);
    const done = new Set<number>();
    for (const { i, j } of pairs) {
        if (done.has(i) || claimed.has(j)) continue;
        done.add(i); claimed.add(j);
        diff.changed.push({ section: prev[i]!.section, was: prev[i]!.text, now: next[j]!.text });
    }
    // 3. Moved to another section nearly whole, or dropped.
    const elseW = elsewhere.map(e => words(e.text));
    for (const i of pending) {
        if (done.has(i)) continue;
        const pw = words(prev[i]!.text);
        if (pw.size >= 2 && elseW.some(ew => share(pw, ew) >= 0.8)) continue;
        diff.dropped.push({ section: prev[i]!.section, was: prev[i]!.text });
    }
    return diff;
}

/** foundationDiff that can never block a save: an error means "no opinion". */
export function safeFoundationDiff(prevBody: string, nextBody: string): FoundationDiff | null {
    try { return foundationDiff(prevBody, nextBody); } catch { return null; }
}
