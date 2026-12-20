// Graph checkpoint v2: built for very long, tangled tasks resumed in a fresh session.
// Changes from v1 (../src/graph.ts):
//  - code keeps history: when a status, value or owner changes, the old value is
//    recorded automatically, so the resume view can say "now X (was Y)" and a
//    reader is less likely to act on a stale value;
//  - 'supersede' op for reversed decisions: the old decision is kept, marked
//    superseded, and linked, so the reversal itself is remembered;
//  - 'setting' and 'workstream' node types for values and owners that change;
//  - blocked work must name its blocker (blocked_by edge), cleared automatically
//    when the work is unblocked;
//  - validation: unknown ids, bad statuses and dangling edges are reported so
//    the writer can fix them before the save is accepted;
//  - resume view puts the live frontier first and keeps finished work to one line.

export type NodeType = 'goal' | 'constraint' | 'workstream' | 'subtask' | 'setting' | 'decision'
    | 'rejected' | 'question' | 'finding' | 'next' | 'note';
export const STATUSES = ['open', 'in_progress', 'blocked', 'done', 'deferred', 'cancelled',
    'current', 'superseded', 'answered', 'fixed'] as const;
export type Status = typeof STATUSES[number];
export type EdgeType = 'depends_on' | 'blocked_by' | 'supersedes' | 'part_of' | 'touches' | 'relates';
const EDGE_TYPES = new Set<EdgeType>(['depends_on', 'blocked_by', 'supersedes', 'part_of', 'touches', 'relates']);
const NODE_TYPES = new Set<NodeType>(['goal', 'constraint', 'workstream', 'subtask', 'setting', 'decision', 'rejected', 'question', 'finding', 'next', 'note']);

export interface Change { cycle: number; field: string; from: string }
export interface GNode {
    id: string; type: NodeType; text: string;
    status?: Status; value?: string; owner?: string; why?: string; where?: string; answer?: string;
    born: number; updated: number; history: Change[];
}
export interface GEdge { from: string; to: string; type: EdgeType }
export interface Graph { version: 2; cycle: number; nodes: GNode[]; edges: GEdge[] }

type Fields = Partial<Pick<GNode, 'text' | 'status' | 'value' | 'owner' | 'why' | 'where' | 'answer'>>;
export type Op =
    | { op: 'add'; node: Fields & { id: string; type: NodeType } }
    | { op: 'set'; id: string; set: Fields }
    | { op: 'link'; from: string; to: string; type: EdgeType }
    | { op: 'unlink'; from: string; to: string; type: EdgeType }
    | { op: 'supersede'; old: string; node: Fields & { id: string } }
    | { op: 'next'; text: string; subtask?: string };

export function emptyGraph(): Graph { return { version: 2, cycle: 0, nodes: [], edges: [] }; }

const TRACKED: (keyof Fields)[] = ['status', 'value', 'owner', 'answer'];

export function applyOps(prev: Graph, ops: Op[], cycle: number): { graph: Graph; errors: string[]; warnings: string[] } {
    const g: Graph = structuredClone(prev); g.cycle = cycle;
    const errors: string[] = []; const warnings: string[] = [];
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    const setFields = (n: GNode, f: Fields, i: number): void => {
        if (f.status !== undefined && !STATUSES.includes(f.status)) { errors.push(`op ${i}: bad status '${f.status}' on ${n.id}`); return; }
        for (const k of TRACKED) {
            const nv = f[k]; const ov = n[k];
            if (nv !== undefined && ov !== undefined && nv !== ov) n.history.push({ cycle, field: k, from: String(ov) });
        }
        Object.assign(n, Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)));
        n.updated = cycle;
        if (f.status && f.status !== 'blocked') g.edges = g.edges.filter(e => !(e.from === n.id && e.type === 'blocked_by'));
    };
    for (const [i, o] of ops.entries()) {
        try {
            if (o.op === 'add') {
                const n = o.node;
                if (!n || typeof n.id !== 'string' || !NODE_TYPES.has(n.type) || typeof n.text !== 'string') { errors.push(`op ${i}: bad add (needs id, type, text)`); continue; }
                const ex = byId.get(n.id);
                if (ex) {
                    if (ex.type === 'goal') { errors.push(`op ${i}: goal is locked`); continue; }
                    if (ex.type !== n.type) { errors.push(`op ${i}: id ${n.id} already exists as a ${ex.type}`); continue; }
                    setFields(ex, n, i); warnings.push(`op ${i}: ${n.id} already existed, treated as set`); continue;
                }
                if (n.type === 'goal' && g.nodes.some(x => x.type === 'goal')) { errors.push(`op ${i}: goal is locked`); continue; }
                if (n.status !== undefined && !STATUSES.includes(n.status)) { errors.push(`op ${i}: bad status '${n.status}'`); continue; }
                const node: GNode = { ...n, born: cycle, updated: cycle, history: [] } as GNode;
                g.nodes.push(node); byId.set(node.id, node);
            } else if (o.op === 'set') {
                const ex = byId.get(o.id);
                if (!ex) { errors.push(`op ${i}: set on unknown id ${o.id}`); continue; }
                if (ex.type === 'goal') { errors.push(`op ${i}: goal is locked`); continue; }
                setFields(ex, o.set ?? {}, i);
            } else if (o.op === 'link' || o.op === 'unlink') {
                if (!EDGE_TYPES.has(o.type)) { errors.push(`op ${i}: bad edge type ${o.type}`); continue; }
                if (!byId.has(o.from) || !byId.has(o.to)) { errors.push(`op ${i}: ${o.op} with unknown id ${byId.has(o.from) ? o.to : o.from}`); continue; }
                const has = g.edges.some(e => e.from === o.from && e.to === o.to && e.type === o.type);
                if (o.op === 'link' && !has) g.edges.push({ from: o.from, to: o.to, type: o.type });
                if (o.op === 'unlink') g.edges = g.edges.filter(e => !(e.from === o.from && e.to === o.to && e.type === o.type));
            } else if (o.op === 'supersede') {
                const old = byId.get(o.old);
                if (!old) { errors.push(`op ${i}: supersede of unknown id ${o.old}`); continue; }
                if (!o.node?.id || typeof o.node.text !== 'string') { errors.push(`op ${i}: supersede needs node.id and node.text`); continue; }
                if (byId.has(o.node.id)) { errors.push(`op ${i}: ${o.node.id} already exists`); continue; }
                setFields(old, { status: 'superseded' }, i);
                const node: GNode = { ...o.node, type: old.type, status: 'current', born: cycle, updated: cycle, history: [] } as GNode;
                g.nodes.push(node); byId.set(node.id, node);
                g.edges.push({ from: node.id, to: old.id, type: 'supersedes' });
            } else if (o.op === 'next') {
                g.nodes = g.nodes.filter(n => n.type !== 'next'); byId.forEach((n, k) => { if (n.type === 'next') byId.delete(k); });
                const node: GNode = { id: 'NEXT', type: 'next', text: o.text, born: cycle, updated: cycle, history: [] };
                g.nodes.push(node); byId.set('NEXT', node);
                if (o.subtask) { if (byId.has(o.subtask)) g.edges.push({ from: 'NEXT', to: o.subtask, type: 'relates' }); else errors.push(`op ${i}: next names unknown subtask ${o.subtask}`); }
            } else { errors.push(`op ${i}: unknown op ${(o as { op: string }).op}`); }
        } catch (e) { errors.push(`op ${i}: ${(e as Error).message}`); }
    }
    for (const n of g.nodes) {
        if (n.type === 'subtask' && n.status === 'blocked' && !g.edges.some(e => e.from === n.id && e.type === 'blocked_by'))
            warnings.push(`${n.id} is blocked but has no blocked_by edge: link it to the bug, question or subtask that blocks it`);
    }
    g.edges = g.edges.filter(e => byId.has(e.from) && byId.has(e.to));
    return { graph: g, errors, warnings };
}

const was = (n: GNode, field: string): string => {
    const old = n.history.filter(h => h.field === field).map(h => h.from);
    return old.length ? ` (was ${[...old].reverse().join(', then ')})` : '';
};

/** Resume view: the live frontier first, finished work one line each, nothing dropped. */
export function render(g: Graph): string {
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    const of = (t: NodeType) => g.nodes.filter(n => n.type === t);
    const out = (e: EdgeType, id: string) => g.edges.filter(x => x.from === id && x.type === e).map(x => x.to);
    const o: string[] = [];
    const sec = (t: string, lines: string[]) => { if (lines.length) o.push(`## ${t}`, ...lines, ''); };
    const why = (n: GNode) => (n.why ? `; why: ${n.why}` : '');
    sec('Goal (locked)', of('goal').map(n => n.text));
    sec('Next', of('next').map(n => n.text + (out('relates', n.id).length ? ` [${out('relates', n.id).join(', ')}]` : '')));
    sec('Constraints (current rules)', of('constraint').map(n => `- ${n.id}: ${n.text}${n.value ? ` = ${n.value}${was(n, 'value')}` : ''}`));
    sec('Settings (current values)', of('setting').map(n => `- ${n.id} ${n.text} = ${n.value ?? '?'}${was(n, 'value')}${why(n)}`));
    sec('Workstreams and reviewers', of('workstream').map(n => `- ${n.id} ${n.text}: reviewer ${n.owner ?? '?'}${was(n, 'owner')}`));
    const sub = of('subtask');
    const label = (n: GNode) => `${n.id} ${n.text}`;
    const liveLine = (n: GNode) => {
        const deps = out('depends_on', n.id).map(d => (byId.get(d)?.status === 'done' ? `${d} (done)` : d));
        const blk = out('blocked_by', n.id).map(b => `${b}${byId.get(b) ? ` (${byId.get(b)!.text})` : ''}`);
        const ws = out('part_of', n.id)[0];
        return `- ${(n.status ?? 'open').toUpperCase()} ${label(n)}${ws ? ` [${ws}]` : ''}${blk.length ? `; BLOCKED BY ${blk.join(', ')}` : ''}${deps.length ? `; after ${deps.join(', ')}` : ''}${n.history.some(h => h.field === 'status' && h.from === 'done') ? '; REOPENED after being done' : ''}`;
    };
    const order = ['in_progress', 'blocked', 'open'];
    sec('Live work', sub.filter(n => order.includes(n.status ?? 'open')).sort((a, b) => order.indexOf(a.status ?? 'open') - order.indexOf(b.status ?? 'open')).map(liveLine));
    sec('Parked or dropped', sub.filter(n => n.status === 'deferred' || n.status === 'cancelled').map(n => `- ${n.status!.toUpperCase()} ${label(n)}${out('depends_on', n.id).length ? `; after ${out('depends_on', n.id).join(', ')}` : ''}${why(n)}`));
    sec('Current decisions', of('decision').filter(n => n.status !== 'superseded').map(n => {
        const chain: string[] = []; let cur = n;
        for (;;) { const p = out('supersedes', cur.id)[0]; if (!p || !byId.get(p)) break; cur = byId.get(p)!; chain.push(`${cur.id}: ${cur.value ?? cur.text}`); }
        return `- ${n.id} ${n.text}${n.value ? ` = ${n.value}` : ''}${why(n)}${chain.length ? `; REPLACES ${chain.join(', which replaced ')}` : ''}`;
    }));
    sec('Rejected approaches (do not retry)', of('rejected').map(n => `- ${n.id} ${n.text}${why(n)}`));
    const qs = of('question');
    sec('Open questions to the user', qs.filter(n => n.status !== 'answered').map(n => `- ${n.id} ${n.text}`));
    sec('Answered questions', qs.filter(n => n.status === 'answered').map(n => `- ${n.id} ${n.text} -> ${n.answer ?? '?'}`));
    const fs = of('finding');
    sec('Open bugs', fs.filter(n => n.status !== 'fixed').map(n => `- ${n.id} ${n.text}${n.where ? ` at ${n.where}` : ''}`));
    sec('Fixed bugs', fs.filter(n => n.status === 'fixed').map(n => `- ${n.id} ${n.text}${n.where ? ` at ${n.where}` : ''}${n.value ? `, fixed in ${n.value}` : ''}`));
    sec('Done', sub.filter(n => n.status === 'done').map(n => `- ${label(n)}${out('part_of', n.id)[0] ? ` [${out('part_of', n.id)[0]}]` : ''}${out('depends_on', n.id).length ? `; after ${out('depends_on', n.id).join(', ')}` : ''}`));
    sec('Notes', of('note').map(n => `- ${n.id} ${n.text}`));
    return o.join('\n').trimEnd() + '\n';
}

/** One node with all its edges and history, for on-demand lookups. */
export function show(g: Graph, id: string): string {
    const n = g.nodes.find(x => x.id === id);
    if (!n) return `no node ${id}\n`;
    const lines = [JSON.stringify({ ...n, history: undefined })];
    for (const h of n.history) lines.push(`  history: cycle ${h.cycle} ${h.field} was ${h.from}`);
    for (const e of g.edges) if (e.from === id || e.to === id) lines.push(`  edge: ${e.from} -${e.type}-> ${e.to}`);
    return lines.join('\n') + '\n';
}

export function extractOps(reply: string): Op[] | null {
    const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(reply);
    const raw = (fence?.[1] ?? reply).trim();
    const s = raw.indexOf('['); const e = raw.lastIndexOf(']');
    if (s < 0 || e < s) return null;
    try { const v = JSON.parse(raw.slice(s, e + 1)); return Array.isArray(v) ? v as Op[] : null; } catch { return null; }
}
