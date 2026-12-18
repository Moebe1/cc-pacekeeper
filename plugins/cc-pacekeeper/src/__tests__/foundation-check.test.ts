import { describe, expect, test } from 'bun:test';

import { foundationDiff, safeFoundationDiff } from '../foundation-check';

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
        expect(d.dropped).toEqual([{ section: 'Constraints', was: 'No prod access' }]);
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

    test('two lines merged into one are both kept', () => {
        const prev = body('- Never push to main\n- Never push to prod');
        expect(dropped(prev, body('- Never push to main or prod'))).toEqual([]);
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

    test('a rule moved elsewhere in the body counts only when carried over nearly whole', () => {
        const prev = body('- Never push to main without a reviewed PR');
        expect(dropped(prev, body('', '', '\n## Open questions\nNever push to main without a reviewed PR (still true?)\n'))).toEqual([]);
        // a line that merely mentions the topic does not hide the loss
        expect(dropped(prev, body('', '', '\n## In flight\n- reviewing the PR for the main push\n'))).toEqual(['Never push to main without a reviewed PR']);
        // a one-word rule is not "carried over" by any line that mentions the word
        expect(dropped(body('- No prod.'), body('', '', '\n## Status\n- deployed to prod\n'))).toEqual(['No prod.']);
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

    test('safeFoundationDiff turns an error into "no opinion"', () => {
        expect(safeFoundationDiff(null as unknown as string, body('- x'))).toBeNull();
        expect(safeFoundationDiff(body('- a rule'), body('- a rule'))?.dropped).toEqual([]);
    });
});
