import { describe, expect, test } from 'bun:test';

import { describeLine, exampleDrop, foundationDiff, itemsOf, keepDropped, KEPT_MARKER, resolveDrops, safeFoundationDiff, safeKeepDropped } from '../foundation-check';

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
        expect(d.dropped).toEqual([{ section: 'Constraints', was: 'No prod access', label: [], raw: '- No prod access' }]);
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
        { section: 'Constraints', was: 'Uploads must finish under 30 seconds', label: [] as string[], raw: '- Uploads must finish under 30 seconds' },
        { section: 'Constraints', was: 'Never retry on a 4xx response', label: [] as string[], raw: '- Never retry on a 4xx response' },
        { section: 'Decisions', was: 'Retry uploads three times', label: [] as string[], raw: '- Retry uploads three times' }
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

describe('labels travel with the line', () => {
    const NEVER = 'Never do any of these:';
    const nested = body(`- ${NEVER}\n  - edit the production config\n  - delete the audit log\n  - disable the alerts`);
    const flat = body(`${NEVER}\n- edit the production config\n- delete the audit log`);
    const prefix = (...labels: string[]) => `[under ${labels.map(l => JSON.stringify(l)).join(' › ')}]`;
    const kept = (prev: string, next: string): string => keepDropped(next, foundationDiff(prev, next).dropped);

    test('a missing child of a nested bullet label comes back with the label in front', () => {
        const next = body(`- ${NEVER}\n  - delete the audit log\n  - disable the alerts`);
        const d = foundationDiff(nested, next).dropped;
        expect(d.map(x => describeLine(x))).toEqual([`${NEVER} → edit the production config`]);
        expect(kept(nested, next)).toContain(`${KEPT_MARKER}\n- ${prefix(NEVER)} edit the production config\n\n- ${NEVER}`);
    });

    test('flat bullets under a plain label line carry the label too', () => {
        const next = body(`${NEVER}\n- delete the audit log`);
        const out = kept(flat, next);
        expect(out).toContain(`- ${prefix(NEVER)} edit the production config`);
        expect(itemsOf(out).find(i => i.text === 'edit the production config')!.label).toEqual([NEVER]);
    });

    test('a whole group missing: every child comes back with its label, the label line itself is not an item', () => {
        const d = foundationDiff(nested, body('- unrelated rule here')).dropped;
        expect(d).toHaveLength(3);
        expect(d.every(x => x.label.join() === NEVER)).toBe(true);
        expect(itemsOf(nested).map(i => i.text)).not.toContain(NEVER);
    });

    test('two levels of labels both come along, outermost first', () => {
        const prev = body('- Rules:\n  - Production:\n    - never edit the live config\n  - Staging:\n    - never skip the smoke test');
        const d = foundationDiff(prev, body('- Rules:\n  - Staging:\n    - never skip the smoke test')).dropped;
        expect(d).toHaveLength(1);
        expect(d[0]!.label).toEqual(['Rules:', 'Production:']);
        expect(d[0]!.raw).toContain(`${prefix('Rules:', 'Production:')} never edit the live config`);
    });

    test('a ### sub-heading is a label', () => {
        const prev = '## Goal\nG\n\n## Decisions\n### Rejected\n- one giant index\n- in-place upgrade\n';
        const d = foundationDiff(prev, '## Goal\nG\n\n## Decisions\n### Rejected\n- in-place upgrade\n').dropped;
        expect(d.map(x => describeLine(x))).toEqual(['Rejected → one giant index']);
    });

    test('an empty line does not end a group while the next content line is a list item', () => {
        const items = itemsOf(body(`${NEVER}\n\n- a rule one\n\n- a rule two\n\n1. a rule three`));
        expect(items.map(i => i.label.join())).toEqual([NEVER, NEVER, NEVER]);
    });

    test('a new label, a sub-heading or a plain paragraph ends the group it follows', () => {
        // a new label
        expect(itemsOf(body('Rejected:\n- a rule one\n\nChosen:\n- a rule two')).map(i => i.label.join())).toEqual(['Rejected:', 'Chosen:']);
        // a sub-heading
        expect(itemsOf('## Decisions\nRejected:\n- a rule one\n### Chosen\n- a rule two\n').map(i => i.label.join())).toEqual(['Rejected:', 'Chosen']);
        // a plain paragraph ends a heading that only introduced a list (no colon), but not an explicit one
        expect(itemsOf(body('Rejected approaches\n- a rule one\n\nA free standing rule about uploads\n')).map(i => [i.text, i.label.join()]))
            .toEqual([['Rejected approaches', ''], ['a rule one', 'Rejected approaches'], ['A free standing rule about uploads', '']]);
    });

    test('a free-standing paragraph after a heading\'s list, after an empty line at its indentation, ends the group and gets no heading', () => {
        const items = itemsOf(body('Never do any of these:\n- push to main\n\nUse pnpm for installs.'));
        expect(items.map(i => [i.text, i.label.join()])).toEqual([['push to main', NEVER], ['Use pnpm for installs.', '']]);
        // the same for a bullet label
        expect(itemsOf(body(`- ${NEVER}\n  - push to main\n\nUse pnpm for installs.`)).map(i => i.label.join())).toEqual([NEVER, '']);
        const pnpm = foundationDiff(body(`${NEVER}\n- push to main\n\nUse pnpm for installs.`), body('- other rule here')).dropped.find(d => d.was.startsWith('Use pnpm'))!;
        expect(pnpm.label).toEqual([]);
        expect(pnpm.raw).toBe('Use pnpm for installs.');
    });

    test('a ### heading governs its whole section: lists and paragraphs after it keep it until the next heading of the same or a shallower level (a list after a paragraph has both)', () => {
        const items = itemsOf('## Decisions\n### Rejected\n- one giant index\n\nUse pnpm for installs.\n\n- an in-place upgrade\n\n### Chosen\n- postgres\n\nA free rule about retries.\n');
        expect(items.map(i => [i.text, i.label.join(' › ')])).toEqual([
            ['one giant index', 'Rejected'], ['Use pnpm for installs.', 'Rejected'], ['an in-place upgrade', 'Rejected › Use pnpm for installs.'], ['postgres', 'Chosen'], ['A free rule about retries.', 'Chosen']
        ]);
    });

    test('a deeper heading nests under a ### one; plain, bold and bullet labels inside the section nest too and end as before, leaving the ### heading', () => {
        const items = itemsOf('## Decisions\n### Decisions of the user\n#### Rejected\n- one giant index\n#### Chosen\n- postgres\n\n**Provisional:**\n- heap 31GB\n\nUse pnpm for installs.\n\n- Never:\n  - edit the live config\n\nA closing rule.\n\n### Next section\n- a rule here\n');
        expect(items.map(i => [i.text, i.label.join(' › ')])).toEqual([
            ['one giant index', 'Decisions of the user › Rejected'],
            ['postgres', 'Decisions of the user › Chosen'],
            ['heap 31GB', 'Decisions of the user › Chosen › Provisional:'],
            ['Use pnpm for installs.', 'Decisions of the user › Chosen'],
            ['edit the live config', 'Decisions of the user › Chosen › Never:'],
            ['A closing rule.', 'Decisions of the user › Chosen'],
            ['a rule here', 'Next section']
        ]);
    });

    test('a paragraph straight after a heading, before any list item, keeps it, and so do further paragraphs until a list', () => {
        expect(itemsOf(body('Rules:\nNever do X in production\n\nNever do Y either\n')).map(i => i.label.join())).toEqual(['Rules:', 'Rules:']);
        // a list that then follows belongs to the heading (and to the paragraph that introduces it)
        const items = itemsOf(body('Rules:\nNever do X in production\n\n- a rule one\n- a rule two'));
        expect(items.filter(i => i.text.startsWith('a rule')).map(i => i.label.join(' › '))).toEqual(['Rules: › Never do X in production', 'Rules: › Never do X in production']);
    });

    test('an unlabelled bullet after an empty line following a labelled list stays in that list', () => {
        expect(itemsOf(body(`${NEVER}\n- a rule one\n\n- a rule two`)).map(i => i.label.join())).toEqual([NEVER, NEVER]);
    });

    test('indented text of a list item stays part of the item, also after an empty line', () => {
        const items = itemsOf(body(`${NEVER}\n- push to main\n  and to release branches\n\n  never with --force\n\nUse pnpm for installs.`));
        expect(items.map(i => [i.text, i.label.join()])).toEqual([['push to main and to release branches never with --force', NEVER], ['Use pnpm for installs.', '']]);
    });

    test('nested groups: a paragraph at the outer level ends both; one indented inside an item ends only the groups at that depth or deeper', () => {
        const nested = '- Rules:\n  - Production:\n    - never edit the live config\n\n';
        expect(itemsOf(body(`${nested}Use pnpm for installs.`)).map(i => i.label.join(' › '))).toEqual(['Rules: › Production:', '']);
        expect(itemsOf(body(`${nested}  An aside about the outer rules.`)).map(i => i.label.join(' › '))).toEqual(['Rules: › Production:', 'Rules:']);
        expect(itemsOf(body(`${nested}      A note under production.`)).map(i => i.label.join(' › '))).toEqual(['Rules: › Production:']);
    });

    test('emphasis: **Rejected:**, **Rejected**:, **Rejected**, _Rejected:_ are labels, and are not items when they end in a colon', () => {
        for (const [line, label, item] of [['**Rejected, do not retry:**', 'Rejected, do not retry:', false], ['**Rejected, do not retry**:', 'Rejected, do not retry:', false], ['_Rejected:_', 'Rejected:', false], ['`Rejected:`', 'Rejected:', false], ['**Rejected**', 'Rejected', true]] as const) {
            const items = itemsOf(body(`${line}\n- a rule one\n- a rule two`));
            const rules = items.filter(i => i.text.startsWith('a rule'));
            expect(rules.map(i => i.label.join())).toEqual([label, label]);
            expect(items.some(i => i.label.length === 0 && i.text === label)).toBe(item);
        }
    });

    test('a plain line that introduces a list governs it, with or without a colon; one that could be a rule is also an item', () => {
        const items = itemsOf(body('Never touch these systems\n\n- billing\n- the audit log'));
        expect(items.map(i => [i.text, i.label.join()])).toEqual([['Never touch these systems', ''], ['billing', 'Never touch these systems'], ['the audit log', 'Never touch these systems']]);
        expect(foundationDiff(body('Rejected approaches\n- one giant index'), body('- unrelated rule here')).dropped.map(d => describeLine(d)))
            .toEqual(['Rejected approaches', 'Rejected approaches → one giant index']);
    });

    test('a bullet that ends in a colon governs the bullets after it at the same indentation, and deeper ones', () => {
        expect(itemsOf(body('- Never do any of these:\n- edit the production config\n- delete the audit log\n  - and its backups')).map(i => i.label.join()))
            .toEqual([NEVER, NEVER, NEVER]);
        expect(itemsOf(body('- Rejected:\n- a rule one\n- Chosen:\n- a rule two')).map(i => i.label.join())).toEqual(['Rejected:', 'Chosen:']);
    });

    test('headings are compared by their exact words: opposite meanings are never the same', () => {
        const prev = body('Approved by the user:\n- a rule one here');
        const d = foundationDiff(prev, body('Not approved by the user:\n- a rule one here'));
        expect(d.dropped).toEqual([]);
        expect(d.changed).toHaveLength(1);
        // case, punctuation and emphasis do not count
        expect(foundationDiff(prev, body('**approved BY the user**\n- a rule one here')).changed).toEqual([]);
    });

    test('the same text in two groups pairs with its own group, so nothing is listed as moved', () => {
        const b = body('Rejected:\n- caching in redis\n- a rule two\n\nChosen by the user:\n- caching in redis\n- a rule three');
        const d = foundationDiff(b, b);
        expect(d.changed).toEqual([]);
        expect(d.dropped).toEqual([]);
        // even when the groups swap places
        const swapped = body('Chosen by the user:\n- caching in redis\n- a rule three\n\nRejected:\n- caching in redis\n- a rule two');
        expect(foundationDiff(b, swapped).changed).toEqual([]);
    });

    test('a reworded heading may be listed as changed but never makes its lines missing or doubles them', () => {
        const prev = body('Rejected, do not retry:\n- one giant index for all tenants\n- in-place upgrade of the cluster');
        const next = body("Rejected (don't retry):\n- one giant index for all tenants\n- in-place upgrade of the cluster");
        const d = foundationDiff(prev, next);
        expect(d.dropped).toEqual([]);
        expect(keepDropped(next, d.dropped)).toBe(next);
    });

    test('the same text under a label with the opposite meaning is listed as changed, with both labels', () => {
        const prev = body('Rejected, do not retry:\n- caching query results in redis');
        const next = body('Chosen by the user:\n- caching query results in redis');
        const d = foundationDiff(prev, next);
        expect(d.dropped).toEqual([]);
        expect(d.changed).toHaveLength(1);
        expect(d.changed[0]!.wasLabel).toEqual(['Rejected, do not retry:']);
        expect(d.changed[0]!.nowLabel).toEqual(['Chosen by the user:']);
    });

    test('a line that lost its group (no label any more) is listed as changed', () => {
        const d = foundationDiff(body(`${NEVER}\n- edit the production config`), body('- edit the production config'));
        expect(d.dropped).toEqual([]);
        expect(d.changed).toHaveLength(1);
    });

    test('the prefix is read back: the label is the item\'s, the text excludes it, nothing stacks', () => {
        const once = kept(flat, body('- other rule'));
        const items = itemsOf(once);
        expect(items.map(i => [i.label.join(), i.text])).toEqual([[NEVER, 'edit the production config'], [NEVER, 'delete the audit log'], ['', 'other rule']]);
        // the next save drops them again: they come back once, with one prefix each
        const again = kept(once, body('- other rule'));
        expect(again.split('[under').length - 1).toBe(2);
        expect(again).not.toContain('[under "Never do any of these:"] [under');
    });

    test('if Claude rewrites the kept line under the real label and drops the prefix, it is the same line', () => {
        const once = kept(flat, body('- other rule'));
        const rewritten = body(`- other rule\n\n${NEVER}\n- edit the production config\n- delete the audit log`);
        const d = foundationDiff(once, rewritten);
        expect(d.dropped).toEqual([]);
        expect(d.changed).toEqual([]);
    });

    test('labels with quotes, brackets and › survive the round trip', () => {
        const odd = 'Don\'t use "x" or [y] › z (really):';
        const prev = body(`${odd}\n- never touch the thing`);
        const once = kept(prev, body('- other rule'));
        expect(itemsOf(once).find(i => i.text === 'never touch the thing')!.label).toEqual([odd]);
    });

    test('a very long label is cut at its end with a mark; one under 100 characters never is', () => {
        const short = `${'a'.repeat(90)}:`;
        const long = `${'word '.repeat(80)}ending:`;
        const out = kept(body(`${short}\n- rule one here\n\n${long}\n- rule two here`), body('- other rule'));
        const l1 = itemsOf(out).find(i => i.text === 'rule one here')!.label[0]!;
        const l2 = itemsOf(out).find(i => i.text === 'rule two here')!.label[0]!;
        expect(l1).toBe(short);
        expect(l2.length).toBeLessThan(long.length);
        expect(l2.length).toBeGreaterThanOrEqual(100);
        expect(l2.endsWith('…')).toBe(true);
        expect(l2.startsWith('word word')).toBe(true);
    });

    test('--drop matches the text, not the label', () => {
        const d = foundationDiff(flat, body('- other rule')).dropped;
        expect(resolveDrops(d, ['never do any'], body('- other rule')).letGo).toEqual([]);
        expect(resolveDrops(d, ['edit the production'], body('- other rule')).letGo).toHaveLength(1);
    });
});

describe('--drop and matching details', () => {
    const mk = (was: string, label: string[] = [], section = 'Constraints') => ({ section, was, label, raw: `- ${was}` });

    test('one stop word is too short; two words, or one distinctive word, are fine', () => {
        const m = [mk('Never retry on a 4xx response'), mk('Never delete the audit log')];
        for (const w of ['never', 'the', 'NEVER!']) {
            const r = resolveDrops(m, [w], body('- x'));
            expect(r.letGo).toEqual([]);
            expect(r.notes[0]).toContain('too short');
        }
        expect(resolveDrops(m, ['never retry'], body('- x')).letGo).toHaveLength(1);
        expect(resolveDrops(m, ['4xx'], body('- x')).letGo).toHaveLength(1);
    });

    test('the same text under the same label once in each section: one --drop lets all of them go', () => {
        const m = [mk('Never edit the live config', ['Rules:'], 'Constraints'), mk('Never edit the live config', ['Rules:'], 'Decisions'), mk('Never edit the live config', ['Other:'], 'Decisions')];
        expect(resolveDrops(m.slice(0, 2), ['edit the live config'], body('- x')).letGo).toHaveLength(2);
        // a different label makes it a different line: ambiguous again
        expect(resolveDrops(m, ['edit the live config'], body('- x')).letGo).toEqual([]);
    });

    test('lines with an equal "label:" always pair as an update, however little else is shared', () => {
        const prev = body('- Refresh interval: 19s, because the benchmark showed 31835 docs/s, too slow.');
        const next = body('- Refresh interval: 17s, "because Noor measured".');
        const d = foundationDiff(prev, next);
        expect(d.dropped).toEqual([]);
        expect(d.changed).toHaveLength(1);
    });

    test('only a heading that is Constraints or Decisions counts', () => {
        for (const h of ['Key decisions', 'Hard constraints', 'Decisions (settled)', 'Decisions made']) {
            expect(itemsOf(`## ${h}\n- a real rule here\n`)).toHaveLength(1);
        }
        for (const h of ['Open questions (decisions needed)', 'Status (no decisions yet)', 'Next decisions to chase']) {
            expect(itemsOf(`## ${h}\n- a real rule here\n`)).toHaveLength(0);
        }
    });
});

describe('keepDropped', () => {
    const lines = (...raws: string[]) => raws.map(raw => ({ section: 'Constraints', was: raw, label: [] as string[], raw }));

    test('puts the kept lines at the start of the section under one marker, then a blank line, then Claude\'s lines', () => {
        const out = keepDropped(body('- Keep this\n- And this', '- Use postgres'), lines('- Lost rule one', '- Lost rule two\n  wrapped'));
        expect(out).toBe(body(`${KEPT_MARKER}\n- Lost rule one\n- Lost rule two\n  wrapped\n\n- Keep this\n- And this`, '- Use postgres'));
    });

    test('Decisions lines go to the start of the Decisions section', () => {
        const out = keepDropped(body('- c', '- d'), [{ section: 'Decisions', was: 'x', label: [], raw: '- Lost decision' }]);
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
        const out = keepDropped('## Goal\nG\n\n## Key decisions\n- mine\n', [{ section: 'Decisions', was: 'x', label: [], raw: '- Lost decision' }]);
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
        expect(safeKeepDropped(b, [{ section: 'Constraints', was: 'x', label: [], raw: null as unknown as string }])).toBe(b);
        expect(safeKeepDropped(null as unknown as string, lines('- x'))).toBeNull();
    });
});
