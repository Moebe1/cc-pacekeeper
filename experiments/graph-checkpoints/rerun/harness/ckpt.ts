// Simulated `pacekeeper-checkpoint` for the rerun (Mo chose: no package install).
// The real CLI (src/checkpoint-cli.ts) imports config.ts, which needs zod. This
// file instead imports the REAL src/checkpoint.ts (copied unchanged from
// upstream e32f7b5 into ./real/, no dependencies) for lanes, the goal anchor,
// saveCheckpoint (frontmatter + same-lane supersede) and archiveCheckpoint, and
// copies the save/resume logic of checkpoint-cli.ts (verbSave goal lock,
// printOrientation, verbResume archive) line for line.
// Differences from the real CLI, all listed in the report:
//  - config is the shipped default (checkpoint_dir_name .claude-checkpoints,
//    stale_after_days 14) instead of ~/.config/cc-pacekeeper/config.json;
//  - no meters in frontmatter (no live transcript or usage cache), no session id,
//    no worktree provenance, no wake fields;
//  - project root is --cwd as given (no transcript-based anchoring);
//  - only save, resume, peek and list exist.
import * as fs from 'fs';
import * as path from 'path';
import { archiveCheckpoint, goalSection, laneGoalAnchor, laneOf, listActive, normalizeGoal, resolveLaneName, saveCheckpoint, type Checkpoint } from './real/checkpoint';

const CFG = { checkpoint_dir_name: '.claude-checkpoints', stale_after_days: 14 };
const argv = process.argv.slice(2);
const verb = argv[0];
const flags: Record<string, string | true> = {}; const pos: string[] = [];
for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) { const k = a.slice(2); const nx = argv[i + 1]; if (nx !== undefined && !nx.startsWith('--')) { flags[k] = nx; i++; } else flags[k] = true; }
    else pos.push(a);
}
const cwd = typeof flags.cwd === 'string' ? flags.cwd : process.cwd();
const indent = (t: string) => t.split('\n').map(l => `    ${l}`).join('\n');

function printOrientation(ckpt: Checkpoint): void {
    process.stdout.write('=== Checkpoint orientation ===\n');
    process.stdout.write(`File: ${ckpt.path}\n`);
    process.stdout.write(`Lane: ${laneOf(ckpt.frontmatter)}\n`);
    process.stdout.write(`Created: ${ckpt.frontmatter.created_at}\n`);
    if (ckpt.frontmatter.git_branch) process.stdout.write(`Git: ${ckpt.frontmatter.git_branch} @ ${ckpt.frontmatter.git_head ?? '?'}\n`);
    process.stdout.write('\n');
    process.stdout.write(ckpt.body + '\n');
    process.stdout.write('\n=== End checkpoint ===\n');
}

if (verb === 'save') {
    const body = typeof flags['body-file'] === 'string' ? fs.readFileSync(flags['body-file'] as string, 'utf8') : (typeof flags.body === 'string' ? flags.body : '');
    if (body.trim() === '') {
        // buildSavePrompt copied verbatim from upstream checkpoint-cli.ts:77-101
        const tpl = [
            '## Goal',
            '<the user\'s request in their own words, quoted verbatim; on later saves in this lane copy the lane goal verbatim — progress goes under Status>',
            '',
            '## Status',
            '<where we are in the plan; bullet list of completed steps>',
            '',
            '## In flight',
            '<the exact step interrupted, with enough detail for fresh-session resume>',
            '',
            '## Next',
            '<the next concrete step>',
            '',
            '## Open questions',
            '<anything blocked on user input; or "none">',
            '',
            '## References',
            '- <plan/PR/issue/related-file>'
        ].join('\n');
        process.stdout.write(tpl);
        process.stderr.write(`\nFill in the template above and re-invoke with --body or via the /cc-pacekeeper:checkpoint skill in cwd ${cwd}.\n`);
        process.exit(2);
    }
    const name = typeof flags.name === 'string' ? flags.name : undefined;
    const lane = resolveLaneName(name, cwd);
    const anchor = laneGoalAnchor(cwd, CFG.checkpoint_dir_name, lane, CFG.stale_after_days);
    const newGoal = goalSection(body);
    const anchorGoal = anchor ? goalSection(anchor.body) : null;
    const goalChanged = anchorGoal !== null && newGoal !== null && normalizeGoal(anchorGoal) !== normalizeGoal(newGoal);
    if (goalChanged && flags['goal-changed'] === undefined) {
        process.stdout.write([
            `Goal differs from lane "${lane}"'s current goal — nothing saved.`,
            `Lane goal (${path.basename(anchor!.path)}, ${anchor!.frontmatter.status}):`,
            indent(anchorGoal!), 'This save\'s goal:', indent(newGoal!),
            'If the user changed the goal this session, re-run with --goal-changed. Otherwise copy the lane goal verbatim into ## Goal and put what changed under ## Status.', ''
        ].join('\n'));
        process.exit(2);
    }
    const trigger = typeof flags.trigger === 'string' ? flags.trigger : 'user_invoked';
    const { path: written, supersededPaths } = saveCheckpoint({
        cwd, checkpointDirName: CFG.checkpoint_dir_name,
        frontmatter: { name, trigger, project_root: cwd, ...(goalChanged ? { goal_changed: true } : {}) } as never,
        body
    });
    process.stdout.write(`Saved checkpoint: ${written}\n`);
    if (supersededPaths.length > 0) process.stdout.write(`Superseded ${supersededPaths.length} earlier active checkpoint(s) → archive/\n`);
} else if (verb === 'resume' || verb === 'peek') {
    const active = listActive(cwd, CFG.checkpoint_dir_name);
    if (active.length === 0) { process.stdout.write('No active checkpoints.\n'); process.exit(0); }
    const ckpt = active[0]!;
    printOrientation(ckpt);
    if (verb === 'resume') {
        const moved = archiveCheckpoint(ckpt, 'resumed', cwd, CFG.checkpoint_dir_name, { resumed_at: new Date().toISOString() });
        if (moved) process.stdout.write(`\nCheckpoint marked resumed and moved to: ${moved}\n`);
    }
} else if (verb === 'list') {
    for (const [i, c] of listActive(cwd, CFG.checkpoint_dir_name).entries()) process.stdout.write(`[${i + 1}] ${laneOf(c.frontmatter)} ${path.basename(c.path)}\n`);
} else { process.stdout.write('usage: save --body-file F --cwd DIR [--goal-changed] | resume --cwd DIR | peek --cwd DIR | list --cwd DIR\n'); process.exit(2); }
