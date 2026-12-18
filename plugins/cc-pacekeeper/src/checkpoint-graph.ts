/**
 * Graph checkpoints: a typed store of the work, saved as small edits, plus a
 * markdown view rendered from it.
 *
 * Why: a markdown checkpoint is rewritten whole on every save. Over a long
 * task resumed many times it grows by a cycle's worth each time, so saves get
 * slower, the resume print passes the size Claude Code shows in full, and
 * items drop as the writer summarizes. A graph is edited, not rewritten: a
 * save sends only what changed, old values keep their history, reversed
 * decisions stay linked to what they replaced, and the resume view puts the
 * live work first under a size budget.
 *
 * Storage: one checkpoint file, same as today. The body is the rendered view
 * (so `## Goal`, `list`, and the Goal lock keep working on it) followed by the
 * graph as JSON inside an HTML comment:
 *
 *     ## Goal
 *     ...
 *     <!-- pacekeeper-graph v1
 *     {"version":1,...}
 *     -->
 *
 * No dependencies (no zod), so this module is easy to test in isolation.
 */

export const NODE_TYPES = ['goal', 'constraint', 'workstream', 'task', 'setting', 'decision',
    'rejected', 'question', 'finding', 'reference', 'next', 'note'] as const;
export type NodeType = typeof NODE_TYPES[number];

export const STATUSES = ['open', 'in_progress', 'blocked', 'done', 'deferred', 'cancelled',
    'current', 'superseded', 'answered', 'fixed'] as const;
export type Status = typeof STATUSES[number];

export const EDGE_TYPES = ['depends_on', 'blocked_by', 'supersedes', 'part_of', 'touches', 'relates'] as const;
export type EdgeType = typeof EDGE_TYPES[number];

/** Types a `remove` op may delete. Everything else is closed by status, so
 *  its history stays readable. */
const REMOVABLE: ReadonlySet<NodeType> = new Set<NodeType>(['note', 'reference', 'next']);

export interface Change { cycle: number; field: string; from: string }
export interface GNode {
    id: string;
    type: NodeType;
    text: string;
    status?: Status;
    value?: string;
    owner?: string;
    why?: string;
    where?: string;
    answer?: string;
    /** Set when the session did not confirm this item: what is unconfirmed
     *  and how to check it. Cleared by setting it to "". */
    unverified?: string;
    born: number;
    updated: number;
    history: Change[];
}
export interface GEdge { from: string; to: string; type: EdgeType }
export interface Graph { version: 1; cycle: number; nodes: GNode[]; edges: GEdge[] }

export type Fields = Partial<Pick<GNode, 'text' | 'status' | 'value' | 'owner' | 'why' | 'where' | 'answer' | 'unverified'>>;
export type Op =
    | { op: 'add'; node: Fields & { id: string; type: NodeType | 'subtask' } }
    | { op: 'set'; id: string; set: Fields }
    | { op: 'link'; from: string; to: string; type: EdgeType }
    | { op: 'unlink'; from: string; to: string; type: EdgeType }
    | { op: 'supersede'; old: string; node: Fields & { id: string } }
    | { op: 'next'; text: string; task?: string; subtask?: string }
    | { op: 'remove'; id: string };

const FIELD_KEYS = ['text', 'status', 'value', 'owner', 'why', 'where', 'answer', 'unverified'] as const;
/** Fields whose old value is kept when it changes. */
const TRACKED = ['status', 'value', 'owner', 'answer'] as const;

export function emptyGraph(): Graph {
    return { version: 1, cycle: 0, nodes: [], edges: [] };
}

const isStatus = (s: unknown): s is Status => typeof s === 'string' && (STATUSES as readonly string[]).includes(s);
const isEdgeType = (s: unknown): s is EdgeType => typeof s === 'string' && (EDGE_TYPES as readonly string[]).includes(s);
function normType(t: unknown): NodeType | null {
    if (t === 'subtask') return 'task';
    return typeof t === 'string' && (NODE_TYPES as readonly string[]).includes(t) ? t as NodeType : null;
}
const isId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(s);

/** Copy only known string fields: ops are model-written JSON. */
function pickFields(raw: unknown): { fields: Fields; bad: string | null } {
    const fields: Fields = {};
    if (raw === undefined || raw === null) return { fields, bad: null };
    if (typeof raw !== 'object' || Array.isArray(raw)) return { fields, bad: 'fields must be an object' };
    const r = raw as Record<string, unknown>;
    for (const k of FIELD_KEYS) {
        const v = r[k];
        if (v === undefined || v === null) continue;
        if (typeof v !== 'string') return { fields, bad: `${k} must be a string` };
        if (k === 'status' && !isStatus(v)) return { fields, bad: `bad status '${v}' (use one of ${STATUSES.join(', ')})` };
        (fields as Record<string, string>)[k] = v;
    }
    return { fields, bad: null };
}

export interface ApplyResult { graph: Graph; errors: string[]; warnings: string[] }

/**
 * Apply a list of edit ops to a copy of `prev`. The cycle number is stamped on
 * every change. Errors mean the save must be refused (the caller saves
 * nothing); warnings are printed but do not block.
 *
 * `goalChanged`: the user redirected the work this session, so a `set` on the
 * goal's text is allowed (and its old text kept in history). Otherwise the
 * goal is locked, the same rule markdown saves follow.
 */
export function applyOps(prev: Graph, ops: unknown, cycle: number, opts: { goalChanged?: boolean } = {}): ApplyResult {
    const g: Graph = structuredClone(prev);
    g.cycle = cycle;
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!Array.isArray(ops)) {
        return { graph: g, errors: ['ops must be a JSON array of edit objects'], warnings };
    }
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));

    const setFields = (n: GNode, f: Fields): void => {
        for (const k of TRACKED) {
            const nv = f[k];
            const ov = n[k];
            if (nv !== undefined && ov !== undefined && nv !== ov) n.history.push({ cycle, field: k, from: String(ov) });
        }
        if (n.type === 'goal' && f.text !== undefined && f.text !== n.text) n.history.push({ cycle, field: 'text', from: n.text });
        for (const k of FIELD_KEYS) {
            const v = f[k];
            if (v === undefined) continue;
            // An empty string clears an optional field (e.g. unverified once
            // checked); text and status always keep a value.
            if (v === '' && k !== 'text' && k !== 'status') delete (n as unknown as Record<string, string>)[k];
            else (n as unknown as Record<string, string>)[k] = v;
        }
        n.updated = cycle;
        // Blocked work names its blocker; once it is no longer blocked the
        // edge is stale, so it goes.
        if (f.status !== undefined && f.status !== 'blocked') {
            g.edges = g.edges.filter(e => !(e.from === n.id && e.type === 'blocked_by'));
        }
    };

    for (const [i, raw] of ops.entries()) {
        const where = `op ${i + 1}`;
        if (!raw || typeof raw !== 'object') { errors.push(`${where}: not an object`); continue; }
        const o = raw as Record<string, unknown>;
        switch (o.op) {
            case 'add': {
                const node = o.node as Record<string, unknown> | undefined;
                const type = normType(node?.type);
                if (!node || !isId(node.id) || !type || typeof node.text !== 'string' || node.text.trim() === '') {
                    errors.push(`${where}: add needs node.id (letters, digits, - _ . :), node.type (${NODE_TYPES.join(', ')}) and node.text`);
                    break;
                }
                const { fields, bad } = pickFields(node);
                if (bad) { errors.push(`${where}: ${bad}`); break; }
                const ex = byId.get(node.id);
                if (ex) {
                    if (ex.type === 'goal' || type === 'goal') { errors.push(`${where}: the goal is locked; set it with --goal-changed only if the user changed it`); break; }
                    if (ex.type !== type) { errors.push(`${where}: id ${node.id} already exists as a ${ex.type}`); break; }
                    setFields(ex, fields);
                    warnings.push(`${where}: ${node.id} already existed, so this was applied as a set`);
                    break;
                }
                if (type === 'goal' && g.nodes.some(x => x.type === 'goal')) { errors.push(`${where}: the graph already has a goal`); break; }
                if (type === 'next') { errors.push(`${where}: use the "next" op to set the next step`); break; }
                const created: GNode = { id: node.id, type, text: fields.text ?? '', born: cycle, updated: cycle, history: [] };
                for (const k of FIELD_KEYS) if (k !== 'text' && fields[k] !== undefined && fields[k] !== '') (created as unknown as Record<string, string>)[k] = fields[k]!;
                g.nodes.push(created);
                byId.set(created.id, created);
                break;
            }
            case 'set': {
                const id = o.id;
                const ex = typeof id === 'string' ? byId.get(id) : undefined;
                if (!ex) { errors.push(`${where}: set on unknown id ${String(id)}`); break; }
                const { fields, bad } = pickFields(o.set);
                if (bad) { errors.push(`${where}: ${bad}`); break; }
                if (fields.text !== undefined && fields.text.trim() === '') { errors.push(`${where}: text cannot be empty`); break; }
                if (ex.type === 'goal') {
                    const onlyText = Object.keys(fields).every(k => k === 'text');
                    if (!opts.goalChanged || !onlyText) { errors.push(`${where}: the goal is locked; if the user changed it, save with --goal-changed and set only its text`); break; }
                }
                setFields(ex, fields);
                break;
            }
            case 'link':
            case 'unlink': {
                if (!isEdgeType(o.type)) { errors.push(`${where}: bad edge type ${String(o.type)} (use one of ${EDGE_TYPES.join(', ')})`); break; }
                const from = o.from as string;
                const to = o.to as string;
                if (!byId.has(from) || !byId.has(to)) { errors.push(`${where}: ${o.op} with unknown id ${byId.has(from) ? String(to) : String(from)}`); break; }
                if (from === to) { errors.push(`${where}: a node cannot ${o.op} to itself`); break; }
                const has = g.edges.some(e => e.from === from && e.to === to && e.type === o.type);
                if (o.op === 'link' && !has) g.edges.push({ from, to, type: o.type });
                if (o.op === 'unlink') {
                    if (!has) warnings.push(`${where}: no ${o.type} edge from ${from} to ${to} to remove`);
                    g.edges = g.edges.filter(e => !(e.from === from && e.to === to && e.type === o.type));
                }
                break;
            }
            case 'supersede': {
                const old = typeof o.old === 'string' ? byId.get(o.old) : undefined;
                if (!old) { errors.push(`${where}: supersede of unknown id ${String(o.old)}`); break; }
                if (old.type === 'goal') { errors.push(`${where}: the goal cannot be superseded; use --goal-changed`); break; }
                const node = o.node as Record<string, unknown> | undefined;
                if (!node || !isId(node.id) || typeof node.text !== 'string' || node.text.trim() === '') { errors.push(`${where}: supersede needs node.id and node.text`); break; }
                if (byId.has(node.id)) { errors.push(`${where}: ${node.id} already exists`); break; }
                const { fields, bad } = pickFields(node);
                if (bad) { errors.push(`${where}: ${bad}`); break; }
                setFields(old, { status: 'superseded' });
                const created: GNode = { id: node.id, type: old.type, text: fields.text ?? '', status: 'current', born: cycle, updated: cycle, history: [] };
                for (const k of FIELD_KEYS) if (k !== 'text' && k !== 'status' && fields[k] !== undefined && fields[k] !== '') (created as unknown as Record<string, string>)[k] = fields[k]!;
                if (fields.status !== undefined) created.status = fields.status;
                g.nodes.push(created);
                byId.set(created.id, created);
                g.edges.push({ from: created.id, to: old.id, type: 'supersedes' });
                break;
            }
            case 'next': {
                if (typeof o.text !== 'string' || o.text.trim() === '') { errors.push(`${where}: next needs text`); break; }
                const taskId = typeof o.task === 'string' ? o.task : typeof o.subtask === 'string' ? o.subtask : undefined;
                if (taskId !== undefined && !byId.has(taskId)) { errors.push(`${where}: next names unknown id ${taskId}`); break; }
                const prevNext = byId.get('NEXT');
                if (prevNext) {
                    prevNext.history.push({ cycle, field: 'text', from: prevNext.text });
                    prevNext.text = o.text;
                    prevNext.updated = cycle;
                    g.edges = g.edges.filter(e => e.from !== 'NEXT');
                } else {
                    const created: GNode = { id: 'NEXT', type: 'next', text: o.text, born: cycle, updated: cycle, history: [] };
                    g.nodes.push(created);
                    byId.set('NEXT', created);
                }
                if (taskId !== undefined) g.edges.push({ from: 'NEXT', to: taskId, type: 'relates' });
                break;
            }
            case 'remove': {
                const ex = typeof o.id === 'string' ? byId.get(o.id) : undefined;
                if (!ex) { errors.push(`${where}: remove of unknown id ${String(o.id)}`); break; }
                if (!REMOVABLE.has(ex.type)) { errors.push(`${where}: only notes, references and the next step can be removed; close a ${ex.type} with a status instead`); break; }
                g.nodes = g.nodes.filter(n => n.id !== ex.id);
                byId.delete(ex.id);
                g.edges = g.edges.filter(e => e.from !== ex.id && e.to !== ex.id);
                break;
            }
            default:
                errors.push(`${where}: unknown op ${String(o.op)} (use add, set, link, unlink, supersede, next, remove)`);
        }
    }

    if (!g.nodes.some(n => n.type === 'goal')) errors.push('the graph has no goal: the first save in a lane must add one node of type "goal"');
    for (const n of g.nodes) {
        if (n.type === 'task' && n.status === 'blocked' && !g.edges.some(e => e.from === n.id && e.type === 'blocked_by')) {
            warnings.push(`${n.id} is blocked but names no blocker: link it with blocked_by to what blocks it`);
        }
    }
    g.edges = g.edges.filter(e => byId.has(e.from) && byId.has(e.to));
    return { graph: g, errors, warnings };
}

/** A graph whose only node is the goal, for a lane whose anchor is markdown. */
export function seedGraphFromGoal(goalText: string): Graph {
    return { version: 1, cycle: 0, nodes: [{ id: 'GOAL', type: 'goal', text: goalText.trim(), born: 0, updated: 0, history: [] }], edges: [] };
}

// ─── Rendering ───────────────────────────────────────────────────────────────

interface Section { title: string; lines: string[]; compact?: string[] }

const wasOf = (n: GNode, field: string): string => {
    const old = n.history.filter(h => h.field === field).map(h => h.from);
    return old.length ? ` (was ${[...old].reverse().join(', before that ')})` : '';
};

/**
 * All sections in their print order. The first four are always printed in
 * full; the rest are added in this order while they fit the budget.
 */
function buildSections(g: Graph): { always: Section[]; optional: Section[] } {
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    const of = (t: NodeType) => g.nodes.filter(n => n.type === t);
    const out = (e: EdgeType, id: string) => g.edges.filter(x => x.from === id && x.type === e).map(x => x.to);
    const why = (n: GNode) => (n.why ? `; why: ${n.why}` : '');
    const at = (n: GNode) => (n.where ? ` (${n.where})` : '');
    const label = (n: GNode) => `${n.id} ${n.text}${n.unverified ? ` [UNVERIFIED: ${n.unverified}]` : ''}`;

    // The Goal section holds the goal text and nothing else: the Goal lock
    // compares it verbatim with the next save's goal.
    const goal: Section = { title: 'Goal', lines: of('goal').map(n => n.text) };
    const next: Section = {
        title: 'Next',
        lines: of('next').map(n => {
            const rel = out('relates', n.id);
            return n.text + (rel.length ? ` [${rel.join(', ')}]` : '');
        })
    };

    const tasks = of('task');
    const liveOrder: Status[] = ['in_progress', 'blocked', 'open'];
    const liveLine = (n: GNode): string => {
        const deps = out('depends_on', n.id).map(d => (byId.get(d)?.status === 'done' ? `${d} (done)` : d));
        const blk = out('blocked_by', n.id).map(b => `${b}${byId.get(b) ? ` (${byId.get(b)!.text})` : ''}`);
        const ws = out('part_of', n.id)[0];
        const touches = out('touches', n.id);
        const reopened = n.history.some(h => h.field === 'status' && h.from === 'done');
        return `- ${(n.status ?? 'open').toUpperCase()} ${label(n)}${at(n)}${ws ? ` [${ws}]` : ''}`
            + `${blk.length ? `; BLOCKED BY ${blk.join(', ')}` : ''}${deps.length ? `; after ${deps.join(', ')}` : ''}`
            + `${touches.length ? `; touches ${touches.join(', ')}` : ''}${reopened ? '; REOPENED after being done' : ''}${why(n)}`;
    };
    const live: Section = {
        title: 'Live work',
        lines: tasks.filter(n => liveOrder.includes(n.status ?? 'open'))
            .sort((a, b) => liveOrder.indexOf(a.status ?? 'open') - liveOrder.indexOf(b.status ?? 'open'))
            .map(liveLine)
    };
    const qs = of('question');
    const openQs: Section = { title: 'Open questions', lines: qs.filter(n => n.status !== 'answered').map(n => `- ${label(n)}`) };

    const decisions = of('decision').filter(n => n.status !== 'superseded').map(n => {
        const chain: string[] = [];
        let cur = n;
        const seen = new Set<string>([n.id]);
        for (;;) {
            const p = out('supersedes', cur.id)[0];
            const pn = p ? byId.get(p) : undefined;
            if (!pn || seen.has(pn.id)) break;
            seen.add(pn.id);
            cur = pn;
            chain.push(`${cur.id}: ${cur.value ?? cur.text}`);
        }
        return `- ${label(n)}${n.value ? ` = ${n.value}` : ''}${why(n)}${chain.length ? `; REPLACES ${chain.join(', which replaced ')}` : ''}`;
    });
    const findings = of('finding');
    const done = tasks.filter(n => n.status === 'done');

    const optional: Section[] = [
        { title: 'Constraints', lines: of('constraint').filter(n => n.status !== 'superseded').map(n => `- ${label(n)}${n.value ? ` = ${n.value}${wasOf(n, 'value')}` : ''}${why(n)}`) },
        { title: 'Settings', lines: of('setting').filter(n => n.status !== 'superseded').map(n => `- ${label(n)} = ${n.value ?? '?'}${wasOf(n, 'value')}${why(n)}`) },
        { title: 'Current decisions', lines: decisions },
        { title: 'Rejected approaches (do not retry)', lines: of('rejected').map(n => `- ${label(n)}${why(n)}`) },
        { title: 'Open findings', lines: findings.filter(n => n.status !== 'fixed').map(n => `- ${label(n)}${at(n)}`) },
        { title: 'Workstreams', lines: of('workstream').map(n => `- ${label(n)}${n.owner ? `: owner ${n.owner}${wasOf(n, 'owner')}` : ''}${n.status ? ` (${n.status})` : ''}`) },
        { title: 'References', lines: of('reference').map(n => `- ${label(n)}${at(n)}`) },
        { title: 'Answered questions', lines: qs.filter(n => n.status === 'answered').map(n => `- ${label(n)} -> ${n.answer ?? '?'}${wasOf(n, 'answer')}`) },
        { title: 'Fixed findings', lines: findings.filter(n => n.status === 'fixed').map(n => `- ${label(n)}${at(n)}${n.value ? `, fixed in ${n.value}` : ''}`) },
        {
            title: 'Parked or dropped',
            lines: tasks.filter(n => n.status === 'deferred' || n.status === 'cancelled')
                .map(n => `- ${n.status!.toUpperCase()} ${label(n)}${why(n)}`)
        },
        {
            title: 'Done',
            lines: done.map(n => `- ${label(n)}${out('part_of', n.id)[0] ? ` [${out('part_of', n.id)[0]}]` : ''}`),
            compact: done.length ? [`Done (ids only): ${done.map(n => n.id).join(', ')}`] : []
        },
        { title: 'Notes', lines: of('note').map(n => `- ${label(n)}`) },
        {
            title: 'Earlier goals (changed by the user)',
            lines: of('goal').flatMap(n => n.history.filter(h => h.field === 'text').map(h => `- until save ${h.cycle}: ${h.from}`))
        },
        // Superseded constraints and settings: kept for history, shown last.
        { title: 'Replaced rules and values', lines: g.nodes.filter(n => (n.type === 'constraint' || n.type === 'setting') && n.status === 'superseded').map(n => `- ${label(n)}${n.value ? ` = ${n.value}` : ''}`) }
    ];
    return { always: [goal, next, live, openQs], optional };
}

function sectionText(s: Section, lines = s.lines): string {
    return [`## ${s.title}`, ...lines, ''].join('\n');
}

export interface RenderResult { text: string; shortened: boolean; notShown: string[] }

/**
 * The markdown view. With a budget (characters), the Goal, Next, Live work and
 * Open questions are always printed in full; then other sections in priority
 * order while they fit; Done falls back to ids only; anything left out is
 * named, with the command that prints it.
 */
export function renderView(g: Graph, budget = Infinity): RenderResult {
    const { always, optional } = buildSections(g);
    const parts: string[] = [];
    for (const s of always) if (s.lines.length || s.title === 'Goal' || s.title === 'Next') {
        parts.push(sectionText(s, s.lines.length ? s.lines : ['(none recorded)']));
    }
    let used = parts.reduce((a, p) => a + p.length + 1, 0);
    const notShown: string[] = [];
    const footerRoom = 260;
    for (const s of optional) {
        if (!s.lines.length) continue;
        const full = sectionText(s);
        if (used + full.length + 1 + footerRoom <= budget) {
            parts.push(full);
            used += full.length + 1;
            continue;
        }
        if (s.compact && s.compact.length) {
            const short = s.compact.join('\n') + '\n';
            if (used + short.length + 1 + footerRoom <= budget) {
                parts.push(short);
                used += short.length + 1;
                notShown.push(`${s.title} details`);
                continue;
            }
        }
        notShown.push(`${s.title} (${s.lines.length})`);
    }
    if (notShown.length) {
        parts.push(`Not shown to keep this view short: ${notShown.join(', ')}. Run \`pacekeeper-checkpoint show --all\` to page through everything, or \`pacekeeper-checkpoint show <id>\` for one item.\n`);
    }
    return { text: parts.join('\n').trimEnd() + '\n', shortened: notShown.length > 0, notShown };
}

/** The full view split into pages of about `pageSize` characters, at section
 *  (or, for a huge section, line) boundaries. */
export function pageView(g: Graph, pageSize: number): string[] {
    const { always, optional } = buildSections(g);
    const blocks: string[] = [];
    for (const s of [...always, ...optional]) {
        if (!s.lines.length) continue;
        const full = sectionText(s);
        if (full.length <= pageSize) { blocks.push(full); continue; }
        let chunk: string[] = [`## ${s.title}`];
        let size = chunk[0]!.length + 1;
        for (const line of s.lines) {
            if (size + line.length + 1 > pageSize && chunk.length > 1) {
                blocks.push(chunk.join('\n') + '\n');
                chunk = [`## ${s.title} (continued)`];
                size = chunk[0]!.length + 1;
            }
            chunk.push(line);
            size += line.length + 1;
        }
        blocks.push(chunk.join('\n') + '\n');
    }
    return packPages(blocks, pageSize);
}

function packPages(blocks: string[], pageSize: number): string[] {
    const pages: string[] = [];
    let cur = '';
    for (const b of blocks) {
        if (cur && cur.length + b.length + 1 > pageSize) { pages.push(cur); cur = ''; }
        cur += (cur ? '\n' : '') + b;
    }
    if (cur) pages.push(cur);
    return pages.length ? pages : [''];
}

/** One node with its fields, edges and history, for on-demand lookups. */
export function showNode(g: Graph, id: string): string | null {
    const n = g.nodes.find(x => x.id === id);
    if (!n) return null;
    const lines = [`${n.id} (${n.type}${n.status ? `, ${n.status}` : ''})`, `  text: ${n.text}`];
    for (const k of ['value', 'owner', 'why', 'where', 'answer', 'unverified'] as const) if (n[k] !== undefined) lines.push(`  ${k}: ${n[k]}`);
    lines.push(`  added in save ${n.born}, last changed in save ${n.updated}`);
    for (const h of n.history) lines.push(`  history: save ${h.cycle} changed ${h.field}, it was: ${h.from}`);
    for (const e of g.edges) {
        if (e.from === id) lines.push(`  ${e.type} -> ${e.to}${labelOf(g, e.to)}`);
        else if (e.to === id) lines.push(`  <- ${e.type} from ${e.from}${labelOf(g, e.from)}`);
    }
    return lines.join('\n') + '\n';
}

function labelOf(g: Graph, id: string): string {
    const n = g.nodes.find(x => x.id === id);
    return n ? ` (${n.text.length > 80 ? n.text.slice(0, 77) + '...' : n.text})` : '';
}

/** Node ids close to `id`, for a "did you mean" hint. */
export function similarIds(g: Graph, id: string): string[] {
    const want = id.toLowerCase();
    return g.nodes.map(n => n.id).filter(x => x.toLowerCase().includes(want) || want.includes(x.toLowerCase())).slice(0, 8);
}

// ─── Storage inside the checkpoint body ─────────────────────────────────────

const GRAPH_OPEN = '<!-- pacekeeper-graph v1\n';
const GRAPH_CLOSE = '\n-->';

/** The body to store: the rendered view, then the graph as JSON in a comment.
 *  `--` cannot appear inside an HTML comment, so it is escaped as `-\u002d`,
 *  which JSON.parse turns back into `--`. */
export function embedGraph(view: string, g: Graph): string {
    const json = JSON.stringify(g).replace(/--/g, '-\\u002d');
    return `${view.trimEnd()}\n\n${GRAPH_OPEN}${json}${GRAPH_CLOSE}\n`;
}

export interface SplitBody { view: string; graph: Graph | null; graphError?: string }

/** Separate a stored body into its markdown view and its graph, if any. */
export function splitBody(body: string): SplitBody {
    const at = body.lastIndexOf(GRAPH_OPEN);
    if (at < 0) return { view: body, graph: null };
    const end = body.indexOf(GRAPH_CLOSE, at + GRAPH_OPEN.length);
    if (end < 0) return { view: body.slice(0, at).trimEnd() + '\n', graph: null, graphError: 'graph block is not closed' };
    const view = body.slice(0, at).trimEnd() + '\n';
    const raw = body.slice(at + GRAPH_OPEN.length, end);
    try {
        const parsed = JSON.parse(raw) as unknown;
        const err = graphShapeError(parsed);
        if (err) return { view, graph: null, graphError: err };
        return { view, graph: parsed as Graph };
    } catch (e) {
        return { view, graph: null, graphError: `graph JSON does not parse: ${(e as Error).message}` };
    }
}

function graphShapeError(v: unknown): string | null {
    if (!v || typeof v !== 'object') return 'graph is not an object';
    const g = v as Record<string, unknown>;
    if (g.version !== 1) return `unknown graph version ${String(g.version)}`;
    if (typeof g.cycle !== 'number') return 'graph has no cycle number';
    if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) return 'graph has no nodes or edges list';
    for (const n of g.nodes as unknown[]) {
        const node = n as Record<string, unknown> | null;
        if (!node || typeof node.id !== 'string' || typeof node.text !== 'string' || !normType(node.type) || !Array.isArray(node.history)) {
            return 'graph has a malformed node';
        }
    }
    return null;
}

/**
 * A checkpoint body as it should be read on resume: a graph checkpoint renders
 * its view (live work first) within `budget` characters; a markdown one is
 * printed unchanged when it fits and shortened (Goal, Next, In flight and
 * Open questions kept whole) when it does not. The graph JSON is never shown.
 */
export function checkpointView(body: string, budget: number): RenderResult & { graphError?: string; isGraph: boolean } {
    const split = splitBody(body);
    if (split.graph) return { ...renderView(split.graph, budget), isGraph: true };
    const r = budgetMarkdown(split.graphError ? split.view : body, budget);
    return { ...r, isGraph: false, ...(split.graphError ? { graphError: split.graphError } : {}) };
}

// ─── Budget for plain markdown checkpoints ──────────────────────────────────

const ALWAYS_HEADINGS = [/^goal\b/i, /^next\b/i, /^in flight\b/i, /^in progress\b/i, /^live work\b/i, /^open questions?\b/i];
const SOON_HEADINGS = [/^constraints?\b/i, /^decisions?\b/i, /^references?\b/i];
const TAIL_HEADINGS = [/^status\b/i, /^done\b/i, /^progress\b/i, /^log\b/i];

/**
 * Fit a markdown checkpoint into `budget` characters. A body that already
 * fits is returned unchanged, byte for byte. A longer one keeps Goal, Next,
 * In flight and Open questions whole, then Constraints, Decisions and
 * References, then the other sections in their own order while they fit; a Status, Done or log section
 * that does not fit keeps its newest (last) lines.
 */
export function budgetMarkdown(body: string, budget: number): RenderResult {
    if (body.length <= budget) return { text: body, shortened: false, notShown: [] };
    const sections = splitMarkdownSections(body);
    const footerRoom = 240;
    const pick = new Map<number, string>();
    let used = 0;
    const tryAdd = (i: number, text: string): boolean => {
        if (used + text.length + 1 + footerRoom > budget) return false;
        pick.set(i, text);
        used += text.length + 1;
        return true;
    };
    const head = (s: { heading: string }) => s.heading.replace(/^#+\s*/, '').trim();
    const matches = (s: { heading: string }, res: RegExp[]) => res.some(r => r.test(head(s)));
    // Always: preamble (text before the first heading) and the core sections.
    sections.forEach((s, i) => {
        if (s.heading === '' || matches(s, ALWAYS_HEADINGS)) { pick.set(i, s.text); used += s.text.length + 1; }
    });
    const notShown: string[] = [];
    const order = [
        ...sections.map((s, i) => ({ s, i })).filter(x => x.s.heading !== '' && matches(x.s, SOON_HEADINGS)),
        ...sections.map((s, i) => ({ s, i })).filter(x => x.s.heading !== '' && !matches(x.s, ALWAYS_HEADINGS) && !matches(x.s, SOON_HEADINGS))
    ];
    for (const { s, i } of order) {
        if (tryAdd(i, s.text)) continue;
        if (matches(s, TAIL_HEADINGS)) {
            const lines = s.text.split('\n');
            const keep: string[] = [];
            let size = lines[0]!.length + 60;
            for (let j = lines.length - 1; j >= 1; j--) {
                const l = lines[j]!;
                if (used + size + l.length + 1 + footerRoom > budget) break;
                keep.unshift(l);
                size += l.length + 1;
            }
            if (keep.some(l => l.trim() !== '')) {
                const dropped = lines.length - 1 - keep.length;
                pick.set(i, [lines[0]!, `(${dropped} earlier line${dropped === 1 ? '' : 's'} not shown)`, ...keep].join('\n'));
                used += size;
                notShown.push(`the start of ${head(s)}`);
                continue;
            }
        }
        notShown.push(head(s));
    }
    const parts = sections.map((_, i) => pick.get(i)).filter((t): t is string => t !== undefined);
    let text = parts.join('\n').trimEnd() + '\n';
    if (notShown.length) {
        text += `\nNot shown to keep this view short: ${notShown.join(', ')}. Run \`pacekeeper-checkpoint show --all\` to page through the whole checkpoint.\n`;
    }
    return { text, shortened: notShown.length > 0, notShown };
}

/** Split markdown at `## ` headings (outside fenced code). Section text keeps
 *  its heading line; the first entry may be a preamble with heading ''. */
export function splitMarkdownSections(body: string): { heading: string; text: string }[] {
    const lines = body.replace(/\n+$/, '').split('\n');
    const out: { heading: string; lines: string[] }[] = [{ heading: '', lines: [] }];
    let fence = false;
    for (const l of lines) {
        if (/^\s*(```|~~~)/.test(l)) fence = !fence;
        if (!fence && /^## /.test(l)) out.push({ heading: l, lines: [l] });
        else out[out.length - 1]!.lines.push(l);
    }
    return out
        .filter(s => s.heading !== '' || s.lines.some(l => l.trim() !== ''))
        .map(s => ({ heading: s.heading, text: s.lines.join('\n').replace(/\n+$/, '') + '\n' }));
}

/** Page a markdown body for `show --all`. */
export function pageMarkdown(body: string, pageSize: number): string[] {
    const blocks: string[] = [];
    for (const s of splitMarkdownSections(body)) {
        if (s.text.length <= pageSize) { blocks.push(s.text); continue; }
        const lines = s.text.split('\n');
        let chunk: string[] = [];
        let size = 0;
        for (const l of lines) {
            if (size + l.length + 1 > pageSize && chunk.length) { blocks.push(chunk.join('\n') + '\n'); chunk = []; size = 0; }
            chunk.push(l);
            size += l.length + 1;
        }
        if (chunk.length) blocks.push(chunk.join('\n') + '\n');
    }
    return packPages(blocks, pageSize);
}
