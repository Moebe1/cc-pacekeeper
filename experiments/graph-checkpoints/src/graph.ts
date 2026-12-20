// Prototype: an object-graph checkpoint. Not wired into the plugin.
//
// The model never rewrites the whole checkpoint. It emits a small list of ops
// (add / update / link) against the previous graph; this code applies them,
// so anything the model does not touch survives unchanged. A renderer turns
// the graph back into a compact markdown-like prompt for resume.

export type NodeType =
    | 'goal' | 'constraint' | 'subtask' | 'decision' | 'rejected'
    | 'question' | 'finding' | 'file' | 'next';

export type NodeStatus =
    | 'open' | 'in_progress' | 'done' | 'deferred' | 'parked' | 'resolved';

export interface GNode {
    id: string;
    type: NodeType;
    text: string;
    status?: NodeStatus;
    /** Why: the reason behind a decision, rejection, constraint or deferral. */
    why?: string;
    /** 'user' when the user said it; anything else is the agent's own work. */
    source?: 'user' | 'agent';
    /** Session (cycle) number the node was created in. */
    born: number;
    updated: number;
}

export type EdgeType = 'depends_on' | 'resolves' | 'touches' | 'supersedes' | 'part_of' | 'blocks';

export interface GEdge { from: string; to: string; type: EdgeType }

export interface Graph { version: 1; cycle: number; nodes: GNode[]; edges: GEdge[] }

export type Op =
    | { op: 'add'; node: Omit<GNode, 'born' | 'updated'> }
    | { op: 'update'; id: string; set: Partial<Pick<GNode, 'text' | 'status' | 'why'>> }
    | { op: 'link'; from: string; to: string; type: EdgeType };

export interface ApplyResult { graph: Graph; errors: string[] }

export function emptyGraph(): Graph { return { version: 1, cycle: 0, nodes: [], edges: [] }; }

const NODE_TYPES = new Set<NodeType>(['goal', 'constraint', 'subtask', 'decision', 'rejected', 'question', 'finding', 'file', 'next']);
const EDGE_TYPES = new Set<EdgeType>(['depends_on', 'resolves', 'touches', 'supersedes', 'part_of', 'blocks']);

/**
 * Apply ops for one checkpoint cycle. Invalid ops are skipped and reported,
 * never fatal: a bad op must not cost the rest of the save. The goal node is
 * immutable once written (the graph's version of the lane goal lock).
 * `next` nodes are replaced wholesale each cycle: there is one current next.
 */
export function applyOps(prev: Graph, ops: Op[], cycle: number): ApplyResult {
    const g: Graph = structuredClone(prev);
    g.cycle = cycle;
    const errors: string[] = [];
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    const addsNext = ops.some(o => o.op === 'add' && o.node?.type === 'next');
    if (addsNext) {
        const old = new Set(g.nodes.filter(n => n.type === 'next').map(n => n.id));
        g.nodes = g.nodes.filter(n => !old.has(n.id));
        g.edges = g.edges.filter(e => !old.has(e.from) && !old.has(e.to));
        for (const id of old) byId.delete(id);
    }
    for (const [i, o] of ops.entries()) {
        if (o.op === 'add') {
            const n = o.node;
            if (!n || typeof n.id !== 'string' || !NODE_TYPES.has(n.type) || typeof n.text !== 'string') { errors.push(`op ${i}: bad add`); continue; }
            if (byId.has(n.id)) {
                // Dedup: re-adding an existing id is treated as an update, not a copy.
                const ex = byId.get(n.id)!;
                if (ex.type === 'goal') { errors.push(`op ${i}: goal is locked`); continue; }
                Object.assign(ex, { text: n.text, status: n.status ?? ex.status, why: n.why ?? ex.why, updated: cycle });
                continue;
            }
            if (n.type === 'goal' && g.nodes.some(x => x.type === 'goal')) { errors.push(`op ${i}: goal is locked`); continue; }
            const node: GNode = { ...n, born: cycle, updated: cycle };
            g.nodes.push(node); byId.set(node.id, node);
        } else if (o.op === 'update') {
            const ex = byId.get(o.id);
            if (!ex) { errors.push(`op ${i}: update of unknown id ${o.id}`); continue; }
            if (ex.type === 'goal') { errors.push(`op ${i}: goal is locked`); continue; }
            Object.assign(ex, o.set ?? {}, { updated: cycle });
        } else if (o.op === 'link') {
            if (!byId.has(o.from) || !byId.has(o.to) || !EDGE_TYPES.has(o.type)) { errors.push(`op ${i}: bad link ${o.from}->${o.to}`); continue; }
            if (!g.edges.some(e => e.from === o.from && e.to === o.to && e.type === o.type)) g.edges.push({ from: o.from, to: o.to, type: o.type });
        } else {
            errors.push(`op ${i}: unknown op`);
        }
    }
    return { graph: g, errors };
}

/** Subtasks whose depends_on targets are all done: the "ready" set, as in beads' `bd ready`. */
export function readySubtasks(g: Graph): GNode[] {
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    return g.nodes.filter(n => n.type === 'subtask' && (n.status === 'open' || n.status === undefined))
        .filter(n => g.edges.filter(e => e.from === n.id && e.type === 'depends_on')
            .every(e => byId.get(e.to)?.status === 'done'));
}

export type View = 'full' | 'open';

/**
 * Render for resume. 'full' keeps every node; done work collapses to one line
 * each. 'open' is the partial-load view: goal, constraints, decisions with
 * their why, rejections, and everything not done — enough to continue, no
 * history of finished subtasks or files.
 */
export function render(g: Graph, view: View = 'full', withIds = true): string {
    const id = (n: GNode): string => (withIds ? `[${n.id}] ` : '');
    const why = (n: GNode): string => (n.why ? ` — why: ${n.why}` : '');
    const src = (n: GNode): string => (n.source === 'user' ? ' (user)' : '');
    const of = (t: NodeType): GNode[] => g.nodes.filter(n => n.type === t);
    const edgesFrom = (n: GNode, t: EdgeType): string[] => g.edges.filter(e => e.from === n.id && e.type === t).map(e => e.to);
    const out: string[] = [];
    const sec = (title: string, lines: string[]): void => { if (lines.length) out.push(`## ${title}`, ...lines, ''); };

    sec('Goal', of('goal').map(n => n.text));
    sec('Next', of('next').map(n => `${id(n)}${n.text}`));
    sec('Constraints', of('constraint').map(n => `- ${id(n)}${n.text}${src(n)}${why(n)}`));
    const sub = of('subtask');
    const live = sub.filter(n => n.status !== 'done');
    const ready = new Set(readySubtasks(g).map(n => n.id));
    sec('Subtasks open', live.map(n => {
        const deps = edgesFrom(n, 'depends_on');
        const tag = n.status === 'in_progress' ? 'IN PROGRESS' : n.status === 'deferred' ? 'DEFERRED' : n.status === 'parked' ? 'PARKED' : ready.has(n.id) ? 'ready' : 'blocked';
        return `- ${id(n)}${tag}: ${n.text}${deps.length ? ` (after ${deps.join(', ')})` : ''}${why(n)}`;
    }));
    if (view === 'full') sec('Subtasks done', sub.filter(n => n.status === 'done').map(n => `- ${id(n)}${n.text}`));
    sec('Decisions', of('decision').map(n => `- ${id(n)}${n.text}${src(n)}${why(n)}${edgesFrom(n, 'resolves').length ? ` (resolves ${edgesFrom(n, 'resolves').join(', ')})` : ''}`));
    sec('Rejected', of('rejected').map(n => `- ${id(n)}${n.text}${why(n)}`));
    const qs = of('question');
    sec('Open questions', qs.filter(n => n.status !== 'resolved').map(n => `- ${id(n)}${n.text}`));
    if (view === 'full') sec('Resolved questions', qs.filter(n => n.status === 'resolved').map(n => `- ${id(n)}${n.text}`));
    const findings = of('finding').filter(n => view === 'full' || n.status !== 'done');
    sec('Findings / parked', findings.map(n => `- ${id(n)}${n.status && n.status !== 'open' ? `${n.status.toUpperCase()}: ` : ''}${n.text}${why(n)}`));
    if (view === 'full') sec('Files touched', of('file').map(n => `- ${id(n)}${n.text}${n.why ? ` — ${n.why}` : ''}`));
    return out.join('\n').trimEnd() + '\n';
}

/** Rough token estimate (chars/4). Real Claude tokenisation differs; good enough to compare two formats. */
export function approxTokens(s: string): number { return Math.ceil(s.length / 4); }

/** Pull the first JSON array out of a model reply (tolerates prose or a ``` fence around it). */
export function extractOps(reply: string): Op[] | null {
    const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(reply);
    const raw = (fence?.[1] ?? reply).trim();
    const start = raw.indexOf('['); const end = raw.lastIndexOf(']');
    if (start < 0 || end < start) return null;
    try { const v = JSON.parse(raw.slice(start, end + 1)); return Array.isArray(v) ? v as Op[] : null; } catch { return null; }
}
