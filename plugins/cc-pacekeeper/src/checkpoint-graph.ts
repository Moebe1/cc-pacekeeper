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

// ─── Lenient reading of model-written ops ───────────────────────────────────
// Writers often use a near-miss spelling ("in-progress", "completed", "bug",
// "blocks") or a flat shape ({"op":"set","id":"T1","status":"done"}). Each
// refused save costs a retry, so near-misses whose meaning is plain are read
// as the canonical form. Anything ambiguous is still an error.

/** `In-Progress`, `in progress`, `inProgress` → `in_progress`. */
function normKey(s: string): string {
    return s.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[\s-]+/g, '_');
}

const TYPE_ALIASES: Record<string, NodeType> = {
    subtask: 'task', step: 'task', todo: 'task',
    bug: 'finding', error: 'finding', problem: 'finding', result: 'finding',
    file: 'reference', doc: 'reference', url: 'reference', link: 'reference', ref: 'reference',
    rule: 'constraint', requirement: 'constraint', preference: 'constraint',
    config: 'setting', value: 'setting', parameter: 'setting', param: 'setting',
    choice: 'decision', rejected_approach: 'rejected', ruled_out: 'rejected', stream: 'workstream'
};
function normType(t: unknown): NodeType | null {
    if (typeof t !== 'string') return null;
    const k = normKey(t);
    if ((NODE_TYPES as readonly string[]).includes(k)) return k as NodeType;
    return TYPE_ALIASES[k] ?? null;
}

const STATUS_ALIASES: Record<string, Status> = {
    todo: 'open', to_do: 'open', pending: 'open', planned: 'open', not_started: 'open', new: 'open',
    wip: 'in_progress', inprogress: 'in_progress', active: 'in_progress', started: 'in_progress',
    ongoing: 'in_progress', doing: 'in_progress', in_flight: 'in_progress',
    complete: 'done', completed: 'done', finished: 'done', merged: 'done',
    canceled: 'cancelled', dropped: 'cancelled', abandoned: 'cancelled',
    parked: 'deferred', postponed: 'deferred', on_hold: 'deferred',
    replaced: 'superseded', answer: 'answered'
};
/** A status in any common spelling. `resolved` depends on the item: a
 *  question is answered, a finding fixed, anything else done. */
function normStatus(s: string, type: NodeType | undefined): Status | null {
    const k = normKey(s);
    if (isStatus(k)) return k;
    if (k === 'resolved') return type === 'question' ? 'answered' : type === 'finding' ? 'fixed' : 'done';
    return STATUS_ALIASES[k] ?? null;
}

type EdgeName = EdgeType | 'blocks';
const EDGE_ALIASES: Record<string, EdgeName> = {
    depends: 'depends_on', depends_upon: 'depends_on', requires: 'depends_on', needs: 'depends_on', after: 'depends_on',
    blocked: 'blocked_by', waits_on: 'blocked_by', waiting_on: 'blocked_by',
    blocks: 'blocks', blocking: 'blocks',
    partof: 'part_of', belongs_to: 'part_of',
    touch: 'touches', affects: 'touches',
    relates_to: 'relates', related: 'relates', related_to: 'relates',
    replaces: 'supersedes'
};
/** An edge name in any common spelling. `blocks` is the reverse of
 *  `blocked_by` and is stored as that. */
function normEdge(t: unknown): EdgeName | null {
    if (typeof t !== 'string') return null;
    const k = normKey(t);
    if (isEdgeType(k)) return k;
    return EDGE_ALIASES[k] ?? null;
}

/** Ids: letters, digits and `- _ . : / #`, up to 80. Surrounding space is
 *  trimmed and inner spaces become `-`, the same way in every op, so a later
 *  edit with the same spelling finds the item. */
function normId(s: unknown): string | null {
    if (typeof s !== 'string' && typeof s !== 'number') return null;
    const id = String(s).trim().replace(/\s+/g, '-');
    return /^[A-Za-z0-9][A-Za-z0-9_.:/#-]{0,79}$/.test(id) ? id : null;
}

const OP_ALIASES: Record<string, string> = {
    create: 'add', new: 'add', insert: 'add',
    update: 'set', edit: 'set', change: 'set', modify: 'set',
    connect: 'link', disconnect: 'unlink',
    replace: 'supersede', delete: 'remove', set_next: 'next'
};
const OPS = ['add', 'set', 'link', 'unlink', 'supersede', 'next', 'remove'] as const;

/** Field names that mean the same as a real field. `title`/`name`/`description`
 *  count as `text` only when there is no `text`. */
const FIELD_ALIASES: Record<string, typeof FIELD_KEYS[number]> = {
    reason: 'why', rationale: 'why', because: 'why',
    location: 'where', file: 'where', path: 'where', state: 'status'
};
const TEXT_ALIASES = ['title', 'name', 'description'];
/** Keys that belong to the op itself, not the item. */
const CONTROL_KEYS = new Set(['op', 'id', 'type', 'node', 'set', 'fields', 'old', 'replaces', 'from', 'to', 'task', 'subtask', 'edge', 'rel']);

const EXAMPLES = {
    add: '{"op":"add","node":{"id":"T4","type":"task","text":"Add retry on 503","status":"open"}}',
    set: '{"op":"set","id":"T4","set":{"status":"done"}}',
    link: '{"op":"link","from":"T4","to":"T2","type":"depends_on"}',
    supersede: '{"op":"supersede","old":"D1","node":{"id":"D2","text":"Upload format","value":"Parquet"}}',
    next: '{"op":"next","text":"Finish T4","task":"T4"}'
};

interface PendingLink { from: string; to: string; type: EdgeType }
interface ReadFields { fields: Fields; links: PendingLink[]; bad: string | null; ignored: string[] }

/**
 * Read an item's fields from a model-written object. Values may be strings,
 * numbers or booleans (stored as text). Link keys inside the item
 * (`"depends_on": ["T2"]`, `"blocks": "T7"`) become links from it.
 */
function readFields(raw: unknown, id: string | null, type: NodeType | undefined, skip: ReadonlySet<string> = CONTROL_KEYS): ReadFields {
    const out: ReadFields = { fields: {}, links: [], bad: null, ignored: [] };
    if (raw === undefined || raw === null) return out;
    if (typeof raw !== 'object' || Array.isArray(raw)) return { ...out, bad: 'the item\'s fields must be an object' };
    const r = raw as Record<string, unknown>;
    const f = out.fields as Record<string, string>;
    const textAlias = TEXT_ALIASES.find(k => r.text === undefined && r[k] !== undefined);
    for (const [key, v] of Object.entries(r)) {
        if (skip.has(key) || v === undefined || v === null) continue;
        const k0 = normKey(key);
        const edge = normEdge(key);
        if (edge && !(FIELD_KEYS as readonly string[]).includes(k0)) {
            const targets = Array.isArray(v) ? v : [v];
            for (const t of targets) {
                const to = normId(t);
                if (!to) return { ...out, bad: `${key} must be an id or a list of ids` };
                if (!id) return { ...out, bad: `${key} needs the item's id` };
                out.links.push(edge === 'blocks' ? { from: to, to: id, type: 'blocked_by' } : { from: id, to, type: edge });
            }
            continue;
        }
        const k = (FIELD_KEYS as readonly string[]).includes(k0) ? k0 as typeof FIELD_KEYS[number]
            : FIELD_ALIASES[k0] ?? (key === textAlias ? 'text' : undefined);
        if (!k) { out.ignored.push(key); continue; }
        if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') return { ...out, bad: `${key} must be text` };
        let s = String(v);
        if (k === 'status') {
            const st = normStatus(s, type);
            if (!st) return { ...out, bad: `unknown status '${s}' (use one of ${STATUSES.join(', ')})` };
            s = st;
        }
        if (f[k] === undefined) f[k] = s;
    }
    return out;
}

export interface ApplyResult { graph: Graph; errors: string[]; warnings: string[]; notes: string[] }

/** Types whose `why` and `unverified` describe their current status. */
const STATUS_BOUND: ReadonlySet<NodeType> = new Set<NodeType>(['task', 'question', 'finding', 'workstream']);

/**
 * Apply a list of edit ops to a copy of `prev`. The cycle number is stamped on
 * every change. Errors mean the save must be refused (the caller saves
 * nothing); warnings and notes are printed but do not block.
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
    const notes: string[] = [];
    if (ops && typeof ops === 'object' && !Array.isArray(ops)) ops = [ops];
    if (!Array.isArray(ops)) {
        return { graph: g, errors: [`ops must be a JSON array of edits, e.g. [${EXAMPLES.add}]`], warnings, notes };
    }
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    const cleared: string[] = [];

    // Ids this batch creates, so a link may name an item added by a later op.
    const comingIds = new Set<string>();
    for (const raw of ops) {
        if (!raw || typeof raw !== 'object') continue;
        const o = raw as Record<string, unknown>;
        const node = o.node && typeof o.node === 'object' ? o.node as Record<string, unknown> : o;
        const id = normId(node.id ?? o.id);
        if (id) comingIds.add(id);
    }
    const deferred: { where: string; link: PendingLink; op: 'link' | 'unlink' }[] = [];

    const unknownIdHint = (id: string): string => {
        const near = similarIds(g, id);
        return near.length ? ` (did you mean ${near.join(', ')}?)` : '';
    };

    const doLink = (where: string, l: PendingLink, op: 'link' | 'unlink', final: boolean): void => {
        if (!byId.has(l.from) || !byId.has(l.to)) {
            const missing = byId.has(l.from) ? l.to : l.from;
            if (!final && comingIds.has(missing)) { deferred.push({ where, link: l, op }); return; }
            errors.push(`${where}: ${op} names unknown id ${missing}${unknownIdHint(missing)}; add the item first, e.g. ${EXAMPLES.add}`);
            return;
        }
        if (l.from === l.to) { errors.push(`${where}: an item cannot ${op} to itself`); return; }
        const has = g.edges.some(e => e.from === l.from && e.to === l.to && e.type === l.type);
        if (op === 'link' && !has) g.edges.push(l);
        if (op === 'unlink') {
            if (!has) warnings.push(`${where}: no ${l.type} link from ${l.from} to ${l.to} to remove`);
            g.edges = g.edges.filter(e => !(e.from === l.from && e.to === l.to && e.type === l.type));
        }
    };

    const setFields = (n: GNode, f: Fields, o: { keepReasons?: boolean } = {}): void => {
        const before = n.status ?? (STATUS_BOUND.has(n.type) ? 'open' : undefined);
        const statusChanged = f.status !== undefined && f.status !== before;
        for (const k of TRACKED) {
            const nv = f[k];
            const ov = n[k];
            if (nv !== undefined && ov !== undefined && nv !== ov) n.history.push({ cycle, field: k, from: String(ov) });
        }
        if (n.type === 'goal' && f.text !== undefined && f.text !== n.text) n.history.push({ cycle, field: 'text', from: n.text });
        // A status change makes the old reason and the old "unverified" note
        // describe a state the item has left (an answered question still
        // saying "not sure yet"). Unless this edit restates them, they move to
        // history, where `show <id>` still prints them.
        if (statusChanged && !o.keepReasons && STATUS_BOUND.has(n.type)) {
            for (const k of ['why', 'unverified'] as const) {
                if (f[k] === undefined && n[k] !== undefined) {
                    n.history.push({ cycle, field: k, from: n[k]! });
                    delete n[k];
                    cleared.push(`${n.id} ${k}`);
                }
            }
        }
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
        // link is no longer live, so it goes, and what blocked it is kept in
        // history ("was blocked by").
        if (f.status !== undefined && f.status !== 'blocked') {
            for (const e of g.edges.filter(x => x.from === n.id && x.type === 'blocked_by')) {
                n.history.push({ cycle, field: 'blocked_by', from: e.to });
            }
            g.edges = g.edges.filter(e => !(e.from === n.id && e.type === 'blocked_by'));
        }
        if (n.type === 'question' && f.status === 'answered' && n.answer === undefined) {
            warnings.push(`${n.id} is answered but has no answer: add "answer" with the user's words`);
        }
    };

    const createNode = (id: string, type: NodeType, fields: Fields): GNode => {
        const created: GNode = { id, type, text: fields.text ?? '', born: cycle, updated: cycle, history: [] };
        for (const k of FIELD_KEYS) if (k !== 'text' && fields[k] !== undefined && fields[k] !== '') (created as unknown as Record<string, string>)[k] = fields[k]!;
        g.nodes.push(created);
        byId.set(id, created);
        return created;
    };

    const sameGoal = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

    for (const [i, raw] of ops.entries()) {
        const where = `op ${i + 1}`;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { errors.push(`${where}: each edit must be an object, e.g. ${EXAMPLES.add}`); continue; }
        const o = raw as Record<string, unknown>;
        const opName = typeof o.op === 'string' ? (OP_ALIASES[normKey(o.op)] ?? normKey(o.op)) : '';
        if (!(OPS as readonly string[]).includes(opName)) {
            errors.push(`${where}: unknown op ${String(o.op)} (use add, set, link, unlink, supersede, next, remove)`);
            continue;
        }
        const ignored = (r: ReadFields): void => {
            if (r.ignored.length) warnings.push(`${where}: ignored ${r.ignored.map(k => `"${k}"`).join(', ')} (fields are ${FIELD_KEYS.join(', ')}; links are ${EDGE_TYPES.join(', ')}, blocks)`);
        };
        switch (opName) {
            case 'add':
            case 'set': {
                // Accept the item under "node", "set" or "fields", or flat on the op.
                const holder = (['node', 'set', 'fields'] as const).map(k => o[k]).find(v => v && typeof v === 'object' && !Array.isArray(v)) as Record<string, unknown> | undefined;
                const src = holder ?? o;
                const id = normId(o.id ?? src.id);
                if (!id) {
                    errors.push(`${where}: ${opName} needs an id (letters, digits and - _ . : / #), e.g. ${opName === 'add' ? EXAMPLES.add : EXAMPLES.set}`);
                    break;
                }
                const ex = byId.get(id);
                const typeRaw = src.type ?? o.type;
                const type = typeRaw === undefined ? ex?.type : normType(typeRaw);
                if (typeRaw !== undefined && !type) { errors.push(`${where}: unknown type '${String(typeRaw)}' (use one of ${NODE_TYPES.join(', ')})`); break; }
                const r = readFields(src, id, type ?? undefined, holder ? new Set(['id', 'type']) : CONTROL_KEYS);
                if (r.bad) { errors.push(`${where}: ${id}: ${r.bad}`); break; }
                ignored(r);
                const fields = r.fields;
                if (fields.text !== undefined && fields.text.trim() === '') { errors.push(`${where}: ${id}: text cannot be empty`); break; }
                if (!ex) {
                    // A set on a new id that carries a type and text is an add.
                    if (!type || fields.text === undefined) {
                        errors.push(opName === 'set'
                            ? `${where}: set on unknown id ${id}${unknownIdHint(id)}; to create it, use ${EXAMPLES.add}`
                            : `${where}: add of ${id} needs ${!type ? `a type (${NODE_TYPES.join(', ')})` : 'text'}, e.g. ${EXAMPLES.add}`);
                        break;
                    }
                    if (type === 'goal') {
                        const goal = g.nodes.find(x => x.type === 'goal');
                        if (goal && sameGoal(goal.text, fields.text)) break; // re-sending the same goal is harmless
                        if (goal) { errors.push(`${where}: the graph already has a goal (${goal.id}); it is locked, so leave it out of later saves`); break; }
                    }
                    if (type === 'next') {
                        setNext(fields.text, undefined);
                        break;
                    }
                    createNode(id, type, fields);
                } else {
                    if (type && ex.type !== type) { errors.push(`${where}: id ${id} already exists as a ${ex.type}; use another id or leave out "type"`); break; }
                    if (ex.type === 'goal') {
                        const onlyText = Object.keys(fields).every(k => k === 'text');
                        if (fields.text === undefined || sameGoal(fields.text, ex.text)) {
                            if (!onlyText) { errors.push(`${where}: the goal is locked; only its text can change, with --goal-changed`); break; }
                            break; // nothing changes
                        }
                        if (!opts.goalChanged || !onlyText) { errors.push(`${where}: the goal is locked; if the user changed it, save with --goal-changed and set only its text`); break; }
                    }
                    setFields(ex, fields);
                }
                for (const l of r.links) doLink(where, l, 'link', false);
                break;
            }
            case 'link':
            case 'unlink': {
                const t = normEdge(o.type ?? o.edge ?? o.rel);
                if (!t) { errors.push(`${where}: unknown link type ${String(o.type ?? o.edge ?? o.rel)} (use one of ${EDGE_TYPES.join(', ')}, or blocks), e.g. ${EXAMPLES.link}`); break; }
                const from = normId(o.from);
                const to = normId(o.to);
                if (!from || !to) { errors.push(`${where}: ${opName} needs "from" and "to" ids, e.g. ${EXAMPLES.link}`); break; }
                const l: PendingLink = t === 'blocks' ? { from: to, to: from, type: 'blocked_by' } : { from, to, type: t };
                doLink(where, l, opName as 'link' | 'unlink', false);
                break;
            }
            case 'supersede': {
                const oldId = normId(o.old ?? o.replaces);
                const old = oldId ? byId.get(oldId) : undefined;
                if (!old) { errors.push(`${where}: supersede of unknown id ${String(o.old ?? o.replaces)}${oldId ? unknownIdHint(oldId) : ''}, e.g. ${EXAMPLES.supersede}`); break; }
                if (old.type === 'goal') { errors.push(`${where}: the goal cannot be superseded; use --goal-changed`); break; }
                const holder = o.node && typeof o.node === 'object' && !Array.isArray(o.node) ? o.node as Record<string, unknown> : undefined;
                const src = holder ?? o;
                const id = normId(src.id);
                const r = readFields(src, id, old.type, holder ? new Set(['id', 'type']) : CONTROL_KEYS);
                if (r.bad) { errors.push(`${where}: ${r.bad}`); break; }
                if (!id || r.fields.text === undefined || r.fields.text.trim() === '') { errors.push(`${where}: supersede needs the new item's id and text, e.g. ${EXAMPLES.supersede}`); break; }
                if (byId.has(id)) { errors.push(`${where}: ${id} already exists; give the replacement a new id`); break; }
                ignored(r);
                setFields(old, { status: 'superseded' }, { keepReasons: true });
                const created = createNode(id, old.type, { ...r.fields, status: r.fields.status ?? 'current' });
                g.edges.push({ from: created.id, to: old.id, type: 'supersedes' });
                for (const l of r.links) doLink(where, l, 'link', false);
                break;
            }
            case 'next': {
                const text = [o.text, o.next, o.step].find(v => typeof v === 'string' && v.trim() !== '') as string | undefined;
                if (!text) { errors.push(`${where}: next needs text, e.g. ${EXAMPLES.next}`); break; }
                const taskRaw = o.task ?? o.subtask ?? o.id;
                const taskId = taskRaw === undefined ? undefined : normId(taskRaw);
                if (taskRaw !== undefined && (!taskId || (!byId.has(taskId) && !comingIds.has(taskId)))) {
                    errors.push(`${where}: next names unknown id ${String(taskRaw)}${taskId ? unknownIdHint(taskId) : ''}`);
                    break;
                }
                setNext(text, taskId ?? undefined);
                break;
            }
            case 'remove': {
                const id = normId(o.id);
                const ex = id ? byId.get(id) : undefined;
                if (!ex) { errors.push(`${where}: remove of unknown id ${String(o.id)}${id ? unknownIdHint(id) : ''}`); break; }
                if (!REMOVABLE.has(ex.type)) { errors.push(`${where}: only notes, references and the next step can be removed; close a ${ex.type} with a status instead, e.g. ${EXAMPLES.set}`); break; }
                g.nodes = g.nodes.filter(n => n.id !== ex.id);
                byId.delete(ex.id);
                g.edges = g.edges.filter(e => e.from !== ex.id && e.to !== ex.id);
                break;
            }
        }
    }
    for (const d of deferred) doLink(d.where, d.link, d.op, true);

    function setNext(text: string, taskId: string | undefined): void {
        const prevNext = byId.get('NEXT');
        if (prevNext) {
            if (prevNext.text !== text) prevNext.history.push({ cycle, field: 'text', from: prevNext.text });
            prevNext.text = text;
            prevNext.updated = cycle;
            g.edges = g.edges.filter(e => e.from !== 'NEXT');
        } else {
            createNode('NEXT', 'next', { text });
        }
        if (taskId !== undefined) {
            const l: PendingLink = { from: 'NEXT', to: taskId, type: 'relates' };
            if (byId.has(taskId)) g.edges.push(l); else deferred.push({ where: 'next', link: l, op: 'link' });
        }
    }

    if (!g.nodes.some(n => n.type === 'goal')) errors.push(`the graph has no goal: the first save in a lane must add one, e.g. {"op":"add","node":{"id":"GOAL","type":"goal","text":"<the user's request, verbatim>"}}`);
    for (const n of g.nodes) {
        if (n.type === 'task' && n.status === 'blocked' && !g.edges.some(e => e.from === n.id && e.type === 'blocked_by')) {
            warnings.push(`${n.id} is blocked but names no blocker: link it with blocked_by to what blocks it`);
        }
    }
    if (cleared.length) {
        notes.push(`Status changed, so these old fields moved to history (send them again if they still hold): ${cleared.join(', ')}`);
    }
    g.edges = g.edges.filter(e => byId.has(e.from) && byId.has(e.to));
    return { graph: g, errors, warnings, notes };
}

/** A graph whose only node is the goal, for a lane whose anchor is markdown. */
export function seedGraphFromGoal(goalText: string): Graph {
    return { version: 1, cycle: 0, nodes: [{ id: 'GOAL', type: 'goal', text: goalText.trim(), born: 0, updated: 0, history: [] }], edges: [] };
}

// ─── Rendering ───────────────────────────────────────────────────────────────

/**
 * A view section. `levels[0]` is the full text; later levels are shorter
 * forms used, in order, when the view is over budget. `drop` ranks how early
 * the section is shortened: lower goes first. Closed history (done work,
 * fixed findings, answered questions, replaced values) has the lowest ranks,
 * so it is shortened and then left out before anything about open work.
 */
interface Section { title: string; lines: string[]; levels?: string[][]; drop?: number }

const wasOf = (n: GNode, field: string): string => {
    const old = n.history.filter(h => h.field === field).map(h => h.from);
    return old.length ? ` (was ${[...old].reverse().join(', before that ')})` : '';
};

const short = (s: string, max: number): string => (s.length > max ? s.slice(0, max - 3).trimEnd() + '...' : s);

/**
 * All sections in their print order. The first four are always printed in
 * full; the rest are added while they fit the budget (see `renderView`).
 */
function buildSections(g: Graph): { always: Section[]; optional: Section[] } {
    const byId = new Map(g.nodes.map(n => [n.id, n] as const));
    const of = (t: NodeType) => g.nodes.filter(n => n.type === t);
    const out = (e: EdgeType, id: string) => g.edges.filter(x => x.from === id && x.type === e).map(x => x.to);
    const into = (e: EdgeType, id: string) => g.edges.filter(x => x.to === id && x.type === e).map(x => x.from);
    const why = (n: GNode) => (n.why ? `; why: ${n.why}` : '');
    const at = (n: GNode) => (n.where ? ` (${n.where})` : '');
    const label = (n: GNode) => `${n.id} ${n.text}${n.unverified ? ` [UNVERIFIED: ${n.unverified}]` : ''}`;
    const shortLabel = (n: GNode, max = 70) => `${n.id} ${short(n.text, max)}${n.unverified ? ' [UNVERIFIED]' : ''}`;
    const named = (id: string) => {
        const n = byId.get(id);
        return n ? `${id} (${short(n.text, 60)})` : id;
    };
    const depList = (n: GNode) => out('depends_on', n.id).map(d => (byId.get(d)?.status === 'done' ? `${d} (done)` : d));
    // What an item blocked before it was cleared: kept in the blocked item's
    // history when its status moved off blocked.
    const wasBlocking = new Map<string, string[]>();
    for (const n of g.nodes) for (const h of n.history) {
        if (h.field === 'blocked_by') wasBlocking.set(h.from, [...(wasBlocking.get(h.from) ?? []), n.id]);
    }
    const wasBlockedBy = (n: GNode) => [...new Set(n.history.filter(h => h.field === 'blocked_by').map(h => h.from))];
    const blocksNow = (n: GNode) => into('blocked_by', n.id);
    const blocksText = (n: GNode, names: boolean) => {
        const b = blocksNow(n);
        return b.length ? `; BLOCKS ${b.map(x => (names ? named(x) : x)).join(', ')}` : '';
    };
    const blockedBefore = (n: GNode) => {
        const b = wasBlocking.get(n.id) ?? [];
        return b.length ? `; blocked ${b.join(', ')} until then` : '';
    };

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
        const deps = depList(n);
        const blk = out('blocked_by', n.id).map(named);
        const ws = out('part_of', n.id)[0];
        const touches = out('touches', n.id);
        const neededBy = into('depends_on', n.id);
        const reopened = n.history.some(h => h.field === 'status' && h.from === 'done');
        return `- ${(n.status ?? 'open').toUpperCase()} ${label(n)}${at(n)}${ws ? ` [${ws}]` : ''}`
            + `${blk.length ? `; BLOCKED BY ${blk.join(', ')}` : ''}${deps.length ? `; after ${deps.join(', ')}` : ''}`
            + `${neededBy.length ? `; needed by ${neededBy.join(', ')}` : ''}`
            + `${touches.length ? `; touches ${touches.join(', ')}` : ''}${reopened ? '; REOPENED after being done' : ''}${why(n)}`;
    };
    const live: Section = {
        title: 'Live work',
        lines: tasks.filter(n => liveOrder.includes(n.status ?? 'open'))
            .sort((a, b) => liveOrder.indexOf(a.status ?? 'open') - liveOrder.indexOf(b.status ?? 'open'))
            .map(liveLine)
    };
    const qs = of('question');
    // An open question names the work it holds up, so a reader asked about
    // the question sees the block without looking it up.
    const openQs: Section = {
        title: 'Open questions',
        lines: qs.filter(n => n.status !== 'answered').map(n => `- ${label(n)}${blocksText(n, true)}${why(n)}`)
    };

    const decisions = of('decision').filter(n => n.status !== 'superseded');
    const decisionLine = (n: GNode, compact: boolean): string => {
        const chain: string[] = [];
        let cur = n;
        const seen = new Set<string>([n.id]);
        for (;;) {
            const p = out('supersedes', cur.id)[0];
            const pn = p ? byId.get(p) : undefined;
            if (!pn || seen.has(pn.id)) break;
            seen.add(pn.id);
            cur = pn;
            chain.push(compact ? cur.id : `${cur.id}: ${cur.value ?? cur.text}`);
        }
        const head = compact ? shortLabel(n) : label(n);
        return `- ${head}${n.value ? ` = ${n.value}` : ''}${compact ? '' : why(n)}${chain.length ? `; REPLACES ${chain.join(compact ? ', ' : ', which replaced ')}` : ''}`;
    };
    const findings = of('finding');
    const openFindings = findings.filter(n => n.status !== 'fixed');
    const fixed = findings.filter(n => n.status === 'fixed');
    const done = tasks.filter(n => n.status === 'done');
    const parked = tasks.filter(n => n.status === 'deferred' || n.status === 'cancelled');
    const answered = qs.filter(n => n.status === 'answered');
    const constraints = of('constraint').filter(n => n.status !== 'superseded');
    const settings = of('setting').filter(n => n.status !== 'superseded');
    const replaced = g.nodes.filter(n => (n.type === 'constraint' || n.type === 'setting') && n.status === 'superseded');
    const doneTail = (n: GNode) => {
        const ws = out('part_of', n.id)[0];
        const deps = depList(n);
        const was = wasBlockedBy(n);
        return `${ws ? ` [${ws}]` : ''}${deps.length ? `; after ${deps.join(', ')}` : ''}${was.length ? `; was blocked by ${was.join(', ')}` : ''}`;
    };
    const ids = (title: string, ns: GNode[]) => (ns.length ? [[`${title} (ids only): ${ns.map(n => n.id).join(', ')}`]] : []);

    const optional: Section[] = [
        {
            title: 'Constraints', drop: 14,
            lines: constraints.map(n => `- ${label(n)}${n.value ? ` = ${n.value}${wasOf(n, 'value')}` : ''}${why(n)}`),
            levels: [constraints.map(n => `- ${label(n)}${n.value ? ` = ${n.value}` : ''}`)]
        },
        {
            title: 'Settings', drop: 13,
            lines: settings.map(n => `- ${label(n)} = ${n.value ?? '?'}${wasOf(n, 'value')}${why(n)}`),
            levels: [settings.map(n => `- ${shortLabel(n)} = ${n.value ?? '?'}`)]
        },
        { title: 'Current decisions', drop: 12, lines: decisions.map(n => decisionLine(n, false)), levels: [decisions.map(n => decisionLine(n, true))] },
        {
            title: 'Open findings', drop: 11,
            lines: openFindings.map(n => `- ${label(n)}${at(n)}${blocksText(n, true)}${why(n)}`),
            levels: [openFindings.map(n => `- ${shortLabel(n)}${at(n)}${blocksText(n, false)}`)]
        },
        {
            title: 'Rejected approaches (do not retry)', drop: 10,
            lines: of('rejected').map(n => `- ${label(n)}${why(n)}`),
            levels: [of('rejected').map(n => `- ${shortLabel(n)}${n.why ? `; why: ${short(n.why, 80)}` : ''}`)]
        },
        {
            title: 'Workstreams', drop: 7,
            lines: of('workstream').map(n => `- ${label(n)}${n.owner ? `: owner ${n.owner}${wasOf(n, 'owner')}` : ''}${n.status ? ` (${n.status})` : ''}`),
            levels: [of('workstream').map(n => `- ${shortLabel(n, 50)}${n.owner ? `: owner ${n.owner}` : ''}`)]
        },
        {
            title: 'References', drop: 9,
            lines: of('reference').map(n => `- ${label(n)}${at(n)}`),
            levels: [of('reference').map(n => `- ${shortLabel(n, 60)}${at(n)}`)]
        },
        {
            title: 'Answered questions', drop: 4,
            lines: answered.map(n => `- ${label(n)} -> ${n.answer ?? '?'}${wasOf(n, 'answer')}${blockedBefore(n)}`),
            levels: [answered.map(n => `- ${shortLabel(n, 60)} -> ${short(n.answer ?? '?', 160)}${blockedBefore(n)}`), ...ids('Answered questions', answered)]
        },
        {
            title: 'Fixed findings', drop: 3,
            lines: fixed.map(n => `- ${label(n)}${at(n)}${n.value ? `, fixed in ${n.value}` : ''}${blockedBefore(n)}`),
            levels: [fixed.map(n => `- ${shortLabel(n, 60)}${at(n)}${n.value ? `, fixed in ${n.value}` : ''}${blockedBefore(n)}`), ...ids('Fixed findings', fixed)]
        },
        {
            title: 'Parked or dropped', drop: 5,
            lines: parked.map(n => `- ${n.status!.toUpperCase()} ${label(n)}${why(n)}`),
            levels: [parked.map(n => `- ${n.status!.toUpperCase()} ${shortLabel(n, 60)}${n.why ? `; why: ${short(n.why, 80)}` : ''}`), ...ids('Parked or dropped', parked)]
        },
        {
            title: 'Done', drop: 2,
            lines: done.map(n => `- ${label(n)}${doneTail(n)}`),
            levels: [done.map(n => `- ${shortLabel(n, 60)}${doneTail(n)}`), ...ids('Done', done)]
        },
        { title: 'Notes', drop: 6, lines: of('note').map(n => `- ${label(n)}`), levels: [of('note').map(n => `- ${shortLabel(n, 100)}`)] },
        {
            title: 'Earlier goals (changed by the user)', drop: 1,
            lines: of('goal').flatMap(n => n.history.filter(h => h.field === 'text').map(h => `- until save ${h.cycle}: ${h.from}`))
        },
        // Superseded constraints and settings: kept for history, shown last.
        {
            title: 'Replaced rules and values', drop: 0,
            lines: replaced.map(n => `- ${label(n)}${n.value ? ` = ${n.value}` : ''}`),
            levels: ids('Replaced rules and values', replaced)
        }
    ];
    return { always: [goal, next, live, openQs], optional };
}

function sectionText(s: Section, lines = s.lines): string {
    return [`## ${s.title}`, ...lines, ''].join('\n');
}

export interface RenderResult { text: string; shortened: boolean; notShown: string[] }

/**
 * The markdown view. With a budget (characters), the Goal, Next, Live work and
 * Open questions are always printed in full (with the links of open work).
 * When the rest does not fit, sections are shortened one step at a time,
 * closed history first (replaced values, done work, fixed findings, answered
 * questions), and only when every section is at its shortest form are
 * sections left out, again closed history first. What was shortened or left
 * out is named, with the command that prints it.
 */
export function renderView(g: Graph, budget = Infinity): RenderResult {
    const { always, optional } = buildSections(g);
    const head: string[] = [];
    for (const s of always) if (s.lines.length || s.title === 'Goal' || s.title === 'Next') {
        head.push(sectionText(s, s.lines.length ? s.lines : ['(none recorded)']));
    }
    const present = optional.filter(s => s.lines.length);
    // level per section: 0 = full, k = levels[k-1], -1 = left out.
    const level = new Map<Section, number>(present.map(s => [s, 0]));
    const textOf = (s: Section): string => {
        const l = level.get(s)!;
        if (l < 0) return '';
        if (l === 0) return sectionText(s);
        const alt = s.levels![l - 1]!;
        // An ids-only form is one line with its own label, no heading.
        return alt.length === 1 && alt[0]!.includes('(ids only)') ? alt[0]! + '\n' : sectionText(s, alt);
    };
    const footerRoom = 320;
    const size = (): number => {
        let n = head.reduce((a, p) => a + p.length + 1, 0);
        let changed = false;
        for (const s of present) {
            const t = textOf(s);
            if (t) n += t.length + 1;
            if (level.get(s) !== 0) changed = true;
        }
        return n + (changed ? footerRoom : 0);
    };
    const order = [...present].sort((a, b) => (a.drop ?? 0) - (b.drop ?? 0));
    const maxLevels = Math.max(0, ...present.map(s => s.levels?.length ?? 0));
    for (let step = 1; step <= maxLevels && size() > budget; step++) {
        for (const s of order) {
            if (size() <= budget) break;
            if ((s.levels?.length ?? 0) >= step) level.set(s, step);
        }
    }
    for (const s of order) {
        if (size() <= budget) break;
        level.set(s, -1);
    }
    const parts = [...head];
    const notShown: string[] = [];
    for (const s of present) {
        const l = level.get(s)!;
        if (l < 0) { notShown.push(`${s.title} (${s.lines.length})`); continue; }
        if (l > 0) notShown.push(`${s.title} (shortened)`);
        parts.push(textOf(s));
    }
    if (notShown.length) {
        parts.push(`Not shown in full to keep this view short: ${notShown.join(', ')}. Run \`pacekeeper-checkpoint show --all\` to page through everything, or \`pacekeeper-checkpoint show <id>\` for one item.\n`);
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
        if (!node || typeof node.id !== 'string' || typeof node.text !== 'string' || !(NODE_TYPES as readonly unknown[]).includes(node.type) || !Array.isArray(node.history)) {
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
