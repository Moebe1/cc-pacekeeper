import { describe, expect, test } from 'bun:test';

import {
    applyOps, budgetMarkdown, embedGraph, emptyGraph, pageMarkdown, pageView, renderView,
    seedGraphFromGoal, showNode, splitBody, type Graph
} from '../checkpoint-graph';
import { goalSection } from '../checkpoint';

function build(ops: unknown[], base: Graph = emptyGraph(), opts: { goalChanged?: boolean } = {}): Graph {
    const r = applyOps(base, ops, base.cycle + 1, opts);
    expect(r.errors).toEqual([]);
    return r.graph;
}

const START = [
    { op: 'add', node: { id: 'GOAL', type: 'goal', text: 'Ship the billing export for the finance team' } },
    { op: 'add', node: { id: 'C1', type: 'constraint', text: 'No schema changes on prod tables' } },
    { op: 'add', node: { id: 'T1', type: 'task', text: 'Write the CSV writer', status: 'done' } },
    { op: 'add', node: { id: 'T2', type: 'task', text: 'Add the S3 upload', status: 'in_progress', where: 'src/export/upload.ts' } },
    { op: 'add', node: { id: 'Q1', type: 'question', text: 'Which bucket does finance read from?' } },
    { op: 'link', from: 'T2', to: 'T1', type: 'depends_on' },
    { op: 'next', text: 'Finish the multipart upload in T2', task: 'T2' }
];

describe('applyOps', () => {
    test('a first save must add a goal', () => {
        const r = applyOps(emptyGraph(), [{ op: 'add', node: { id: 'T1', type: 'task', text: 'x' } }], 1);
        expect(r.errors.some(e => e.includes('no goal'))).toBe(true);
    });

    test('rejects bad input with a numbered reason and changes nothing in prev', () => {
        const g = build(START);
        const r = applyOps(g, [
            { op: 'set', id: 'NOPE', set: { status: 'done' } },
            { op: 'set', id: 'T2', set: { status: 'sorta-done' } },
            { op: 'link', from: 'T2', to: 'T9', type: 'depends_on' },
            { op: 'frobnicate' },
            'not an object'
        ], 2);
        expect(r.errors.length).toBe(5);
        expect(r.errors[0]).toStartWith('op 1:');
        expect(g.nodes.find(n => n.id === 'T2')!.status).toBe('in_progress');
    });

    test('ops must be an array (a single edit object counts as one)', () => {
        expect(applyOps(emptyGraph(), 'nope', 1).errors[0]).toStartWith('ops must be a JSON array of edits');
        const one = applyOps(emptyGraph(), { op: 'add', node: { id: 'GOAL', type: 'goal', text: 'x' } }, 1);
        expect(one.errors).toEqual([]);
    });

    test('the goal is locked unless the user changed it, and then only its text moves', () => {
        const g = build(START);
        expect(applyOps(g, [{ op: 'set', id: 'GOAL', set: { text: 'Something else' } }], 2).errors[0]).toContain('goal is locked');
        expect(applyOps(g, [{ op: 'add', node: { id: 'G2', type: 'goal', text: 'x' } }], 2).errors[0]).toContain('already has a goal');
        const changed = build([{ op: 'set', id: 'GOAL', set: { text: 'Ship billing and payroll exports' } }], g, { goalChanged: true });
        const goal = changed.nodes.find(n => n.id === 'GOAL')!;
        expect(goal.text).toBe('Ship billing and payroll exports');
        expect(goal.history).toEqual([{ cycle: 2, field: 'text', from: 'Ship the billing export for the finance team' }]);
        expect(applyOps(g, [{ op: 'set', id: 'GOAL', set: { text: 'x', status: 'done' } }], 2, { goalChanged: true }).errors.length).toBe(1);
    });

    test('changed status, value, owner and answer keep their old values', () => {
        const g = build([
            { op: 'add', node: { id: 'S1', type: 'setting', text: 'batch size', value: '500' } },
            { op: 'set', id: 'T2', set: { status: 'blocked' } }
        ], build(START));
        const g3 = build([{ op: 'set', id: 'S1', set: { value: '200' } }, { op: 'set', id: 'T2', set: { status: 'in_progress' } }], g);
        expect(g3.nodes.find(n => n.id === 'S1')!.history).toEqual([{ cycle: 3, field: 'value', from: '500' }]);
        expect(g3.nodes.find(n => n.id === 'T2')!.history.map(h => h.from)).toEqual(['in_progress', 'blocked']);
        expect(renderView(g3).text).toContain('S1 batch size = 200 (was 500)');
    });

    test('leaving blocked clears the blocked_by edge; blocked with no blocker warns', () => {
        const g = build([
            { op: 'set', id: 'T2', set: { status: 'blocked' } },
            { op: 'link', from: 'T2', to: 'Q1', type: 'blocked_by' }
        ], build(START));
        expect(renderView(g).text).toContain('BLOCKED BY Q1 (Which bucket does finance read from?)');
        const g3 = build([{ op: 'set', id: 'T2', set: { status: 'in_progress' } }], g);
        expect(g3.edges.some(e => e.type === 'blocked_by')).toBe(false);
        const r = applyOps(build(START), [{ op: 'set', id: 'T2', set: { status: 'blocked' } }], 2);
        expect(r.errors).toEqual([]);
        expect(r.warnings.some(w => w.includes('T2 is blocked but names no blocker'))).toBe(true);
    });

    test('supersede keeps the old decision linked as the one it replaced', () => {
        const g = build([{ op: 'add', node: { id: 'D1', type: 'decision', text: 'Upload format', value: 'gzip CSV' } }], build(START));
        const g3 = build([{ op: 'supersede', old: 'D1', node: { id: 'D2', text: 'Upload format', value: 'Parquet', why: 'finance asked on the call' } }], g);
        expect(g3.nodes.find(n => n.id === 'D1')!.status).toBe('superseded');
        expect(renderView(g3).text).toContain('D2 Upload format = Parquet; why: finance asked on the call; REPLACES D1: gzip CSV');
    });

    test('subtask is accepted as task; remove works only for notes, references and next', () => {
        const g = build([
            { op: 'add', node: { id: 'T3', type: 'subtask', text: 'Retry on 503' } },
            { op: 'add', node: { id: 'N1', type: 'note', text: 'temp' } }
        ], build(START));
        expect(g.nodes.find(n => n.id === 'T3')!.type).toBe('task');
        expect(applyOps(g, [{ op: 'remove', id: 'T3' }], 3).errors[0]).toContain('only notes, references and the next step');
        expect(build([{ op: 'remove', id: 'N1' }], g).nodes.some(n => n.id === 'N1')).toBe(false);
    });

    test('next replaces the next step and keeps the old one in its history', () => {
        const g = build([{ op: 'next', text: 'Answer Q1 with the user' }], build(START));
        const next = g.nodes.filter(n => n.type === 'next');
        expect(next.length).toBe(1);
        expect(next[0]!.text).toBe('Answer Q1 with the user');
        expect(next[0]!.history[0]!.from).toBe('Finish the multipart upload in T2');
    });

    test('unverified marks show in the view and an empty string clears them', () => {
        const g = build([{ op: 'add', node: { id: 'F1', type: 'finding', text: 'Upload fails over 5 GB', unverified: 'seen once, not reproduced' } }], build(START));
        expect(renderView(g).text).toContain('F1 Upload fails over 5 GB [UNVERIFIED: seen once, not reproduced]');
        const g3 = build([{ op: 'set', id: 'F1', set: { unverified: '' } }], g);
        expect(g3.nodes.find(n => n.id === 'F1')!.unverified).toBeUndefined();
    });
});

describe('renderView', () => {
    test('the Goal section holds exactly the goal text, so the Goal lock keeps working', () => {
        const g = build(START);
        expect(goalSection(renderView(g).text)).toBe('Ship the billing export for the finance team');
    });

    test('live work comes before finished work and keeps its dependencies', () => {
        const text = renderView(build(START)).text;
        expect(text.indexOf('## Live work')).toBeLessThan(text.indexOf('## Done'));
        expect(text).toContain('IN_PROGRESS T2 Add the S3 upload (src/export/upload.ts); after T1 (done)');
        expect(text).toContain('## Open questions\n- Q1 Which bucket');
    });

    test('a budget keeps Goal, Next, live work and open questions, and names what it left out', () => {
        const ops: unknown[] = [...START];
        for (let i = 0; i < 300; i++) ops.push({ op: 'add', node: { id: `DONE${i}`, type: 'task', text: `Finished step number ${i} with a long description of what it did`, status: 'done' } });
        for (let i = 0; i < 100; i++) ops.push({ op: 'add', node: { id: `NOTE${i}`, type: 'note', text: `A note that is not urgent, number ${i}` } });
        const g = build(ops);
        const full = renderView(g);
        expect(full.shortened).toBe(false);
        const short = renderView(g, 6000);
        expect(short.shortened).toBe(true);
        expect(short.text.length).toBeLessThanOrEqual(6000);
        expect(short.text).toContain('## Goal');
        expect(short.text).toContain('IN_PROGRESS T2');
        expect(short.text).toContain('Q1 Which bucket');
        expect(short.text).toContain('Finish the multipart upload');
        expect(short.text).toContain('pacekeeper-checkpoint show --all');
        expect(short.notShown.some(s => s.startsWith('Notes'))).toBe(true);
    });

    test('pageView covers every line of the full view', () => {
        const ops: unknown[] = [...START];
        for (let i = 0; i < 200; i++) ops.push({ op: 'add', node: { id: `D${i}`, type: 'task', text: `done item ${i}`, status: 'done' } });
        const g = build(ops);
        const pages = pageView(g, 2000);
        expect(pages.length).toBeGreaterThan(1);
        const joined = pages.join('\n');
        for (let i = 0; i < 200; i++) expect(joined).toContain(`D${i} done item ${i}`);
        for (const p of pages) expect(p.length).toBeLessThanOrEqual(2200);
    });
});

describe('embedGraph / splitBody', () => {
    test('round-trips, including text with "--" and "-->" in it', () => {
        const g = build([...START, { op: 'add', node: { id: 'N1', type: 'note', text: 'run with --force --> then check' } }]);
        const body = embedGraph(renderView(g).text, g);
        const comment = body.slice(body.indexOf('<!-- pacekeeper-graph'));
        expect(comment.slice(4, -4)).not.toContain('--');
        const split = splitBody(body);
        expect(split.graph).toEqual(g);
        expect(goalSection(split.view)).toBe('Ship the billing export for the finance team');
    });

    test('a body with no graph is all view; a broken graph is reported, not thrown', () => {
        expect(splitBody('## Goal\nx\n')).toEqual({ view: '## Goal\nx\n', graph: null });
        const broken = splitBody('## Goal\nx\n\n<!-- pacekeeper-graph v1\n{nope\n-->\n');
        expect(broken.graph).toBeNull();
        expect(broken.graphError).toContain('does not parse');
        expect(broken.view).toBe('## Goal\nx\n');
    });

    test('seedGraphFromGoal starts a graph that later ops can build on', () => {
        const g = build([{ op: 'add', node: { id: 'T1', type: 'task', text: 'first' } }], seedGraphFromGoal('Port the tests'));
        expect(goalSection(renderView(g).text)).toBe('Port the tests');
        expect(g.cycle).toBe(1);
    });

    test('showNode prints fields, links both ways and history', () => {
        const g = build([{ op: 'set', id: 'T2', set: { status: 'blocked' } }, { op: 'link', from: 'T2', to: 'Q1', type: 'blocked_by' }], build(START));
        const out = showNode(g, 'T2')!;
        expect(out).toContain('T2 (task, blocked)');
        expect(out).toContain('blocked_by -> Q1');
        expect(out).toContain('depends_on -> T1');
        expect(out).toContain('<- relates from NEXT');
        expect(out).toContain('history: save 2 changed status, it was: in_progress');
        expect(showNode(g, 'ZZZ')).toBeNull();
    });
});

describe('budgetMarkdown', () => {
    const md = (statusLines: number): string => [
        '## Goal', 'Ship the export', '',
        '## Status', ...Array.from({ length: statusLines }, (_, i) => `- step ${i} done with some detail about it`), '',
        '## In flight', 'Writing upload.ts', '',
        '## Next', 'Finish multipart', '',
        '## Open questions', 'Which bucket?', '',
        '## References', '- PR 12'
    ].join('\n') + '\n';

    test('a body that fits is returned byte for byte', () => {
        const body = md(5);
        expect(budgetMarkdown(body, 25000)).toEqual({ text: body, shortened: false, notShown: [] });
    });

    test('a long body keeps the core sections whole and the newest Status lines', () => {
        const body = md(2000);
        const r = budgetMarkdown(body, 5000);
        expect(r.shortened).toBe(true);
        expect(r.text.length).toBeLessThanOrEqual(5200);
        for (const s of ['## Goal', 'Ship the export', '## In flight', 'Writing upload.ts', '## Next', 'Finish multipart', '## Open questions', 'Which bucket?', '## References', 'PR 12']) {
            expect(r.text).toContain(s);
        }
        expect(r.text).toContain('step 1999 done');
        expect(r.text).not.toContain('step 0 done');
        expect(r.text).toContain('earlier lines not shown');
        expect(goalSection(r.text)).toBe('Ship the export');
    });

    test('pageMarkdown keeps every line', () => {
        const body = md(500);
        const joined = pageMarkdown(body, 3000).join('\n');
        for (let i = 0; i < 500; i++) expect(joined).toContain(`- step ${i} done`);
    });
});

describe('applyOps reads near-miss edits the way they were meant', () => {
    test('flat add and set, spelling variants of statuses, types and links', () => {
        const g = build(START);
        const r = applyOps(g, [
            { op: 'add', id: 'B1', type: 'bug', text: 'Upload drops the last part', where: 'src/export/upload.ts:88' },
            { op: 'set', id: 'T2', status: 'Blocked', blocked_by: 'B1' },
            { op: 'add', node: { id: 'T3', type: 'subtask', text: 'Retry on 503', status: 'todo', depends_on: ['T2'] } },
            { op: 'update', id: 'Q1', set: { status: 'resolved', answer: 'finance-exports' } },
            { op: 'link', from: 'Q1', to: 'T3', type: 'Depends-On' },
            { op: 'set', id: 'T1', set: { state: 'completed', reason: 'tests pass', value: 3 } }
        ], 2);
        expect(r.errors).toEqual([]);
        const by = (id: string) => r.graph.nodes.find(n => n.id === id)!;
        expect(by('B1').type).toBe('finding');
        expect(by('B1').where).toBe('src/export/upload.ts:88');
        expect(by('T2').status).toBe('blocked');
        expect(by('T3').type).toBe('task');
        expect(by('T3').status).toBe('open');
        expect(by('Q1').status).toBe('answered');
        expect(by('T1').why).toBe('tests pass');
        expect(by('T1').value).toBe('3');
        expect(r.graph.edges).toContainEqual({ from: 'T2', to: 'B1', type: 'blocked_by' });
        expect(r.graph.edges).toContainEqual({ from: 'T3', to: 'T2', type: 'depends_on' });
        expect(r.graph.edges).toContainEqual({ from: 'Q1', to: 'T3', type: 'depends_on' });
    });

    test('"blocks" is stored as the reverse blocked_by link', () => {
        const g = build(START);
        const r = applyOps(g, [
            { op: 'set', id: 'T2', set: { status: 'blocked' } },
            { op: 'link', from: 'Q1', to: 'T2', type: 'blocks' }
        ], 2);
        expect(r.errors).toEqual([]);
        expect(r.warnings).toEqual([]);
        expect(r.graph.edges).toContainEqual({ from: 'T2', to: 'Q1', type: 'blocked_by' });
    });

    test('a link may name an item added later in the same save', () => {
        const g = build(START);
        const r = applyOps(g, [
            { op: 'link', from: 'T4', to: 'T2', type: 'depends_on' },
            { op: 'next', text: 'Start T4', task: 'T4' },
            { op: 'add', node: { id: 'T4', type: 'task', text: 'Write the import side' } }
        ], 2);
        expect(r.errors).toEqual([]);
        expect(r.graph.edges).toContainEqual({ from: 'T4', to: 'T2', type: 'depends_on' });
        expect(r.graph.edges).toContainEqual({ from: 'NEXT', to: 'T4', type: 'relates' });
    });

    test('a set on a new id with a type and text is an add; without them it is an error with a hint', () => {
        const g = build(START);
        const ok = applyOps(g, [{ op: 'set', id: 'R1', set: { type: 'reference', text: 'Finance spec', where: 'docs/finance.md' } }], 2);
        expect(ok.errors).toEqual([]);
        expect(ok.graph.nodes.find(n => n.id === 'R1')!.type).toBe('reference');
        const bad = applyOps(g, [{ op: 'set', id: 'T', set: { status: 'done' } }], 2);
        expect(bad.errors[0]).toContain('did you mean');
        expect(bad.errors[0]).toContain('"op":"add"');
    });

    test('re-sending the same goal is harmless; ids with spaces are read the same in every op', () => {
        const g = build(START);
        const r = applyOps(g, [
            { op: 'add', node: { id: 'GOAL', type: 'goal', text: 'Ship the billing export  for the finance team' } },
            { op: 'add', node: { id: 'fix upload', type: 'task', text: 'Fix the upload' } },
            { op: 'set', id: 'fix upload', set: { status: 'in progress' } }
        ], 2);
        expect(r.errors).toEqual([]);
        expect(r.graph.nodes.find(n => n.id === 'fix-upload')!.status).toBe('in_progress');
    });

    test('unknown fields are reported, not silently dropped', () => {
        const g = build(START);
        const r = applyOps(g, [{ op: 'set', id: 'T2', set: { priority: 'high' } }], 2);
        expect(r.errors).toEqual([]);
        expect(r.warnings[0]).toContain('"priority"');
    });
});

describe('applyOps clears fields a status change makes stale', () => {
    test('why and unverified move to history on a status change unless restated', () => {
        const g = build([
            ...START,
            { op: 'set', id: 'Q1', set: { why: 'user said not sure yet' } },
            { op: 'set', id: 'T2', set: { unverified: 'tests not run', why: 'needed for the export' } }
        ]);
        const r = applyOps(g, [
            { op: 'set', id: 'Q1', set: { status: 'answered', answer: 'finance-exports' } },
            { op: 'set', id: 'T2', set: { status: 'blocked', why: 'needed for the export' } }
        ], 2);
        expect(r.errors).toEqual([]);
        const q = r.graph.nodes.find(n => n.id === 'Q1')!;
        expect(q.why).toBeUndefined();
        expect(q.history).toContainEqual({ cycle: 2, field: 'why', from: 'user said not sure yet' });
        const t = r.graph.nodes.find(n => n.id === 'T2')!;
        expect(t.why).toBe('needed for the export');
        expect(t.unverified).toBeUndefined();
        expect(r.notes[0]).toContain('Q1 why');
        expect(r.notes[0]).toContain('T2 unverified');
        expect(showNode(r.graph, 'Q1')).toContain('changed why, it was: user said not sure yet');
    });

    test('a decision keeps its reason when superseded, and a same-status set clears nothing', () => {
        const g = build([...START, { op: 'add', node: { id: 'D1', type: 'decision', text: 'Format', value: 'CSV', why: 'finance asked' } }]);
        const r = applyOps(g, [
            { op: 'supersede', old: 'D1', node: { id: 'D2', text: 'Format', value: 'Parquet' } },
            { op: 'set', id: 'T2', set: { status: 'in_progress', where: 'src/export/multipart.ts' } }
        ], 2);
        expect(r.errors).toEqual([]);
        expect(r.graph.nodes.find(n => n.id === 'D1')!.why).toBe('finance asked');
        expect(r.notes).toEqual([]);
    });

    test('an unblocked task keeps what blocked it, and the view says so', () => {
        const g = build([...START,
            { op: 'add', node: { id: 'F1', type: 'finding', text: 'Off-by-one in the cursor', where: 'q.go:278' } },
            { op: 'set', id: 'T2', set: { status: 'blocked' } },
            { op: 'link', from: 'T2', to: 'F1', type: 'blocked_by' }]);
        const r = applyOps(g, [
            { op: 'set', id: 'F1', set: { status: 'fixed', value: 'afe1207' } },
            { op: 'set', id: 'T2', set: { status: 'done' } }
        ], 2);
        expect(r.errors).toEqual([]);
        expect(r.graph.edges.some(e => e.type === 'blocked_by')).toBe(false);
        const view = renderView(r.graph).text;
        expect(view).toMatch(/T2 Add the S3 upload.*after T1 \(done\); was blocked by F1/);
        expect(view).toMatch(/F1 Off-by-one in the cursor \(q\.go:278\), fixed in afe1207; blocked T2 until then/);
    });
});

describe('renderView keeps open-work links and shortens closed history first', () => {
    const big = (): Graph => {
        const ops: unknown[] = [...START,
            { op: 'add', node: { id: 'Q2', type: 'question', text: 'Can the mirror sample enterprise tenants?' } },
            { op: 'add', node: { id: 'T5', type: 'task', text: 'Diff top-10 results per query', status: 'blocked' } },
            { op: 'link', from: 'T5', to: 'Q2', type: 'blocked_by' },
            { op: 'add', node: { id: 'T6', type: 'task', text: 'Backpressure when the cluster is red', depends_on: 'T5' } }];
        for (let i = 0; i < 120; i++) {
            ops.push({ op: 'add', node: { id: `D${i}`, type: 'task', text: `Finished step ${i} `.repeat(6), status: 'done', unverified: 'commit not shown; check git log '.repeat(3), depends_on: 'T1' } });
        }
        for (let i = 0; i < 20; i++) ops.push({ op: 'add', node: { id: `S${i}`, type: 'setting', text: `Setting ${i}`, value: `v${i}` } });
        return build(ops);
    };

    test('a question shows the work it blocks, and live tasks show what needs them', () => {
        const view = renderView(big()).text;
        expect(view).toMatch(/- Q2 Can the mirror sample enterprise tenants\?; BLOCKS T5 \(Diff top-10 results per query\)/);
        expect(view).toMatch(/BLOCKED T5 .*BLOCKED BY Q2 .*needed by T6/);
    });

    test('over budget, Done is shortened (keeping its dependencies) before settings are touched', () => {
        const g = big();
        const full = renderView(g).text;
        const r = renderView(g, Math.floor(full.length * 0.6));
        expect(r.shortened).toBe(true);
        expect(r.text.length).toBeLessThanOrEqual(Math.floor(full.length * 0.6));
        expect(r.notShown).toContain('Done (shortened)');
        expect(r.text).toContain('## Settings\n- S0 Setting 0 = v0');
        expect(r.text).toMatch(/- D0 Finished step 0.*\[UNVERIFIED\]; after T1 \(done\)/);
        expect(r.text).toContain('BLOCKS T5');
    });

    test('very tight: Done drops to ids, then out, while live work and its links stay', () => {
        const g = big();
        const r = renderView(g, 4000);
        expect(r.text).toContain('BLOCKED BY Q2');
        expect(r.text).toContain('needed by T6');
        expect(r.text).toContain('BLOCKS T5');
        expect(r.notShown.some(s => s.startsWith('Done'))).toBe(true);
        expect(r.notShown.indexOf(r.notShown.find(s => s.startsWith('Done'))!)).toBeGreaterThanOrEqual(0);
    });
});
