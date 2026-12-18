import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { listActive, listArchive, saveCheckpoint } from '../checkpoint';
import { splitBody } from '../checkpoint-graph';
import { DEFAULT_CONFIG } from '../config';
import { parseArgs, verbPeek, verbResume, verbSave, verbShow } from '../checkpoint-cli';

const CHECKPOINT_DIR = '.claude-checkpoints';
const cfg = DEFAULT_CONFIG;

let CWD: string;

beforeEach(() => {
    CWD = path.join(os.tmpdir(), `cc-pacekeeper-graph-cli-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    fs.mkdirSync(CWD, { recursive: true });
    process.exitCode = 0;
});

afterEach(() => {
    try { fs.rmSync(CWD, { recursive: true, force: true }); } catch { /* ignore */ }
    process.exitCode = 0;
});

function capture(fn: () => void): string {
    const chunks: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => { chunks.push(String(chunk)); return true; }) as typeof process.stdout.write;
    try { fn(); } finally { process.stdout.write = original; }
    return chunks.join('');
}

/** Run a save; returns stdout and the exit code (undefined when unset). */
async function save(argv: string[]): Promise<{ out: string; code: number | undefined }> {
    // Bun ignores `process.exitCode = undefined`, so 0 is the "unset" sentinel.
    process.exitCode = 0;
    const chunks: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string) => { chunks.push(String(chunk)); return true; }) as typeof process.stdout.write;
    try {
        await verbSave(parseArgs(['save', ...argv]), CWD, cfg);
    } finally {
        process.stdout.write = original;
    }
    const code = process.exitCode === 0 ? undefined : process.exitCode as number;
    process.exitCode = 0;
    return { out: chunks.join(''), code };
}

function opsFile(ops: unknown): string {
    const p = path.join(CWD, `ops-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(p, JSON.stringify(ops));
    return p;
}

const FIRST = [
    { op: 'add', node: { id: 'GOAL', type: 'goal', text: 'Ship the billing export for the finance team' } },
    { op: 'add', node: { id: 'C1', type: 'constraint', text: 'No schema changes on prod tables' } },
    { op: 'add', node: { id: 'T1', type: 'task', text: 'Write the CSV writer', status: 'in_progress', where: 'src/export/csv.ts' } },
    { op: 'add', node: { id: 'Q1', type: 'question', text: 'Which bucket does finance read from?' } },
    { op: 'next', text: 'Finish the CSV writer header row', task: 'T1' }
];

describe('graph save (--ops-file)', () => {
    test('a first save builds the graph and prints its size', async () => {
        const r = await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        expect(r.code).toBeUndefined();
        expect(r.out).toContain('Saved checkpoint:');
        expect(r.out).toContain('Graph save 1: 5 items');
        const [c] = listActive(CWD, CHECKPOINT_DIR);
        const split = splitBody(c!.body);
        expect(split.graph).not.toBeNull();
        expect(split.view).toContain('Ship the billing export for the finance team');
        expect(split.view).toContain('No schema changes on prod tables');
    });

    test('inline --ops works the same as --ops-file', async () => {
        const r = await save(['--name', 'lane', '--ops', JSON.stringify({ ops: FIRST })]);
        expect(r.code).toBeUndefined();
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });

    test('a first save without a goal is refused and nothing is saved', async () => {
        const r = await save(['--name', 'lane', '--ops-file', opsFile([{ op: 'add', node: { id: 'T1', type: 'task', text: 'x' } }])]);
        expect(r.code).toBe(2);
        expect(r.out).toContain('Graph save refused — nothing saved');
        expect(r.out).toContain('no goal');
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
    });

    test('a bad edit refuses the whole save, so no other edit is lost or half-applied', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const before = listActive(CWD, CHECKPOINT_DIR)[0]!.body;
        const r = await save(['--name', 'lane', '--ops-file', opsFile([
            { op: 'set', id: 'T1', set: { status: 'done' } },
            { op: 'set', id: 'NOPE', set: { status: 'done' } }
        ])]);
        expect(r.code).toBe(2);
        expect(r.out).toContain('op 2:');
        const after = listActive(CWD, CHECKPOINT_DIR);
        expect(after).toHaveLength(1);
        expect(after[0]!.body).toBe(before);
    });

    test('a second save edits the lane graph and keeps what it does not mention', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const r = await save(['--name', 'lane', '--ops-file', opsFile([
            { op: 'set', id: 'T1', set: { status: 'done' } },
            { op: 'add', node: { id: 'T2', type: 'task', text: 'Add the S3 upload', status: 'in_progress' } },
            { op: 'link', from: 'T2', to: 'T1', type: 'depends_on' },
            { op: 'next', text: 'Start the multipart upload', task: 'T2' }
        ])]);
        expect(r.code).toBeUndefined();
        expect(r.out).toContain('Graph save 2: 6 items, 2 links');
        const active = listActive(CWD, CHECKPOINT_DIR);
        expect(active).toHaveLength(1);
        const g = splitBody(active[0]!.body).graph!;
        expect(g.nodes.find(n => n.id === 'C1')?.text).toBe('No schema changes on prod tables');
        expect(g.nodes.find(n => n.id === 'Q1')).toBeDefined();
        expect(g.nodes.find(n => n.id === 'T1')?.status).toBe('done');
        expect(g.nodes.find(n => n.id === 'T1')?.history).toEqual([{ cycle: 2, field: 'status', from: 'in_progress' }]);
        expect(listArchive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });

    test('the goal is locked; --goal-changed lets its text move and marks the frontmatter', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const change = [{ op: 'set', id: 'GOAL', set: { text: 'Ship billing and payroll exports' } }];
        const refused = await save(['--name', 'lane', '--ops-file', opsFile(change)]);
        expect(refused.code).toBe(2);
        expect(refused.out).toContain('goal is locked');
        const ok = await save(['--name', 'lane', '--goal-changed', '--ops-file', opsFile(change)]);
        expect(ok.code).toBeUndefined();
        expect(listActive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.goal_changed).toBe(true);
    });

    test('a graph save onto a markdown lane starts from its Goal and says what was not carried over', async () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' },
            body: '## Goal\nShip the billing export for the finance team\n\n## Status\n- csv done\n' });
        const r = await save(['--name', 'lane', '--ops-file', opsFile([
            { op: 'add', node: { id: 'T1', type: 'task', text: 'Add the S3 upload', status: 'in_progress' } },
            { op: 'next', text: 'Start the upload', task: 'T1' }
        ])]);
        expect(r.code).toBeUndefined();
        expect(r.out).toContain('was markdown');
        const g = splitBody(listActive(CWD, CHECKPOINT_DIR)[0]!.body).graph!;
        expect(g.nodes.find(n => n.type === 'goal')?.text).toBe('Ship the billing export for the finance team');
        expect(g.nodes.find(n => n.id === 'MD-SEED')).toBeDefined();
    });

    test('a markdown save onto a graph lane is allowed and says it replaces the graph', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const r = await save(['--name', 'lane', '--body', '## Goal\nShip the billing export for the finance team\n\n## Next\n1. x\n']);
        expect(r.code).toBeUndefined();
        expect(r.out).toContain('was a graph checkpoint');
        expect(splitBody(listActive(CWD, CHECKPOINT_DIR)[0]!.body).graph).toBeNull();
    });

    test('a markdown save with a different goal than the graph lane is still refused', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const r = await save(['--name', 'lane', '--body', '## Goal\nSomething else entirely\n']);
        expect(r.code).toBe(2);
        expect(r.out).toContain('Goal differs');
    });

    test('ops and a body together, or bad JSON, are refused', async () => {
        const both = await save(['--name', 'lane', '--ops', '[]', '--body', '## Goal\nx\n']);
        expect(both.code).toBe(2);
        expect(both.out).toContain('not both');
        const bad = await save(['--name', 'lane', '--ops', '{nope']);
        expect(bad.code).toBe(2);
        expect(bad.out).toContain('not valid JSON');
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
    });
});

describe('resume and peek', () => {
    test('parseArgs keeps the lane after --quiet', () => {
        const a = parseArgs(['resume', '--quiet', 'lane-b']);
        expect(a.flags.quiet).toBe(true);
        expect(a.positional).toEqual(['lane-b']);
    });

    test('resume --quiet archives exactly like resume but does not print the body', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: '## Goal\nSECRET-GOAL-TEXT\n' });
        const out = capture(() => verbResume(parseArgs(['resume', 'lane', '--quiet']), CWD, cfg));
        expect(out).not.toContain('SECRET-GOAL-TEXT');
        expect(out).toContain('--quiet');
        expect(out).toContain('marked resumed');
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(0);
        expect(listArchive(CWD, CHECKPOINT_DIR)[0]!.frontmatter.status).toBe('resumed');
    });

    test('a short markdown body prints unchanged', () => {
        const body = '## Goal\nShip it\n\n## Status\n- a\n- b\n\n## Next\n1. c\n';
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body });
        const out = capture(() => verbPeek(parseArgs(['peek']), CWD, cfg));
        expect(out).toContain(body.trimEnd());
        expect(out).not.toContain('Shortened');
    });

    test('a long markdown body is shortened to the budget and keeps Goal and Next', () => {
        const log = Array.from({ length: 2000 }, (_, i) => `- log line ${i} with some words to make it longer`).join('\n');
        const body = `## Goal\nShip it\n\n## Status\n${log}\n\n## Next\n1. NEXT-STEP\n`;
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body });
        const out = capture(() => verbResume(parseArgs(['resume']), CWD, cfg));
        expect(out).toContain('Ship it');
        expect(out).toContain('NEXT-STEP');
        expect(out).toContain('log line 1999');
        expect(out).not.toContain('log line 0 ');
        expect(out).toContain('Shortened to about 25000 characters');
        expect(out.length).toBeLessThan(cfg.checkpoint.resume_budget_chars + 2000);
    });

    test('a graph checkpoint resumes as its view, without the JSON', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const out = capture(() => verbResume(parseArgs(['resume', 'lane']), CWD, cfg));
        expect(out).toContain('Ship the billing export for the finance team');
        expect(out).toContain('Finish the CSV writer header row');
        expect(out).not.toContain('pacekeeper-graph v1');
        expect(out).not.toContain('"nodes"');
    });
});

describe('show', () => {
    test('bare show prints the view and does not archive', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const out = capture(() => verbShow(parseArgs(['show']), CWD, cfg));
        expect(out).toContain('Lane lane:');
        expect(out).toContain('Ship the billing export for the finance team');
        expect(listActive(CWD, CHECKPOINT_DIR)).toHaveLength(1);
    });

    test('show <id> prints one item; an unknown id suggests close ones', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        const one = capture(() => verbShow(parseArgs(['show', 'T1']), CWD, cfg));
        expect(one).toContain('Write the CSV writer');
        expect(one).toContain('src/export/csv.ts');
        process.exitCode = 0;
        const miss = capture(() => verbShow(parseArgs(['show', 'T9']), CWD, cfg));
        expect(miss).toContain('No item "T9"');
        expect(process.exitCode).toBe(1);
    });

    test('show still works after resume archived the checkpoint', async () => {
        await save(['--name', 'lane', '--ops-file', opsFile(FIRST)]);
        capture(() => verbResume(parseArgs(['resume', 'lane', '--quiet']), CWD, cfg));
        const out = capture(() => verbShow(parseArgs(['show', '--lane', 'lane']), CWD, cfg));
        expect(out).toContain('(resumed)');
        expect(out).toContain('Ship the billing export for the finance team');
    });

    test('show --all pages a long markdown checkpoint', () => {
        const log = Array.from({ length: 2000 }, (_, i) => `- log line ${i} with some words to make it longer`).join('\n');
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: `## Goal\nShip it\n\n## Status\n${log}\n` });
        const p1 = capture(() => verbShow(parseArgs(['show', '--all']), CWD, cfg));
        expect(p1).toMatch(/^Lane lane: .*\n\nPage 1 of \d+/);
        expect(p1).toContain('--page 2');
        const p2 = capture(() => verbShow(parseArgs(['show', '--all', '--page', '2']), CWD, cfg));
        expect(p2).toContain('Page 2 of');
    });

    test('show <id> on a markdown checkpoint says it has no ids', () => {
        saveCheckpoint({ cwd: CWD, checkpointDirName: CHECKPOINT_DIR, frontmatter: { name: 'lane' }, body: '## Goal\nx\n' });
        const out = capture(() => verbShow(parseArgs(['show', 'T1']), CWD, cfg));
        expect(out).toContain('is markdown');
        expect(process.exitCode).toBe(1);
    });
});
