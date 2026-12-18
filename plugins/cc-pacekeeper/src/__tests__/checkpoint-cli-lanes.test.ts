import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { saveCheckpoint, listActive, listArchive, readCheckpoint } from '../checkpoint';
import { DEFAULT_CONFIG } from '../config';
import { budgetMarkdown } from '../checkpoint-view';
import { KEPT_MARKER } from '../foundation-check';
import { parseArgs, verbCleanup, verbDiscard, verbList, verbPeek, verbResume, verbSave } from '../checkpoint-cli';

const CLI = path.join(import.meta.dir, '..', 'checkpoint-cli.ts');
// Safe-root fixtures cannot live under the tmpdir (resolveProjectRoot refuses it).
const FIXTURE_BASE = path.join(import.meta.dir, '.cli-fixtures');
/** Fixture dirs removed after each test. */
const cleanups: string[] = [];

const CHECKPOINT_DIR = '.claude-checkpoints';
const cfg = DEFAULT_CONFIG;

let CWD: string;

let SAVED_CONFIG_DIR: string | undefined;
let CONFIG_DIR = '';

beforeEach(() => {
    // The plugin option lives in the user's settings.json: never read the developer's.
    SAVED_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;
    CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-pacekeeper-cli-cfg-'));
    process.env.CLAUDE_CONFIG_DIR = CONFIG_DIR;
    CWD = path.join(os.tmpdir(), `cc-pacekeeper-cli-test-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    fs.mkdirSync(CWD, { recursive: true });
});

afterEach(() => {
    if (SAVED_CONFIG_DIR === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = SAVED_CONFIG_DIR;
    try { fs.rmSync(CONFIG_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
    try { fs.rmSync(CWD, { recursive: true, force: true }); } catch { /* ignore */ }
    for (const dir of cleanups.splice(0)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
});

/** Capture everything written to stdout while `fn` runs. */
function captureStdout(fn: () => void): string {
    const chunks: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => { chunks.push(String(chunk)); return true; }) as typeof process.stdout.write;
    try {
        fn();
    } finally {
        process.stdout.write = original;
    }
    return chunks.join('');
}

describe('resume by lane name / index', () => {
    test('resumes the checkpoint matching a lane name', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n' });
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-b' }, body: '## Goal\nB\n' });

        const out = captureStdout(() => verbResume(parseArgs(['resume', 'lane-b']), CWD, cfg));
        expect(out).toContain('Goal');
        expect(out).toContain('B');

        const active = listActive(CWD, CHECKPOINT_DIR);
        expect(active).toHaveLength(1);
        expect(active[0]?.body).toContain('A');

        const archived = listArchive(CWD, CHECKPOINT_DIR);
        expect(archived).toHaveLength(1);
        expect(archived[0]?.frontmatter.status).toBe('resumed');
        expect(archived[0]?.frontmatter.resumed_at).toBeDefined();
    });

    test('unsanitized selector (raw branch name) matches its lane', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'feat/some-thing' }, body: '## Goal\nX\n' });
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-b' }, body: '## Goal\nB\n' });

        const out = captureStdout(() => verbResume(parseArgs(['resume', 'feat/some-thing']), CWD, cfg));
        expect(out).toContain('X');
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });

    test('resumes by numeric index and records resumed_by_session', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n' });

        // Only an id with a transcript is recorded, so give it one.
        const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-cfg-'));
        fs.mkdirSync(path.join(cfgDir, 'projects', '-p'), { recursive: true });
        fs.writeFileSync(path.join(cfgDir, 'projects', '-p', 'sess-123.jsonl'), '{}\n');
        const prev = process.env.CLAUDE_CONFIG_DIR;
        process.env.CLAUDE_CONFIG_DIR = cfgDir;
        try {
            captureStdout(() => verbResume(parseArgs(['resume', '1', '--session-id', 'sess-123']), CWD, cfg));
        } finally {
            if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
            fs.rmSync(cfgDir, { recursive: true, force: true });
        }

        const archived = listArchive(CWD, CHECKPOINT_DIR);
        expect(archived[0]?.frontmatter.resumed_by_session).toBe('sess-123');
    });
});

describe('bare resume with multiple actives', () => {
    test('lists lanes and asks the user to pick, without archiving anything', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n' });
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-b' }, body: '## Goal\nB\n' });

        const out = captureStdout(() => verbResume(parseArgs(['resume']), CWD, cfg));
        expect(out).toContain('lane-a');
        expect(out).toContain('lane-b');
        expect(out.toLowerCase()).toContain('pick');

        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(2);
        expect(listArchive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
    });

    test('bare resume with exactly one active lane resumes it', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n' });

        captureStdout(() => verbResume(parseArgs(['resume']), CWD, cfg));

        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
        expect(listArchive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });
});

describe('peek', () => {
    test('prints the body without archiving or mutating', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nPeekMe\n' });

        const out = captureStdout(() => verbPeek(parseArgs(['peek', 'lane-a']), CWD, cfg));
        expect(out).toContain('PeekMe');

        const active = listActive(CWD, CHECKPOINT_DIR);
        expect(active).toHaveLength(1);
        expect(active[0]?.frontmatter.status).toBe('active');
        expect(listArchive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
    });
});

describe('resume --worktree', () => {
    test('prints the recorded worktree path when it still exists on disk', () => {
        const wtDir = path.join(CWD, 'linked-worktree');
        fs.mkdirSync(wtDir, { recursive: true });
        saveCheckpoint({
            cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane-a', worktree: wtDir, git_branch: 'feature-a' },
            body: '## Goal\nA\n'
        });

        const out = captureStdout(() => verbResume(parseArgs(['resume', 'lane-a', '--worktree']), CWD, cfg));
        expect(out).toContain(`Worktree: ${wtDir}`);
    });

    test('reports it cannot create a worktree when there is no git branch recorded', () => {
        saveCheckpoint({
            cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n'
        });

        const out = captureStdout(() => verbResume(parseArgs(['resume', 'lane-a', '--worktree']), CWD, cfg));
        expect(out).toContain('nothing to re-enter');
    });
});

describe('list', () => {
    test('shows index, lane name, branch, worktree placeholder, and goal', () => {
        saveCheckpoint({
            cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane-a', git_branch: 'feature-a' },
            body: '## Goal\nDo the thing\n'
        });

        const out = captureStdout(() => verbList(parseArgs(['list']), CWD, cfg));
        expect(out).toContain('[1]');
        expect(out).toContain('lane-a');
        expect(out).toContain('feature-a');
        expect(out).toContain('Do the thing');
    });
});

describe('discard', () => {
    test('discard by lane name marks superseded without resuming', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane-a' }, body: '## Goal\nA\n' });

        captureStdout(() => verbDiscard(parseArgs(['discard', 'lane-a', '--reason', 'no longer needed']), CWD, cfg));

        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
        const archived = listArchive(CWD, CHECKPOINT_DIR);
        expect(archived[0]?.frontmatter.status).toBe('superseded');
        expect(archived[0]?.frontmatter.discard_reason).toBe('no longer needed');
    });
});

describe('cleanup keeps newest per lane', () => {
    test('an old checkpoint in a lane with only one active is never marked stale (it is the newest)', () => {
        const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        saveCheckpoint({
            cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane-a', created_at: old }, body: '## Goal\nOld but newest in its lane\n'
        });

        captureStdout(() => verbCleanup(parseArgs(['cleanup', '--apply']), CWD, cfg));

        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });

    test('an older non-newest checkpoint in the same lane is marked stale, the newest is kept', () => {
        const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const older = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();
        // saveCheckpoint's supersede logic demotes any prior *active* entry in the
        // same lane, so to get two live actives in one lane we write the older
        // file's frontmatter status back to 'active' directly after the second save.
        const first = saveCheckpoint({
            cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane-a', created_at: older }, body: '## Goal\nOldest\n'
        });
        saveCheckpoint({
            cwd: CWD, checkpointDirName: CHECKPOINT_DIR,
            frontmatter: { name: 'lane-a', created_at: old }, body: '## Goal\nNewer\n'
        });
        // The first save's file was moved to archive/ as superseded; resurrect a
        // live copy of it as active to simulate two actives coexisting in one lane
        // (this can otherwise only arise from concurrent/legacy writes).
        const archivedPath = path.join(CWD, CHECKPOINT_DIR, 'archive', path.basename(first.path));
        const raw = fs.readFileSync(archivedPath, 'utf8').replace('status: superseded', 'status: active');
        const resurrectedPath = path.join(CWD, CHECKPOINT_DIR, path.basename(first.path));
        fs.writeFileSync(resurrectedPath, raw);
        // listLive sorts by mtime (newest first) — backdate this file's mtime so
        // it reads as the older of the two actives, matching its created_at.
        const past = new Date(Date.now() - 60 * 60 * 1000);
        fs.utimesSync(resurrectedPath, past, past);

        captureStdout(() => verbCleanup(parseArgs(['cleanup', '--apply']), CWD, cfg));

        const active = listActive(CWD, CHECKPOINT_DIR);
        expect(active).toHaveLength(1);
        expect(active[0]?.body).toContain('Newer');
    });
});

describe('save: goal lock', () => {
    function bodyFile(body: string): string {
        const p = path.join(CWD, `body-${Math.random().toString(36).slice(2)}.md`);
        fs.writeFileSync(p, body);
        return p;
    }
    async function save(argv: string[]): Promise<{ out: string; code: number | undefined }> {
        // Bun ignores `process.exitCode = undefined`, so 0 is the "unset" sentinel.
        process.exitCode = 0;
        let out = '';
        const chunks: string[] = [];
        const original = process.stdout.write.bind(process.stdout);
        process.stdout.write = ((chunk: string) => { chunks.push(String(chunk)); return true; }) as typeof process.stdout.write;
        try {
            await verbSave(parseArgs(['save', ...argv]), CWD, cfg);
        } finally {
            process.stdout.write = original;
        }
        out = chunks.join('');
        const code = process.exitCode === 0 ? undefined : process.exitCode as number;
        process.exitCode = 0;
        return { out, code };
    }
    const GOAL_A = '## Goal\nShip the excavator demo, "fake nothing".\n\n## Status\n- step 1\n';

    test('same goal (modulo whitespace) saves and supersedes as before', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        const { out, code } = await save(['--name', 'lane', '--body-file', bodyFile('## Goal\nShip the excavator demo,\n"fake nothing".\n\n## Status\n- step 2\n')]);
        expect(code).toBeUndefined();
        expect(out).toContain('Saved checkpoint');
        const active = listActive(CWD, CHECKPOINT_DIR);
        expect(active).toHaveLength(1);
        expect(active[0]!.body).toContain('step 2');
        expect(active[0]!.frontmatter.goal_changed).toBeUndefined();
    });

    test('a different goal without --goal-changed is refused: exit 2, both goals printed, nothing written', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        const { out, code } = await save(['--name', 'lane', '--body-file', bodyFile('## Goal\nBuild a dashboard instead.\n\n## Status\n- pivoted\n')]);
        expect(code).toBe(2);
        expect(out).toContain('Goal differs');
        expect(out).toContain('Ship the excavator demo');
        expect(out).toContain('Build a dashboard instead');
        expect(out).toContain('--goal-changed');
        const active = listActive(CWD, CHECKPOINT_DIR);
        expect(active).toHaveLength(1);
        expect(active[0]!.body).toContain('step 1');
        expect(listArchive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
    });

    test('with --goal-changed the save goes through and is marked', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        const { code } = await save(['--name', 'lane', '--goal-changed', '--body-file', bodyFile('## Goal\nBuild a dashboard instead.\n')]);
        expect(code).toBeUndefined();
        const active = listActive(CWD, CHECKPOINT_DIR)[0]!;
        expect(active.body).toContain('Build a dashboard');
        expect(active.frontmatter.goal_changed).toBe(true);
        const listed = captureStdout(() => verbList(parseArgs(['list']), CWD, cfg));
        expect(listed).toContain('goal-changed');
    });

    // parseArgs gives a bare flag the next non---- token as its value, so
    // `--goal-changed true` arrives as the string 'true'. Presence is consent.
    test('--goal-changed followed by a value is still the flag, not a refusal', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        const { code } = await save(['--name', 'lane', '--goal-changed', 'true', '--body-file', bodyFile('## Goal\nBuild a dashboard instead.\n')]);
        expect(code).toBeUndefined();
        expect(listActive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.goal_changed).toBe(true);
    });

    test('--goal-changed with an unchanged goal is not recorded', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        await save(['--name', 'lane', '--goal-changed', '--body-file', bodyFile(GOAL_A)]);
        expect(listActive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.goal_changed).toBeUndefined();
    });

    test('the anchor survives an in-session resume (archived, resumed): a paraphrase after compaction is still refused', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        captureStdout(() => verbResume(parseArgs(['resume', 'lane']), CWD, cfg));
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
        const { code, out } = await save(['--name', 'lane', '--body-file', bodyFile('## Goal\nShip the excavator demo (faking nothing), plus a dashboard.\n')]);
        expect(code).toBe(2);
        expect(out).toContain('Goal differs');
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
    });

    test('no Goal section in the new body, or no anchor in the lane: never refused', async () => {
        const first = await save(['--name', 'fresh', '--body-file', bodyFile('## Goal\nAnything\n')]);
        expect(first.code).toBeUndefined();
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: GOAL_A });
        const legacy = await save(['--name', 'lane', '--body-file', bodyFile('## Status\n- no goal section here\n')]);
        expect(legacy.code).toBeUndefined();
    });

    // A session-id flag whose variable expanded to nothing arrives as an empty
    // string; stamping it would write a blank key that means nothing.
    test('an empty --session-id is treated as absent, not stamped blank', async () => {
        await save(['--name', 'lane', '--session-id', '', '--body-file', bodyFile('## Goal\nDo it\n')]);
        const active = listActive(CWD, CHECKPOINT_DIR)[0]!;
        expect(readCheckpoint(active.path)!.frontmatter.session_id).toBeUndefined();
    });

    // A `--continue` startup id has no transcript of its own; stamping it would
    // tie the file to a session id no hook will ever present.
    test('a --session-id whose transcript cannot be found is not stamped', async () => {
        const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-cfg-'));
        const prev = process.env.CLAUDE_CONFIG_DIR;
        process.env.CLAUDE_CONFIG_DIR = cfgDir;
        try {
            await save(['--name', 'lane', '--session-id', 'sid-x', '--body-file', bodyFile('## Goal\nG\n')]);
        } finally {
            if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
            fs.rmSync(cfgDir, { recursive: true, force: true });
        }
        expect(listActive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.session_id).toBeUndefined();
    });

    test('with --session-id and no --transcript-path, meters.context_pct is captured from the session transcript', async () => {
        const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-cfg-'));
        const proj = path.join(cfgDir, 'projects', '-Users-x-proj');
        fs.mkdirSync(proj, { recursive: true });
        fs.writeFileSync(path.join(proj, 'sid-9.jsonl'), JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 50_000 } } }) + '\n');
        const prev = process.env.CLAUDE_CONFIG_DIR;
        // 50_000 / 200_000 = 25%, as long as the developer's own window
        // overrides stay out of it.
        const prevWindow = process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        const prevPct = process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE;
        const prevProject = process.env.CLAUDE_PROJECT_DIR;
        const prevDisable = process.env.DISABLE_AUTO_COMPACT;
        process.env.CLAUDE_CONFIG_DIR = cfgDir;
        delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
        delete process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE;
        delete process.env.CLAUDE_PROJECT_DIR;
        delete process.env.DISABLE_AUTO_COMPACT;
        try {
            await save(['--name', 'lane', '--session-id', 'sid-9', '--body-file', bodyFile('## Goal\nG\n')]);
        } finally {
            if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
            if (prevWindow !== undefined) process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = prevWindow;
            if (prevPct !== undefined) process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE = prevPct;
            if (prevProject !== undefined) process.env.CLAUDE_PROJECT_DIR = prevProject;
            if (prevDisable !== undefined) process.env.DISABLE_AUTO_COMPACT = prevDisable;
        }
        const saved = listActive(CWD, CHECKPOINT_DIR)[0]!;
        expect(saved.frontmatter.session_id).toBe('sid-9');
        expect((saved.frontmatter.meters as Record<string, unknown>).context_pct).toBe(25);
    });

    /** Save with a transcript of `tokens` on `model`, window env isolated; returns context_pct. */
    async function savedContextPct(tokens: number, model: string, projectSettings?: unknown): Promise<unknown> {
        const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-cfg-'));
        cleanups.push(cfgDir);
        const transcript = path.join(cfgDir, 't.jsonl');
        fs.writeFileSync(transcript, JSON.stringify({ type: 'assistant', message: { model, usage: { input_tokens: tokens } } }) + '\n');
        if (projectSettings) {
            fs.mkdirSync(path.join(CWD, '.claude'), { recursive: true });
            fs.writeFileSync(path.join(CWD, '.claude', 'settings.local.json'), JSON.stringify(projectSettings));
        }
        const keys = ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE', 'CLAUDE_PROJECT_DIR', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT', 'CLAUDE_CODE_REMOTE', 'CLAUDE_CODE_DISABLE_1M_CONTEXT'];
        const prev = Object.fromEntries(keys.map(k => [k, process.env[k]]));
        for (const k of keys) delete process.env[k];
        process.env.CLAUDE_CONFIG_DIR = cfgDir;
        try {
            await save(['--name', 'lane', '--transcript-path', transcript, '--body-file', bodyFile('## Goal\nG\n')]);
        } finally {
            for (const k of keys) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
        }
        return (listActive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.meters as Record<string, unknown>).context_pct;
    }

    test('a reading past 400K on the 400K default is saved against 967K, like the hooks', async () => {
        expect(await savedContextPct(300_000, 'claude-opus-5-5[1m]')).toBe(82);   // 300K of 367K
        expect(await savedContextPct(410_000, 'claude-opus-5-5[1m]')).toBe(42);   // raised: 410K of 967K
    });

    test('a window saved in the project settings is read from the project root', async () => {
        expect(await savedContextPct(200_000, 'claude-opus-5-5[1m]', { autoCompactWindow: '500k' })).toBe(43);   // 200K of 467K
    });
});

describe('save: lane from a linked worktree', () => {
    // The root is snapped to the MAIN repo, whose branch is not the one the
    // session is working on; the lane must follow the worktree's branch.
    function worktreeProject(): { proj: string; wt: string; cfgDir: string; sid: string } {
        fs.mkdirSync(FIXTURE_BASE, { recursive: true });
        const proj = fs.mkdtempSync(path.join(FIXTURE_BASE, 'lane-'));
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-lane-home-'));
        const env = { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null' };
        execFileSync('git', ['init', '-q', proj], { env });
        execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-q', '-m', 'init'], { cwd: proj, env });
        const wt = path.join(proj, '.worktrees', 'wt');
        execFileSync('git', ['worktree', 'add', '-q', '-b', 'feat/wt', wt], { cwd: proj, env });
        const sid = 'sid-lane';
        const cfgDir = path.join(home, '.claude');
        fs.mkdirSync(path.join(cfgDir, 'projects', '-p'), { recursive: true });
        fs.writeFileSync(
            path.join(cfgDir, 'projects', '-p', `${sid}.jsonl`),
            JSON.stringify({ type: 'user', cwd: wt, sessionId: sid }) + '\n'
        );
        cleanups.push(proj, home);
        return { proj, wt, cfgDir, sid };
    }

    test('the lane is the worktree\'s branch, and the checkpoint lands at the main root', async () => {
        const { proj, cfgDir, sid } = worktreeProject();
        const body = path.join(proj, 'b.md');
        fs.writeFileSync(body, '## Goal\nShip it\n');
        const prev = process.env.CLAUDE_CONFIG_DIR;
        process.env.CLAUDE_CONFIG_DIR = cfgDir;
        try {
            await verbSave(parseArgs(['save', '--session-id', sid, '--body-file', body]), proj, cfg);
            const saved = listActive(proj, CHECKPOINT_DIR);
            expect(saved).toHaveLength(1);
            expect(saved[0]!.frontmatter.name).toBe('feat-wt');
            expect(saved[0]!.path.startsWith(proj)).toBe(true);

            // Second save from the same worktree: the anchor lane matches, so
            // the identical Goal is not refused as a lane mismatch.
            process.exitCode = 0;
            await verbSave(parseArgs(['save', '--session-id', sid, '--body-file', body]), proj, cfg);
            expect(process.exitCode).toBe(0);
            expect(listActive(proj, CHECKPOINT_DIR)[0]!.frontmatter.name).toBe('feat-wt');
        } finally {
            if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
        }
    });
});

describe('save: root anchored from the session transcript', () => {
    // SKILL.md promises the id alone is enough to anchor the checkpoint, so
    // main() must derive the transcript before resolving the root. Run from a
    // directory the resolver refuses, to prove the transcript is what saves it.
    test('with only --session-id, the checkpoint lands in the transcript cwd', () => {
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-anchor-home-'));
        const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-anchor-cwd-'));
        // The project must be a safe root, and everything under the tmpdir is
        // refused — so stage a throwaway repo beside this test file.
        fs.mkdirSync(FIXTURE_BASE, { recursive: true });
        const proj = fs.mkdtempSync(path.join(FIXTURE_BASE, 'anchor-'));
        try {
            execFileSync('git', ['init', '-q', '-b', 'main', proj]);
            const cfgDir = path.join(home, '.claude');
            fs.mkdirSync(path.join(cfgDir, 'projects', '-proj'), { recursive: true });
            fs.writeFileSync(
                path.join(cfgDir, 'projects', '-proj', 'sid-anchor.jsonl'),
                JSON.stringify({ type: 'user', cwd: proj, sessionId: 'sid-anchor' }) + '\n'
            );
            const body = path.join(home, 'b.md');
            fs.writeFileSync(body, '## Goal\nG\n');

            const res = spawnSync(
                'bun',
                ['run', '--silent', CLI, 'save', '--name', 'lane', '--session-id', 'sid-anchor', '--body-file', body],
                { cwd: elsewhere, encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: cfgDir } }
            );
            expect(res.status).toBe(0);
            expect(listActive(proj, CHECKPOINT_DIR)).toHaveLength(1);
        } finally {
            fs.rmSync(home, { recursive: true, force: true });
            fs.rmSync(elsewhere, { recursive: true, force: true });
            fs.rmSync(proj, { recursive: true, force: true });
        }
    });
});

describe('save: template without a body', () => {
    const TEMPLATE = [
        '## Goal',
        '<the user\'s request in their own words, quoted verbatim; on later saves in this lane copy the lane goal verbatim — progress goes under Status>',
        '',
        '## Constraints',
        '<rules and limits the user set, in their words; or "none">',
        '',
        '## Status',
        '<where we are in the plan; bullet list of completed steps; mark UNVERIFIED: (and how to check it) only what no tool result this session showed>',
        '',
        '## In flight',
        '<the exact step interrupted, with enough detail for fresh-session resume; for each open step, what it depends on or is blocked by>',
        '',
        '## Next',
        '<the next concrete step, and what it waits on>',
        '',
        '## Decisions',
        '<current decisions and settings with their values, what each replaced, and approaches rejected (do not retry)>',
        '',
        '## Open questions',
        '<every question still open for the user, and answered ones with the answer; or "none">',
        '',
        '## References',
        '- <every file, branch, PR, issue, doc, command or URL the work depends on, and what it is for>'
    ].join('\n');

    test('prints the tested template and exits 2', () => {
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pace-home-'));
        fs.mkdirSync(FIXTURE_BASE, { recursive: true });
        const proj = fs.mkdtempSync(path.join(FIXTURE_BASE, 'template-'));
        try {
            execFileSync('git', ['init', '-q', '-b', 'main', proj]);
            const res = spawnSync('bun', ['run', '--silent', CLI, 'save', '--name', 'lane'], {
                cwd: proj, input: '', encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, '.claude') }
            });
            expect(res.status).toBe(2);
            expect(res.stdout).toBe(TEMPLATE);
        } finally {
            fs.rmSync(home, { recursive: true, force: true });
            fs.rmSync(proj, { recursive: true, force: true });
        }
    });
});

describe('peek: the printed body respects resume_budget_chars', () => {
    const bigBody = (): string => `## Goal\nG\n\n## Status\n${Array.from({ length: 600 }, (_, i) => `- step ${i} ${'z'.repeat(60)}`).join('\n')}\n\n## Next\nDo the next thing.\n`;
    const printed = (out: string): string => out.slice(out.indexOf('\n\n') + 2, out.indexOf('\n=== End checkpoint ==='));

    test('a 40K checkpoint prints within the default and within a configured budget', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'big' }, body: bigBody() });
        expect(bigBody().length).toBeGreaterThan(40_000);

        const out = captureStdout(() => verbPeek(parseArgs(['peek', 'big']), CWD, cfg));
        expect(printed(out).length).toBeLessThanOrEqual(cfg.checkpoint.resume_budget_chars + 1);
        expect(printed(out)).toContain('Do the next thing.');

        const small = { ...cfg, checkpoint: { ...cfg.checkpoint, resume_budget_chars: 5_000 } };
        const out2 = captureStdout(() => verbPeek(parseArgs(['peek', 'big']), CWD, small));
        expect(printed(out2).length).toBeLessThanOrEqual(5_001);
        expect(printed(out2)).toContain('Do the next thing.');
        expect(out2).toContain('Not shown to keep this view short');
    });
});

describe('resume: the File line names where the file is now', () => {
    test('the printed path exists and is the archived one', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: '## Goal\nG\n' });
        const original = listActive(CWD, CHECKPOINT_DIR)[0]!.path;
        const out = captureStdout(() => verbResume(parseArgs(['resume', 'lane']), CWD, cfg));
        const printed = /^File: (.*)$/m.exec(out)![1]!;
        expect(printed).not.toBe(original);
        expect(fs.existsSync(printed)).toBe(true);
        expect(printed).toContain(`${path.sep}archive${path.sep}`);
        expect(out).toContain(`moved to: ${printed}`);
        expect(fs.existsSync(original)).toBe(false);
    });
});

describe('save: the foundation check keeps Constraints and Decisions lines a save left out', () => {
    const base = (constraints: string, decisions = '- Use postgres', goal = 'Ship the thing.', status = '- step') =>
        `## Goal\n${goal}\n\n## Constraints\n${constraints}\n\n## Decisions\n${decisions}\n\n## Status\n${status}\n`;
    const RULES = '- Never push to main\n- No prod access\n- Timeout is 30s';
    const MARKER = KEPT_MARKER;

    /** The user's settings.json with the plugin option switched off (or removed). */
    const setOption = (value: unknown): void => {
        const file = path.join(CONFIG_DIR, 'settings.json');
        if (value === undefined) fs.rmSync(file, { force: true });
        else fs.writeFileSync(file, JSON.stringify({ pluginConfigs: { 'cc-pacekeeper@some-marketplace': { options: { keep_dropped_lines: value } } } }));
    };
    const off = true;
    async function save(body: string, extra: string[] = [], turnedOff = false): Promise<{ out: string; code: number | undefined }> {
        process.exitCode = 0;
        const chunks: string[] = [];
        const original = process.stdout.write.bind(process.stdout);
        process.stdout.write = ((c: string) => { chunks.push(String(c)); return true; }) as typeof process.stdout.write;
        try {
            const f = path.join(CWD, `body-${Math.random().toString(36).slice(2)}.md`);
            fs.writeFileSync(f, body);
            setOption(turnedOff ? false : undefined);
            await verbSave(parseArgs(['save', '--name', 'lane', '--body-file', f, ...extra]), CWD, cfg);
        } finally {
            process.stdout.write = original;
        }
        const code = process.exitCode === 0 ? undefined : process.exitCode as number;
        process.exitCode = 0;
        return { out: chunks.join(''), code };
    }
    const active = () => listActive(CWD, CHECKPOINT_DIR);
    const saved = () => active()[0]!;
    const count = (hay: string, needle: string) => hay.split(needle).length - 1;

    test('no previous checkpoint, or one without these sections: the body is saved as written', async () => {
        await save('## Goal\nShip the thing.\n\n## Status\n- a\n');
        const body = base('- Never push to main');
        expect((await save(body)).code).toBeUndefined();
        expect(saved().body).toBe(body.trim());
    });

    test('a missing line is appended word for word under one marker; the save succeeds with exit 0', async () => {
        await save(base(RULES));
        const mine = base('- Never push to main\n- Timeout is 30s');
        const { out, code } = await save(mine);
        expect(code).toBeUndefined();
        expect(out).toContain('Saved checkpoint:');
        expect(saved().body).toBe(base(`${MARKER}\n- No prod access\n\n- Never push to main\n- Timeout is 30s`).trim());
        // Claude's own text is untouched: removing the added part gives back the body as written
        expect(saved().body.replace(`${MARKER}\n- No prod access\n\n`, '')).toBe(mine.trim());
        expect(active()).toHaveLength(1);
    });

    test('the output lists the kept lines and says how to remove one', async () => {
        await save(base(RULES));
        const { out } = await save(base('- Never push to main\n- Timeout is 30s'));
        expect(out).toContain(`Kept 1 line(s) the previous checkpoint had and this save left out. They are in the saved file, word for word:
  [Constraints] No prod access
If they still apply, nothing more to do.
If the user dropped one, save again with --drop and a few words from that line, for example, to drop the first line above:
  --drop "No prod access"
Every line you do not name stays.
`);
    });

    test('a reworded or updated rule is not re-added, and is listed as changed', async () => {
        await save(base(RULES));
        const { out } = await save(base('- Never push to main\n- No prod access\n- Timeout is 60s'));
        expect(saved().body).not.toContain(MARKER);
        expect(out).toContain('Changed since the last save');
        expect(out).toContain('[Constraints] Timeout is 30s ⇒ Timeout is 60s');
        expect(out).not.toContain('Kept ');
    });

    test('long lines, 350 characters or more, are kept whole and printed whole', async () => {
        const long = `- ${'Never touch the legacy billing tables, they are read by the nightly reconciliation job; '.repeat(5)}`.trimEnd();
        expect(long.length).toBeGreaterThan(350);
        await save(base(`${long}\n- Short rule`));
        const { out } = await save(base('- Short rule'));
        expect(saved().body).toContain(long);
        expect(out).toContain(long.slice(2));
    });

    test('more than ten missing lines are all kept; the print stays bounded and points at the file', async () => {
        const many = Array.from({ length: 40 }, (_, i) => `- Rule ${i} forbids thing${i} entirely, for reasons ${'because '.repeat(8)}`.trimEnd()).join('\n');
        await save(base(many));
        const { out } = await save(base('- Never push to main'));
        for (let i = 0; i < 40; i++) expect(saved().body).toContain(`- Rule ${i} forbids thing${i} entirely`);
        expect(out).toContain('Kept 40 line');
        expect(out.length).toBeLessThan(4_500);
        expect(out).toContain(`more in ${saved().path}`);
    });

    test('a missing section is created at the end; a section saying none reads sensibly', async () => {
        await save(base(RULES, '- Use postgres'));
        await save('## Goal\nShip the thing.\n\n## Decisions\n- Use postgres\n\n## Status\n- s\n');
        expect(saved().body).toContain(`## Constraints\n${MARKER}\n- Never push to main`);
        expect(saved().body.trimEnd().endsWith('- Timeout is 30s')).toBe(true);
        await save(base('none'));
        const b = saved().body;
        expect(b).not.toMatch(/\bnone\b/);
        expect(b).toContain(`## Constraints\n${MARKER}\n- Never push to main`);
    });

    test('three saves in a row that keep dropping the same line: one copy, one marker', async () => {
        await save(base(RULES));
        for (let i = 0; i < 3; i++) {
            await save(base('- Never push to main\n- Timeout is 30s'));
            expect(count(saved().body, '- No prod access')).toBe(1);
            expect(count(saved().body, MARKER)).toBe(1);
        }
    });

    test('Claude keeps the marker but drops the line: still one marker, one copy', async () => {
        await save(base(RULES));
        await save(base('- Never push to main\n- Timeout is 30s'));
        await save(base(`- Never push to main\n- Timeout is 30s\n${MARKER}`));
        expect(count(saved().body, MARKER)).toBe(1);
        expect(count(saved().body, '- No prod access')).toBe(1);
    });

    test('kept lines are ordinary rules afterwards: a rewrite that keeps them leaves them alone', async () => {
        await save(base(RULES));
        await save(base('- Never push to main\n- Timeout is 30s'));
        const { out } = await save(base('- Never push to main\n- Timeout is 30s\n- No prod access'));
        expect(count(saved().body, MARKER)).toBe(0);
        expect(out).not.toContain('Kept ');
    });

    test('--drop lets one line go and keeps every other missing line (the live three-step case)', async () => {
        const rules = '- Uploads must finish under 30 seconds\n- Never retry on a 4xx response\n- No prod access\n- Timeout is 30s';
        await save(base(rules));
        // the user withdrew the upload rule; a short draft leaves out several rules
        const draft = base('- Timeout is 30s');
        const { out, code } = await save(draft, ['--drop', '30 seconds']);
        expect(code).toBeUndefined();
        expect(saved().body).not.toContain('Uploads must finish');
        expect(saved().body).toContain('- Never retry on a 4xx response');
        expect(saved().body).toContain('- No prod access');
        expect(out).toContain('Kept 2 line(s)');
        expect(out).toContain('Let go, as asked');
        expect(out).toContain('[Constraints] Uploads must finish under 30 seconds');
        expect(saved().frontmatter.dropped_lines).toEqual(['Uploads must finish under 30 seconds']);
        // the next plain save does not bring it back
        await save(draft);
        expect(saved().body).not.toContain('Uploads must finish');
        expect(saved().frontmatter.dropped_lines).toBeUndefined();
        expect(saved().body).toContain('- No prod access');
    });

    test('two --drop flags, in both spellings, let two lines go', async () => {
        await save(base('- Uploads must finish under 30 seconds\n- Never retry on a 4xx response\n- No prod access'));
        const { out } = await save(base('- Keep me'), ['--drop', '30 seconds', '--drop=4xx response']);
        expect(saved().body).not.toContain('Uploads must');
        expect(saved().body).not.toContain('4xx');
        expect(saved().body).toContain('- No prod access');
        expect(saved().frontmatter.dropped_lines).toHaveLength(2);
        expect(out).toContain('Kept 1 line(s)');
    });

    test('an ambiguous --drop, or one that matches nothing, drops nothing and says which lines it could mean', async () => {
        await save(base('- Uploads must finish under 30 seconds\n- Retry uploads three times\n- No prod access'));
        const amb = await save(base('- Keep me'), ['--drop', 'uploads']);
        expect(amb.out).toContain('matches 2 lines');
        expect(amb.out).toContain('Retry uploads three times');
        expect(saved().body).toContain('Uploads must finish under 30 seconds');
        expect(saved().frontmatter.dropped_lines).toBeUndefined();
        const none = await save(base('- Keep me'), ['--drop', 'zebra']);
        expect(none.out).toContain('matches none of the kept lines');
        expect(saved().body).toContain('- No prod access');
    });

    test('--drop words that match a line still in the body say it has to be removed there', async () => {
        await save(base(RULES));
        const { out } = await save(base('- No prod access\n- Timeout is 30s'), ['--drop', 'timeout is 30s']);
        expect(out).toContain('still in the body');
        expect(saved().body).toContain('- Timeout is 30s');
    });

    test('--dropped-ok no longer exists: it is just an unknown flag and the lines are kept', async () => {
        await save(base(RULES));
        await save(base('- Never push to main\n- Timeout is 30s'), ['--dropped-ok']);
        expect(saved().body).toContain('- No prod access');
    });

    test('list shows that something was dropped', async () => {
        await save(base(RULES));
        await save(base('- Never push to main\n- Timeout is 30s'), ['--drop', 'prod access']);
        expect(captureStdout(() => verbList(parseArgs(['list']), CWD, cfg))).toContain('dropped(1)');
    });

    test('dropped lines are recorded in full and survive the frontmatter, quotes, colons and hashes included', async () => {
        const odd = 'Use "quoted" values, a: colon, # hash, {braces} and \'single\' quotes';
        const whole = '"A fully quoted rule about retries"';
        await save(base(`- ${odd}\n- ${whole}\n- Keep`));
        await save(base('- Keep'), ['--drop', 'colon hash braces', '--drop', 'fully quoted rule']);
        expect(saved().frontmatter.dropped_lines).toEqual([odd, whole]);
        expect(listActive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.dropped_lines).toEqual([odd, whole]);
    });

    test('the goal lock still refuses, and --goal-changed skips the check', async () => {
        await save(base(RULES));
        const refused = await save(base('- Never push to main', '- Use postgres', 'A different goal.'));
        expect(refused.code).toBe(2);
        expect(refused.out).toContain('Goal differs');
        expect(refused.out).not.toContain('--drop');
        expect(active()).toHaveLength(1);
        const { code } = await save(base('- Something else', '- Other', 'A new goal.'), ['--goal-changed']);
        expect(code).toBeUndefined();
        expect(saved().body).not.toContain(MARKER);
    });

    test('with the plugin option off, save stores the body byte for byte and prints what it always did', async () => {
        await save(base(RULES), [], off);
        const mine = base('- Never push to main');
        const { out, code } = await save(mine, [], off);
        expect(code).toBeUndefined();
        expect(saved().body).toBe(mine.trim());
        expect(saved().body).not.toContain(MARKER);
        expect(saved().frontmatter.dropped_lines).toBeUndefined();
        expect(out.replace(/Saved checkpoint: .*\n/, 'Saved checkpoint: X\n')).toBe('Saved checkpoint: X\nSuperseded 1 earlier active checkpoint(s) → archive/\n');
        // the same save with no earlier checkpoint to compare with gives the same stored text
        const mine2 = base('- Never push to main', '- Use postgres', 'A fresh lane goal.');
        fs.rmSync(path.join(CWD, CHECKPOINT_DIR), { recursive: true, force: true });
        await save(mine2, [], off);
        const offBody = saved().body;
        fs.rmSync(path.join(CWD, CHECKPOINT_DIR), { recursive: true, force: true });
        await save(mine2);
        expect(saved().body).toBe(offBody);
    });

    test('--drop while the check is off saves as normal and says the check is off in one line', async () => {
        await save(base(RULES), [], off);
        const { out, code } = await save(base('- Never push to main'), ['--drop', 'prod access'], off);
        expect(code).toBeUndefined();
        expect(saved().body).toBe(base('- Never push to main').trim());
        expect(saved().frontmatter.dropped_lines).toBeUndefined();
        const extra = out.split('\n').filter(l => /off/.test(l));
        expect(extra).toHaveLength(1);
        expect(extra[0]).toContain('Keep rules and decisions');
        expect(out).not.toContain('matches');
    });

    test('on, off, then on again in one lane: each save compares with the newest checkpoint', async () => {
        await save(base(RULES));
        await save(base('- Never push to main\n- Timeout is 30s'));
        expect(saved().body).toContain(`${MARKER}\n- No prod access`);
        // off: stored as sent, the earlier checkpoint with its marker stays readable and untouched
        const sent = base('- Never push to main');
        await save(sent, [], off);
        expect(saved().body).toBe(sent.trim());
        const archived = listArchive(CWD, CHECKPOINT_DIR).find(c => c.body.includes(MARKER));
        expect(archived?.body).toContain(`${MARKER}\n- No prod access`);
        // on again: compared with the newest (the off save), so nothing from earlier comes back
        const { out } = await save(sent);
        expect(saved().body).toBe(sent.trim());
        expect(out).not.toContain('Kept ');
        // and a new omission is kept again
        await save(base('- Something else entirely'));
        expect(saved().body).toContain('- Never push to main');
    });

    describe('labels', () => {
        const groups = (rej: string, chosen: string) =>
            `Chosen by the user:\n${chosen}\n\nRejected, do not retry:\n${rej}\n\n- Never do any of these:\n  - edit the production config\n  - delete the audit log`;
        const GROUPS = groups('- one giant index\n- in-place upgrade', '- Use postgres\n- Use k6');

        test('a missing line comes back with its label, and the printed list, dropped_lines and the file all show it', async () => {
            await save(base('- plain rule', GROUPS));
            const { out } = await save(base('- plain rule', groups('- in-place upgrade', '- Use postgres\n- Use k6').replace('  - edit the production config\n', '')));
            expect(saved().body).toContain(`${MARKER}\n- [under "Rejected, do not retry:"] one giant index`);
            expect(saved().body).toContain('- [under "Never do any of these:"] edit the production config');
            expect(out).toContain('[Decisions] Rejected, do not retry: → one giant index');
            expect(out).toContain('[Decisions] Never do any of these: → edit the production config');
            await save(base('- plain rule', 'none'), ['--drop', 'one giant index']);
            expect(saved().frontmatter.dropped_lines).toEqual(['Rejected, do not retry: → one giant index']);
        });

        test('three saves in a row: the prefix is not stacked and nothing doubles', async () => {
            await save(base('- plain rule', GROUPS));
            const stripped = base('- plain rule', 'none');
            for (let i = 0; i < 3; i++) {
                await save(stripped);
                expect(count(saved().body, '[under')).toBe(6);
                expect(count(saved().body, 'one giant index')).toBe(1);
                expect(count(saved().body, MARKER)).toBe(1);
            }
        });

        test('a rule moved to the opposite label is listed as changed', async () => {
            await save(base('- plain rule', 'Rejected, do not retry:\n- caching in redis'));
            const { out } = await save(base('- plain rule', 'Chosen by the user:\n- caching in redis'));
            expect(out).toContain('Rejected, do not retry: → caching in redis ⇒ Chosen by the user: → caching in redis');
            expect(saved().body).not.toContain(MARKER);
        });

        test('a Decisions section with groups, rewritten from the 8,000-character view, comes back with every line under its label', async () => {
            const grp = (name: string, n: number) => `${name}:\n${Array.from({ length: n }, (_, i) => `- ${name.split(/[ ,]/)[0]} item ${i}: use option ${i} for component ${i} because of constraint number ${i}`).join('\n')}`;
            const decisions = ['Chosen by the user', 'Changed by me', 'Rejected, do not retry'].map(g => grp(g, 40)).join('\n\n');
            await save(base(RULES, decisions, 'Ship the thing.', Array.from({ length: 150 }, (_, i) => `- done ${i} ${'q'.repeat(40)}`).join('\n')));
            const view = budgetMarkdown(saved().body, 8_000).text;
            expect(view).not.toContain('Rejected item 39');
            await save(view);
            for (const g of ['Chosen', 'Changed', 'Rejected']) {
                for (let i = 0; i < 40; i++) {
                    const line = saved().body.split('\n').find(l => l.includes(`${g} item ${i}:`))!;
                    if (line === undefined) throw new Error(`missing ${g} item ${i}`);
                    const label = g === 'Chosen' ? 'Chosen by the user' : g === 'Changed' ? 'Changed by me' : 'Rejected, do not retry';
                    // either it is in its group (the label line is above it, no blank line between) or it carries the prefix
                    const idx = saved().body.split('\n').indexOf(line);
                    const above = saved().body.split('\n').slice(0, idx).reverse().find(l => l.endsWith(':') || l.startsWith('- [under') === false && false);
                    expect(line.includes(`[under "${label}:"]`) || above === `${label}:`).toBe(true);
                }
            }
        });
    });

    test('--goal-changed with the same goal does not turn the check off', async () => {
        await save(base(RULES));
        await save(base('- Never push to main\n- Timeout is 30s'), ['--goal-changed']);
        expect(saved().body).toContain('- No prod access');
        expect(saved().frontmatter.goal_changed).toBeUndefined();
    });

    test('the kept lines are at the start of the section and visible in the 8,000-character view', async () => {
        const decisions = Array.from({ length: 150 }, (_, i) => `- Decision ${i}: use option ${i} for component ${i} because of constraint number ${i}`).join('\n');
        await save(base(RULES, `- Use postgres\n${decisions}`));
        await save(base('- Never push to main\n- Timeout is 30s', `- Use postgres\n${decisions}`, 'Ship the thing.', Array.from({ length: 200 }, (_, i) => `- done ${i} ${'z'.repeat(40)}`).join('\n')));
        const view = budgetMarkdown(saved().body, 8_000).text;
        expect(view).toContain(`${MARKER}\n- No prod access`);
        expect(saved().body.indexOf('- No prod access')).toBeLessThan(saved().body.indexOf('- Never push to main'));
    });

    test('a Decisions section rewritten from the 8,000-character view comes back whole', async () => {
        const decisions = Array.from({ length: 100 }, (_, i) => `- Decision ${i}: use option ${i} for component ${i} because of constraint number ${i}`).join('\n');
        await save(base(RULES, decisions, 'Ship the thing.', Array.from({ length: 200 }, (_, i) => `- done step ${i} ${'x'.repeat(40)}`).join('\n')));
        const view = budgetMarkdown(saved().body, 8_000).text;
        expect(view.length).toBeLessThanOrEqual(8_000);
        expect(view).not.toContain('Decision 99');
        await save(view);
        for (let i = 0; i < 100; i++) expect(saved().body).toContain(`- Decision ${i}: use option ${i} for component ${i} because of constraint number ${i}`);
        for (const r of RULES.split('\n')) expect(saved().body).toContain(r);
    });

    test('a kept body far over the resume budget still shows the kept lines in the normal view', async () => {
        await save(base(RULES, '- Use postgres', 'Ship the thing.', Array.from({ length: 800 }, (_, i) => `- done step ${i} ${'y'.repeat(60)}`).join('\n')));
        await save(base('- Never push to main\n- Timeout is 30s', '- Use postgres', 'Ship the thing.', Array.from({ length: 800 }, (_, i) => `- done step ${i} ${'y'.repeat(60)}`).join('\n')));
        expect(saved().body.length).toBeGreaterThan(cfg.checkpoint.resume_budget_chars);
        const out = captureStdout(() => verbPeek(parseArgs(['peek', 'lane']), CWD, cfg));
        expect(out).toContain('- No prod access');
        expect(out).toContain(MARKER);
    });
});

describe('parseArgs: repeatable --drop', () => {
    test('collects every --drop in both spellings, in order; flags keeps the last', () => {
        const a = parseArgs(['save', '--drop', 'one two', '--name', 'x', '--drop=three four', '--drop', 'five']);
        expect(a.drops).toEqual(['one two', 'three four', 'five']);
        expect(a.flags.drop).toBe('five');
        expect(a.flags.name).toBe('x');
    });

    test('a --drop without words is an empty argument; no --drop gives an empty list', () => {
        expect(parseArgs(['save', '--drop']).drops).toEqual(['']);
        expect(parseArgs(['save', '--drop', '--name', 'x']).drops).toEqual(['']);
        expect(parseArgs(['save', '--name', 'x']).drops).toEqual([]);
    });
});
