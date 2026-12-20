import { describe, expect, test } from 'bun:test';
import { applyOps, emptyGraph, extractOps, readySubtasks, render } from './graph';

describe('graph checkpoint prototype', () => {
    test('untouched nodes survive a cycle; goal is locked', () => {
        let { graph } = applyOps(emptyGraph(), [
            { op: 'add', node: { id: 'g', type: 'goal', text: 'do X' } },
            { op: 'add', node: { id: 'c1', type: 'constraint', text: 'no deps', source: 'user' } }
        ], 1);
        const r = applyOps(graph, [
            { op: 'update', id: 'g', set: { text: 'paraphrase' } },
            { op: 'add', node: { id: 'g2', type: 'goal', text: 'another' } }
        ], 2);
        expect(r.errors.length).toBe(2);
        graph = r.graph;
        expect(graph.nodes.find(n => n.id === 'g')!.text).toBe('do X');
        expect(graph.nodes.find(n => n.id === 'c1')).toBeDefined();
    });

    test('re-adding an id updates instead of duplicating', () => {
        const a = applyOps(emptyGraph(), [{ op: 'add', node: { id: 's1', type: 'subtask', text: 'a', status: 'open' } }], 1).graph;
        const b = applyOps(a, [{ op: 'add', node: { id: 's1', type: 'subtask', text: 'a', status: 'done' } }], 2).graph;
        expect(b.nodes.filter(n => n.id === 's1').length).toBe(1);
        expect(b.nodes[0]!.status).toBe('done');
    });

    test('ready set follows depends_on', () => {
        const g = applyOps(emptyGraph(), [
            { op: 'add', node: { id: 's1', type: 'subtask', text: 'impl', status: 'open' } },
            { op: 'add', node: { id: 's2', type: 'subtask', text: 'docs', status: 'open' } },
            { op: 'link', from: 's2', to: 's1', type: 'depends_on' }
        ], 1).graph;
        expect(readySubtasks(g).map(n => n.id)).toEqual(['s1']);
        const g2 = applyOps(g, [{ op: 'update', id: 's1', set: { status: 'done' } }], 2).graph;
        expect(readySubtasks(g2).map(n => n.id)).toEqual(['s2']);
    });

    test('one current next; open view drops done work', () => {
        let g = applyOps(emptyGraph(), [
            { op: 'add', node: { id: 'n1', type: 'next', text: 'first' } },
            { op: 'add', node: { id: 's1', type: 'subtask', text: 'shipped thing', status: 'done' } }
        ], 1).graph;
        g = applyOps(g, [{ op: 'add', node: { id: 'n2', type: 'next', text: 'second' } }], 2).graph;
        expect(g.nodes.filter(n => n.type === 'next').map(n => n.id)).toEqual(['n2']);
        expect(render(g, 'open')).not.toContain('shipped thing');
        expect(render(g, 'full')).toContain('shipped thing');
    });

    test('extractOps tolerates a fence and prose', () => {
        expect(extractOps('here:\n```json\n[{"op":"update","id":"a","set":{}}]\n```')!.length).toBe(1);
        expect(extractOps('no json')).toBeNull();
    });
});
