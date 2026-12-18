import { describe, expect, test } from 'bun:test';

import { exampleDrop, foundationDiff, itemsOf, keepDropped, KEPT_MARKER, resolveDrops, safeFoundationDiff, safeKeepDropped } from '../foundation-check';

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

describe('what counts as an item and as a stand-in', () => {
    test('different labels need 0.8: an unrelated line with the same shape is not the old line changed', () => {
        const prev = body('- Feature flag tool: flagd\n- Load test tool: k6');
        expect(dropped(prev, body('- Load test tool: k6'))).toEqual(['Feature flag tool: flagd']);
        // without the label rule these two share half their words
        expect(dropped(body('- Feature flag tool: flagd service'), body('- Load test tool: flagd service'))).toEqual(['Feature flag tool: flagd service']);
        // the same label with a new value is still a change
        expect(changed(body('- Load test tool: k6'), body('- Load test tool: locust'))).toEqual(['Load test tool: k6']);
    });

    test('group labels and sub-headings are not items', () => {
        const prev = body('Hard rules:\n### Deploys\n- Never deploy on Fridays');
        expect(itemsOf(prev).map(i => i.text)).toEqual(['Never deploy on Fridays']);
        expect(dropped(prev, body('- Never deploy on Fridays'))).toEqual([]);
    });

    test('a line cut by the view never stands in for another, and is not itself an item', () => {
        const prev = body('- Decision 70: use option 70 for component 70\n- Decision 71: use option 71 for component 71');
        const next = body('- Decision 70: use option 70 for component 70\n- Decision 71: use option 7 […cut]\n(5 later lines not shown)');
        expect(dropped(prev, next)).toEqual(['Decision 71: use option 71 for component 71']);
        expect(itemsOf(next).map(i => i.text)).toEqual(['Decision 70: use option 70 for component 70']);
    });

    test('the marker is never a rule: copied as a bullet or lightly reworded', () => {
        for (const m of [KEPT_MARKER, `- ${KEPT_MARKER}`, '[pacekeeper kept these from the previous save]', 'pacekeeper kept these lines from before:']) {
            expect(itemsOf(body(`${m}\n- A real rule`)).map(i => i.text)).toEqual(['A real rule']);
        }
    });

    test('CRLF bodies read like LF ones', () => {
        const crlf = body('- Never push to main\n- No prod access').replace(/\n/g, '\r\n');
        expect(foundationDiff(crlf, body('- Never push to main')).dropped.map(d => d.was)).toEqual(['No prod access']);
        expect(foundationDiff(crlf, crlf).dropped).toEqual([]);
    });

    test('headings like "Key decisions" and "Hard constraints" are the sections', () => {
        const prev = '## Goal\nG\n\n## Hard constraints\n- No prod access\n\n## Key decisions\n- Use postgres\n';
        const d = foundationDiff(prev, '## Goal\nG\n');
        expect(d.dropped.map(x => `${x.section}:${x.was}`)).toEqual(['Constraints:No prod access', 'Decisions:Use postgres']);
    });

    test('an unclosed code fence in a section does not hide the sections after it', () => {
        const prev = '## Goal\nG\n\n## Constraints\n- Never push to main\n```\nunclosed\n\n## Decisions\n- Use postgres\n';
        expect(foundationDiff(prev, '## Goal\nG\n').dropped.map(x => x.was)).toEqual(['Never push to main', 'Use postgres']);
    });
});

describe('resolveDrops', () => {
    const missing = [
        { section: 'Constraints', was: 'Uploads must finish under 30 seconds', raw: '- Uploads must finish under 30 seconds' },
        { section: 'Constraints', was: 'Never retry on a 4xx response', raw: '- Never retry on a 4xx response' },
        { section: 'Decisions', was: 'Retry uploads three times', raw: '- Retry uploads three times' }
    ];
    const b = body('- Keep this rule');

    test('words that appear as a run in exactly one missing line let that line go; the rest stay', () => {
        const r = resolveDrops(missing, ['30 SECONDS!'], b);
        expect(r.letGo.map(l => l.was)).toEqual(['Uploads must finish under 30 seconds']);
        expect(r.keep).toHaveLength(2);
        expect(r.notes).toEqual([]);
    });

    test('two arguments let two lines go', () => {
        const r = resolveDrops(missing, ['30 seconds', '4xx response'], b);
        expect(r.letGo).toHaveLength(2);
        expect(r.keep.map(l => l.was)).toEqual(['Retry uploads three times']);
    });

    test('words that are not a run (same words, other order) match nothing', () => {
        expect(resolveDrops(missing, ['seconds 30'], b).letGo).toEqual([]);
    });

    test('an ambiguous argument drops nothing and names the lines it could mean', () => {
        const r = resolveDrops(missing, ['uploads'], b);
        expect(r.letGo).toEqual([]);
        expect(r.keep).toHaveLength(3);
        expect(r.notes[0]).toContain('matches 2 lines');
        expect(r.notes[0]).toContain('Uploads must finish under 30 seconds');
        expect(r.notes[0]).toContain('Retry uploads three times');
    });

    test('no match drops nothing and lists the kept lines', () => {
        const r = resolveDrops(missing, ['nonexistent words'], b);
        expect(r.letGo).toEqual([]);
        expect(r.notes[0]).toContain('matches none of the kept lines');
        expect(r.notes[0]).toContain('Never retry on a 4xx response');
    });

    test('words that match a line still in the body say it has to be removed there', () => {
        const r = resolveDrops(missing, ['keep this'], b);
        expect(r.letGo).toEqual([]);
        expect(r.notes[0]).toContain('still in the body');
        expect(r.notes[0]).toContain('Keep this rule');
    });

    test('empty words match nothing', () => {
        for (const d of ['', '   ', '!!!']) {
            const r = resolveDrops(missing, [d], b);
            expect(r.letGo).toEqual([]);
            expect(r.keep).toHaveLength(3);
        }
    });

    test('the example drop is a few words that identify only the first kept line', () => {
        const ex = exampleDrop(missing);
        expect(resolveDrops(missing, [ex], b).letGo.map(l => l.was)).toEqual([missing[0]!.was]);
        expect(ex.split(' ').length).toBeLessThanOrEqual(5);
    });
});

describe('keepDropped', () => {
    const lines = (...raws: string[]) => raws.map(raw => ({ section: 'Constraints', was: raw, raw }));

    test('puts the kept lines at the start of the section under one marker, then a blank line, then Claude\'s lines', () => {
        const out = keepDropped(body('- Keep this\n- And this', '- Use postgres'), lines('- Lost rule one', '- Lost rule two\n  wrapped'));
        expect(out).toBe(body(`${KEPT_MARKER}\n- Lost rule one\n- Lost rule two\n  wrapped\n\n- Keep this\n- And this`, '- Use postgres'));
    });

    test('Decisions lines go to the start of the Decisions section', () => {
        const out = keepDropped(body('- c', '- d'), [{ section: 'Decisions', was: 'x', raw: '- Lost decision' }]);
        expect(out).toBe(body('- c', `${KEPT_MARKER}\n- Lost decision\n\n- d`));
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

    test('an existing marker in the section is not stacked; the new lines go right after it', () => {
        const out = keepDropped(body(`${KEPT_MARKER}\n- already kept\n\n- mine`), lines('- Lost rule'));
        expect(out.split('pacekeeper kept').length - 1).toBe(1);
        expect(out).toContain(`${KEPT_MARKER}\n- Lost rule\n- already kept\n\n- mine`);
    });

    test('kept plain lines are separated by blank lines, so they stay separate items when read back', () => {
        const out = keepDropped(body('- mine'), lines('First plain rule here', 'Second plain rule here'));
        expect(itemsOf(out).map(i => i.text)).toEqual(['First plain rule here', 'Second plain rule here', 'mine']);
        expect(foundationDiff(out, body('- mine')).dropped.map(d => d.was)).toEqual(['First plain rule here', 'Second plain rule here']);
    });

    test('a kept nested bullet loses its indentation and is not a child of another line', () => {
        const out = keepDropped(body('- parent rule here'), lines('    - nested rule here\n      wrapped part'));
        expect(out).toContain(`${KEPT_MARKER}\n- nested rule here\n  wrapped part\n\n- parent rule here`);
        expect(itemsOf(out).map(i => i.text)).toEqual(['nested rule here wrapped part', 'parent rule here']);
    });

    test('CRLF bodies stay CRLF and the section is not duplicated', () => {
        const crlf = body('- mine').replace(/\n/g, '\r\n');
        const out = keepDropped(crlf, lines('- Lost rule'));
        expect(out.replace(/\r\n/g, '').includes('\n')).toBe(false);
        expect(out.split('## Constraints').length - 1).toBe(1);
        expect(out).toContain(`${KEPT_MARKER}\r\n- Lost rule`);
    });

    test('"Key decisions" gets the line; no second Decisions section is created', () => {
        const out = keepDropped('## Goal\nG\n\n## Key decisions\n- mine\n', [{ section: 'Decisions', was: 'x', raw: '- Lost decision' }]);
        expect(out.match(/^## /gm)).toHaveLength(2);
        expect(out).toContain(`## Key decisions\n${KEPT_MARKER}\n- Lost decision\n\n- mine`);
    });

    test('an unclosed fence in the section: the lines still go to its start, once', () => {
        const out = keepDropped('## Goal\nG\n\n## Constraints\n- mine\n```\nunclosed\n\n## Decisions\n- d\n', lines('- Lost rule'));
        expect(out.split('## Constraints').length - 1).toBe(1);
        expect(out).toContain(`## Constraints\n${KEPT_MARKER}\n- Lost rule\n\n- mine`);
    });

    test('an error returns the body unchanged', () => {
        const b = body('- a');
        expect(safeKeepDropped(b, [{ section: 'Constraints', was: 'x', raw: null as unknown as string }])).toBe(b);
        expect(safeKeepDropped(null as unknown as string, lines('- x'))).toBeNull();
    });
});
