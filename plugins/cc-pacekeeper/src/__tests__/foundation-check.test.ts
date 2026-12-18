import { describe, expect, test } from 'bun:test';

import { foundationDiff, keepDropped, KEPT_MARKER, safeFoundationDiff, safeKeepDropped } from '../foundation-check';

const body = (constraints: string, decisions = '', rest = ''): string =>
    `## Goal\nG\n\n## Constraints\n${constraints}\n\n## Decisions\n${decisions}\n\n## Status\n- s\n${rest}`;

const dropped = (prev: string, next: string): string[] => foundationDiff(prev, next).dropped.map(d => d.was);
const changed = (prev: string, next: string): string[] => foundationDiff(prev, next).changed.map(d => d.was);

describe('foundationDiff', () => {
    test('identical sections: nothing dropped or changed', () => {
        const b = body('- Never push to main\n- No prod access', '- Use postgres');
        const d = foundationDiff(b, b);
        expect(d.dropped).toEqual([]);
        expect(d.changed).toEqual([]);
    });

    test('a line with nothing like it is dropped, named with its section', () => {
        const d = foundationDiff(body('- Never push to main\n- No prod access'), body('- Never push to main'));
        expect(d.dropped).toEqual([{ section: 'Constraints', was: 'No prod access', raw: '- No prod access' }]);
    });

    test('a changed value is changed, not dropped', () => {
        const prev = body('- Timeout is 30s');
        const next = body('- Timeout is 60s');
        expect(dropped(prev, next)).toEqual([]);
        expect(changed(prev, next)).toEqual(['Timeout is 30s']);
    });

    test('a shortened line is kept', () => {
        expect(dropped(body('- Never push to main without a reviewed PR'), body('- Push to main only via a reviewed PR'))).toEqual([]);
        expect(dropped(body('- Never push directly to the main branch'), body('- Never push to main'))).toEqual([]);
    });

    test('two lines merged into one: the new line stands in for one, the other is kept as an extra', () => {
        const prev = body('- Never push to main\n- Never push to prod');
        expect(dropped(prev, body('- Never push to main or prod'))).toHaveLength(1);
        expect(foundationDiff(prev, body('- Never push to main or prod')).changed).toHaveLength(1);
    });

    test('numbered neighbours do not hide each other', () => {
        const prev = body('- Decision 1: use option 1 for component 1\n- Decision 2: use option 2 for component 2');
        expect(dropped(prev, body('- Decision 1: use option 1 for component 1'))).toEqual(['Decision 2: use option 2 for component 2']);
    });

    test('a very short rule: "No prod." is not masked by a similar-looking line', () => {
        expect(dropped(body('- No prod.\n- No force-push'), body('- No force-push'))).toEqual(['No prod.']);
        expect(dropped(body('- No prod.\n- No force-push'), body('- No prod access\n- No force-push'))).toEqual([]);
        // a long line that merely mentions the word does not carry a one-word rule
        expect(dropped(body('- No prod.'), body('- Tests run before the prod deploy step'))).toEqual(['No prod.']);
    });

    test('two similar rules of which one disappears: the survivor does not mask the loss', () => {
        const prev = body('- Do not touch the billing service\n- Do not touch the auth service');
        expect(dropped(prev, body('- Do not touch the billing service'))).toEqual(['Do not touch the auth service']);
        const prev2 = body('- Never push to main\n- Never push to prod');
        expect(dropped(prev2, body('- Never push to main'))).toEqual(['Never push to prod']);
    });

    test('a translated rule is dropped (words do not overlap)', () => {
        expect(dropped(body('- Never deploy on Fridays'), body('- Nunca desplegar en viernes'))).toEqual(['Never deploy on Fridays']);
    });

    test('a rule moved between Constraints and Decisions is not dropped', () => {
        const prev = body('- Never push to main\n- No prod access', '- Use postgres');
        const next = body('- No prod access\n- Use postgres', '- Never push to main');
        expect(foundationDiff(prev, next).dropped).toEqual([]);
    });

    test('a rule that only appears in another section is not "moved": the loss is not hidden', () => {
        const prev = body('- Never push to main without a reviewed PR');
        expect(dropped(prev, body('', '', '\n## Open questions\nNever push to main without a reviewed PR (still true?)\n'))).toEqual(['Never push to main without a reviewed PR']);
        expect(dropped(prev, body('', '', '\n## Status\n- we agreed no pushes to main without review\n'))).toEqual(['Never push to main without a reviewed PR']);
    });

    test('a one-word rule is not carried by a long line that mentions the word', () => {
        expect(dropped(body('- No prod.'), body('- Tests run before the prod deploy step'))).toEqual(['No prod.']);
    });

    test('pairing is one to one: one new line cannot stand in for two old ones', () => {
        // both old lines share half their words with the single new line
        const prev = body('- Timeout is 30s\n- Timeout is 45s');
        const d = foundationDiff(prev, body('- Timeout is 60s'));
        expect(d.changed).toHaveLength(1);
        expect(d.dropped).toHaveLength(1);
    });

    test('the threshold: half the words changes the line, less than half drops it', () => {
        // old words: alpha beta gamma delta
        expect(dropped(body('- alpha beta gamma delta'), body('- alpha beta xx yy'))).toEqual([]);
        expect(changed(body('- alpha beta gamma delta'), body('- alpha beta xx yy'))).toEqual(['alpha beta gamma delta']);
        expect(dropped(body('- alpha beta gamma delta'), body('- alpha xx yy zz'))).toEqual(['alpha beta gamma delta']);
        expect(dropped(body('- alpha beta gamma delta epsilon'), body('- alpha beta xx yy zz'))).toEqual(['alpha beta gamma delta epsilon']);
    });

    test('case and punctuation alone are not a change', () => {
        const d = foundationDiff(body('- Never push to main.\n- Timeout: 30s!'), body('- never push to MAIN\n- timeout 30s'));
        expect(d.changed).toEqual([]);
        expect(d.dropped).toEqual([]);
    });

    test('a flipped negation is listed as changed, not missing', () => {
        const d = foundationDiff(body('- Always run the linter before committing'), body('- Never run the linter before committing'));
        expect(d.dropped).toEqual([]);
        expect(d.changed).toHaveLength(1);
    });

    test('"none" and template placeholders are not rules', () => {
        expect(foundationDiff(body('none', '<current decisions and settings>'), body('- Real rule')).dropped).toEqual([]);
        expect(dropped(body('- Real rule'), body('none'))).toEqual(['Real rule']);
    });

    test('paragraphs and wrapped bullets are read as one rule each', () => {
        const prev = body('- Never push to main\n  without a reviewed pull request\n\nThe database must stay on postgres\nfor now.');
        expect(foundationDiff(prev, prev).dropped).toEqual([]);
        const d = foundationDiff(prev, body('- Never push to main without a reviewed pull request'));
        expect(d.dropped.map(x => x.was)).toEqual(['The database must stay on postgres for now.']);
    });

    test('numbered and starred lists work; code fences are skipped', () => {
        const prev = body('1. Never push to main\n* No prod access\n```\n- not a rule\n```');
        expect(dropped(prev, body('- Never push to main\n- No prod access'))).toEqual([]);
    });

    test('previous body without the sections, or a new one that lost them', () => {
        expect(foundationDiff('## Goal\nG\n', body('- a rule')).dropped).toEqual([]);
        expect(dropped(body('- No prod access'), '## Goal\nG\n')).toEqual(['No prod access']);
    });

    test('never throws on odd input', () => {
        expect(() => foundationDiff('', '')).not.toThrow();
        expect(() => foundationDiff(body('- \u0000 ☃ ✓\n-\n- -'), body('- ✓'))).not.toThrow();
    });

    test('dropped items keep their original lines, wrapped lines included', () => {
        const prev = body('- Never push to main\n  without a reviewed PR\n- Keep this\n\nA paragraph rule about billing\nacross two lines.');
        const d = foundationDiff(prev, body('- Keep this'));
        expect(d.dropped.map(x => x.raw)).toEqual(['- Never push to main\n  without a reviewed PR', 'A paragraph rule about billing\nacross two lines.']);
    });

    test('the kept-lines marker is not a rule', () => {
        const prev = body(`${KEPT_MARKER}\n- A kept rule`);
        expect(foundationDiff(prev, body('- A kept rule')).dropped).toEqual([]);
        expect(foundationDiff(body('- A kept rule'), body(`${KEPT_MARKER}\n- A kept rule`)).changed).toEqual([]);
        expect(foundationDiff(prev, body('- other thing entirely')).dropped.map(d => d.was)).toEqual(['A kept rule']);
    });

    test('safeFoundationDiff turns an error into "no opinion"', () => {
        expect(safeFoundationDiff(null as unknown as string, body('- x'))).toBeNull();
        expect(safeFoundationDiff(body('- a rule'), body('- a rule'))?.dropped).toEqual([]);
    });

});

describe('keepDropped', () => {
    const lines = (...raws: string[]) => raws.map(raw => ({ section: 'Constraints', was: raw, raw }));

    test('appends under one marker at the end of the section, leaving the text before it alone', () => {
        const next = body('- Keep this\n- And this', '- Use postgres');
        const out = keepDropped(next, lines('- Lost rule one', '- Lost rule two\n  wrapped'));
        expect(out).toBe(body(`- Keep this\n- And this\n${KEPT_MARKER}\n- Lost rule one\n- Lost rule two\n  wrapped`, '- Use postgres'));
    });

    test('Decisions lines go to the end of the Decisions section', () => {
        const out = keepDropped(body('- c', '- d'), [{ section: 'Decisions', was: 'x', raw: '- Lost decision' }]);
        expect(out).toBe(body('- c', `- d\n${KEPT_MARKER}\n- Lost decision`));
    });

    test('a missing section is created at the end of the body', () => {
        const out = keepDropped('## Goal\nG\n\n## Status\n- s\n', lines('- Lost rule'));
        expect(out).toBe(`## Goal\nG\n\n## Status\n- s\n\n## Constraints\n${KEPT_MARKER}\n- Lost rule\n`);
    });

    test('a section that says only none (or a placeholder) reads sensibly afterwards', () => {
        for (const text of ['none', 'None.', '<rules and limits the user set, in their words; or "none">']) {
            const out = keepDropped(body(text), lines('- Lost rule'));
            expect(out).toBe(body(`${KEPT_MARKER}\n- Lost rule`));
            expect(out).not.toMatch(/none/i);
        }
    });

    test('an existing marker in the section is not stacked', () => {
        const out = keepDropped(body(`${KEPT_MARKER}\n- already kept`), lines('- Lost rule'));
        expect(out.split(KEPT_MARKER).length - 1).toBe(1);
        expect(out).toContain('- already kept\n- Lost rule');
    });

    test('an error returns the body unchanged', () => {
        const b = body('- a');
        expect(safeKeepDropped(b, [{ section: 'Constraints', was: 'x', raw: null as unknown as string }])).toBe(b);
        expect(safeKeepDropped(null as unknown as string, lines('- x'))).toBeNull();
    });
});
