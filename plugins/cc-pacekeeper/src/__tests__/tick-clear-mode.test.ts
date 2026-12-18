import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { listActive, saveCheckpoint } from '../checkpoint';
import { applyOps, embedGraph, emptyGraph, renderView } from '../checkpoint-graph';
import { DEFAULT_CONFIG } from '../config';
import { computeSnapshot } from '../thresholds';
import { buildPostClearContext, buildPostCompactContext, formatCtxAutoSaveDirective } from '../tick';

const CHECKPOINT_DIR = '.claude-checkpoints';
let CWD: string;

beforeEach(() => {
    CWD = path.join(os.tmpdir(), `cc-pacekeeper-clear-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    fs.mkdirSync(CWD, { recursive: true });
});

afterEach(() => {
    try { fs.rmSync(CWD, { recursive: true, force: true }); } catch { /* ignore */ }
});

function graphBody(): string {
    const r = applyOps(emptyGraph(), [
        { op: 'add', node: { id: 'GOAL', type: 'goal', text: 'Ship the billing export' } },
        { op: 'add', node: { id: 'T1', type: 'task', text: 'Write the CSV writer', status: 'in_progress' } },
        { op: 'next', text: 'Finish the header row', task: 'T1' }
    ], 1);
    expect(r.errors).toEqual([]);
    return embedGraph(renderView(r.graph).text, r.graph);
}

describe('formatCtxAutoSaveDirective', () => {
    const snap = computeSnapshot({ contextPercent: 92, usage: null }, DEFAULT_CONFIG);

    test('compact mode (the default) is unchanged', () => {
        const out = formatCtxAutoSaveDirective(snap, { mainThread: true, autoCompact: true });
        expect(out).toContain('continue on small steps until compaction runs');
        expect(out).toContain('Do not start a new session for this');
        expect(out).not.toContain('/clear');
        expect(formatCtxAutoSaveDirective(snap, { mainThread: true, autoCompact: true, resumeMode: 'compact' })).toBe(out);
    });

    test('clear mode tells Claude to save, finish the current step, save again and offer /clear', () => {
        const out = formatCtxAutoSaveDirective(snap, { mainThread: true, autoCompact: true, resumeMode: 'clear', injectOnClear: true });
        expect(out).toContain('run /cc-pacekeeper:checkpoint save immediately');
        expect(out).toContain('start nothing new, dispatch no subagents');
        expect(out).toContain('save again');
        expect(out).toContain('/clear');
        expect(out).toContain('puts the checkpoint into the fresh session automatically');
        expect(out).not.toContain('Do not start a new session');
    });

    test('clear mode without injection tells the user to resume by hand', () => {
        const out = formatCtxAutoSaveDirective(snap, { mainThread: true, autoCompact: true, resumeMode: 'clear', injectOnClear: false });
        expect(out).toContain('/cc-pacekeeper:checkpoint resume in the fresh session');
    });

    test('clear mode does not apply to subagents or when auto-compaction is off', () => {
        const sub = formatCtxAutoSaveDirective(snap, { mainThread: false, autoCompact: true, resumeMode: 'clear' });
        expect(sub).not.toContain('/clear');
        const off = formatCtxAutoSaveDirective(snap, { mainThread: true, autoCompact: false, resumeMode: 'clear' });
        expect(off).toContain('auto-compaction is off');
        expect(off).not.toContain('/clear');
    });
});

describe('buildPostClearContext', () => {
    test('returns null with no active checkpoint', () => {
        expect(buildPostClearContext(CWD, CHECKPOINT_DIR, CWD)).toBeNull();
    });

    test('injects the sole active checkpoint and does not archive it', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'some-lane' },
            body: '## Goal\nShip the thing\n\n## Next\n1. Run the tests\n' });
        const out = buildPostClearContext(CWD, CHECKPOINT_DIR, CWD)!;
        expect(out).toContain('This session was just cleared');
        expect(out).toContain('lane some-lane');
        expect(out).toContain('Ship the thing');
        expect(out).toContain('Run the tests');
        expect(out).toContain('resume some-lane --quiet');
        // Still active: keepalive's require_pending keeps working until the
        // model runs resume, exactly as with a manual resume today.
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });

    test('with several lanes and none matching the session, injects nothing', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n' });
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-b' }, body: '## Goal\nB\n' });
        expect(buildPostClearContext(CWD, CHECKPOINT_DIR, CWD)).toBeNull();
    });

    test('a graph checkpoint is injected as its view, without the JSON', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: graphBody() });
        const out = buildPostClearContext(CWD, CHECKPOINT_DIR, CWD)!;
        expect(out).toContain('Ship the billing export');
        expect(out).toContain('Finish the header row');
        expect(out).not.toContain('pacekeeper-graph v1');
    });

    test('a long checkpoint is shortened to fit the hook limit and asks for a full resume', () => {
        const log = Array.from({ length: 1000 }, (_, i) => `- log line ${i} with padding words`).join('\n');
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' },
            body: `## Goal\nShip it\n\n## Status\n${log}\n\n## Next\n1. NEXT-STEP\n` });
        const out = buildPostClearContext(CWD, CHECKPOINT_DIR, CWD)!;
        expect(out.length).toBeLessThan(10_000);
        expect(out).toContain('Ship it');
        expect(out).toContain('NEXT-STEP');
        expect(out).toContain('shortened to fit');
        expect(out).not.toContain('--quiet');
    });
});

describe('buildPostCompactContext with a graph checkpoint', () => {
    test('injects the view, not the stored JSON', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane', created_at: '2026-06-01T01:00:00.000Z' }, body: graphBody() });
        const out = buildPostCompactContext(CWD, CHECKPOINT_DIR, Date.parse('2026-06-01T00:00:00.000Z'), 'sess-1');
        expect(out).toContain('Ship the billing export');
        expect(out).not.toContain('pacekeeper-graph v1');
        expect(out).not.toContain('"nodes"');
    });
});
