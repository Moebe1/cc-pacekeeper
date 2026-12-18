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
            { op: 'set', id: 'T2', set: { status: 'finished' } },
            { op: 'link', from: 'T2', to: 'T9', type: 'depends_on' },
            { op: 'frobnicate' },
            'not an object'
        ], 2);
        expect(r.errors.length).toBe(5);
        expect(r.errors[0]).toStartWith('op 1:');
        expect(g.nodes.find(n => n.id === 'T2')!.status).toBe('in_progress');
    });

    test('ops must be an array', () => {
        expect(applyOps(emptyGraph(), { op: 'add' }, 1).errors).toEqual(['ops must be a JSON array of edit objects']);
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
