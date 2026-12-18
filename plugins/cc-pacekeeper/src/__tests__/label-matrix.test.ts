import { describe, expect, test } from 'bun:test';

import { foundationDiff, itemsOf, keepDropped } from '../foundation-check';

/**
 * Every combination of heading style, spacing, list style and indentation:
 * delete one child, a whole group's children, or the children and the heading
 * line, and check that every kept line carries its own heading and no
 * neighbour's. Two groups with opposite meanings sit side by side.
 */
const BASE_A = 'Rejected, do not retry';
const BASE_B = 'Chosen by the user';
const A = ['never retry the upload step', 'drop the legacy search index', 'avoid caching results in redis'];
const B = ['use postgres for storage', 'keep the nightly reindex job', 'run lint before every push'];
// free-standing paragraph rules with no heading of their own: before any heading, after group A, after group B
const FREE = ['Use pnpm for installs.', 'Always run the migrations from the CI job.', 'Never ship without a changelog entry.'];

const LABELS: Record<string, (b: string) => string> = {
    'plain, colon': b => `${b}:`,
    'plain, no colon': b => b,
    'bold, colon inside': b => `**${b}:**`,
    'bold, colon outside': b => `**${b}**:`,
    'bold, no colon': b => `**${b}**`,
    'italic, colon': b => `_${b}:_`,
    'italic, no colon': b => `_${b}_`,
    'sub-heading': b => `### ${b}`,
    'bullet with colon': b => `- ${b}:`
};
const ITEMS: Record<string, (text: string, i: number, ind: string) => string[]> = {
    dash: (t, _i, ind) => [`${ind}- ${t}`],
    star: (t, _i, ind) => [`${ind}* ${t}`],
    numbered: (t, i, ind) => [`${ind}${i + 1}. ${t}`],
    checkbox: (t, _i, ind) => [`${ind}- [ ] ${t}`],
    wrapped: (t, _i, ind) => { const k = t.indexOf(' ', 8); return [`${ind}- ${t.slice(0, k)}`, `${ind}  ${t.slice(k + 1)}`]; }
};
const SPACING: Record<string, { after: boolean; between: boolean }> = {
    tight: { after: false, between: false },
    'blank after label': { after: true, between: false },
    'blank between items': { after: false, between: true },
    'both blanks': { after: true, between: true }
};
const INDENT: Record<string, string> = { 'same level': '', nested: '  ' };

interface Built { lines: string[]; childLines: string[][] }
function group(labelStyle: string, base: string, texts: string[], itemStyle: string, spacing: string, indent: string): Built {
    const lines: string[] = [LABELS[labelStyle]!(base)];
    const sp = SPACING[spacing]!;
    if (sp.after) lines.push('');
    const childLines: string[][] = [];
    texts.forEach((t, i) => {
        if (i > 0 && sp.between) lines.push('');
        const ls = ITEMS[itemStyle]!(t, i, INDENT[indent]!);
        childLines.push(ls);
        lines.push(...ls);
    });
    return { lines, childLines };
}

const key = (s: string): string => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ');

function check(labelStyle: string, itemStyle: string, spacing: string, indent: string): string[] {
    const failures: string[] = [];
    const a = group(labelStyle, BASE_A, A, itemStyle, spacing, indent);
    const b = group(labelStyle, BASE_B, B, itemStyle, spacing, indent);
    const full = (aLines: string[], bLines: string[], free = FREE): string => `## Goal\nG\n\n## Constraints\n${free[0] ? `${free[0]}\n\n` : ''}${aLines.join('\n')}\n\n${free[1] ? `${free[1]}\n\n` : ''}${bLines.join('\n')}\n\n${free[2] ? `${free[2]}\n\n` : ''}## Status\n- s\n`;
    const prev = full(a.lines, b.lines);
    const variants: [string, number[], boolean][] = [['one child', [1], false], ['whole group', [0, 1, 2], false], ['whole group and heading', [0, 1, 2], true], ['the free paragraphs', [], false]];
    for (const [name, del, delLabel] of variants) {
        const gone = new Set(del);
        // rebuild group A without the deleted children, keeping the spacing around the rest
        const keepA: string[] = delLabel ? [] : [a.lines[0]!];
        if (!delLabel && SPACING[spacing]!.after && gone.size < 3) keepA.push('');
        a.childLines.forEach((ls, i) => {
            if (gone.has(i)) return;
            if (keepA.length > 1 && SPACING[spacing]!.between) keepA.push('');
            keepA.push(...ls);
        });
        const next = name === 'the free paragraphs' ? full(a.lines, b.lines, ['', '', '']) : full(keepA, b.lines);
        const tag = `${labelStyle} | ${spacing} | ${itemStyle} | ${indent} | ${name}`;
        try {
            const d = foundationDiff(prev, next);
            const out = keepDropped(next, d.dropped);
            const back = itemsOf(out);
            for (const i of del) {
                const text = A[i]!;
                const found = back.filter(x => key(x.text) === key(text));
                if (found.length !== 1) { failures.push(`${tag}: "${text}" found ${found.length} times`); continue; }
                const got = found[0]!.label.map(key).join(' › ');
                if (got !== key(BASE_A)) failures.push(`${tag}: "${text}" came back under "${got}" instead of "${key(BASE_A)}"`);
            }
            for (const [i, t] of A.entries()) {
                if (gone.has(i)) continue;
                const f = back.find(x => key(x.text) === key(t));
                if (!f || f.label.map(key).join(' › ') !== key(BASE_A)) failures.push(`${tag}: surviving "${t}" lost its heading`);
            }
            for (const t of B) {
                const f = back.filter(x => key(x.text) === key(t));
                if (f.length !== 1 || f[0]!.label.map(key).join(' › ') !== key(BASE_B)) failures.push(`${tag}: neighbour "${t}" has "${f.map(x => x.label.join())}"`);
            }
            // with the group's children gone and only its heading left, a paragraph after it is a matter of opinion (see the report)
            // free paragraphs have no heading of their own, except after a ### group: a sub-heading governs its whole section
            const sub = labelStyle === 'sub-heading';
            const expected = ['', sub && name !== 'whole group and heading' ? BASE_A : '', sub ? BASE_B : ''];
            for (const [k, f] of FREE.entries()) {
                if (name === 'whole group' && k === 1 && !sub) continue;
                const found = back.filter(x => key(x.text) === key(f));
                const got = found.map(x => x.label.map(key).join(' › '));
                if (found.length !== 1 || got[0] !== key(expected[k]!)) failures.push(`${tag}: free paragraph "${f}" found ${found.length} times, under "${got.join('|')}" instead of "${key(expected[k]!)}"`);
            }
            const extra = d.dropped.filter(x => !A.some(t => key(t) === key(x.was)) && key(x.was) !== key(BASE_A) && !FREE.some(f => key(f) === key(x.was)));
            if (extra.length > 0) failures.push(`${tag}: unexpected missing lines ${extra.map(x => x.was).join(', ')}`);
        } catch (e) {
            failures.push(`${tag}: threw ${String(e)}`);
        }
    }
    return failures;
}

describe('every heading style, spacing, list style and indentation', () => {
    const combos = Object.keys(LABELS).length * Object.keys(SPACING).length * Object.keys(ITEMS).length * Object.keys(INDENT).length;

    test(`${combos} layouts x 4 deletions: every kept line carries its own heading and no neighbour's`, () => {
        const failures: string[] = [];
        for (const l of Object.keys(LABELS)) for (const sp of Object.keys(SPACING)) for (const it of Object.keys(ITEMS)) for (const ind of Object.keys(INDENT)) failures.push(...check(l, it, sp, ind));
        if (failures.length > 0) console.log(failures.join('\n'));
        expect(failures).toEqual([]);
        expect(combos).toBe(360);
        expect(combos * 4).toBe(1440);
    });
});
