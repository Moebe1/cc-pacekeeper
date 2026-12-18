// Simulated SessionStart(source: "clear") injection of the hybrid branch.
// buildPostClearContext, POST_COMPACT_BODY_CAP and agoLabel are copied verbatim
// from the hybrid branch's src/tick.ts (0941935, lines 883-893 and 949-990);
// formatHandoffLines returns [] because there are no handoffs here.
// Difference from the real hook: the real SessionStart block may add other
// lines (onboarding, meters); only the checkpoint part is produced here, and
// it is printed as plain text instead of hook JSON.
import { laneOf, listActive, resolveLaneName } from './checkpoint';
import { checkpointView } from './checkpoint-graph';
const listHandoffs = (..._a: any[]): any[] => [];
const formatHandoffLines = (_h: any[], _d: string): string[] => [];
export const POST_COMPACT_BODY_CAP = 8000;
function agoLabel(createdAt: string, nowMs: number): string {
    const t = Date.parse(createdAt);
    if (!Number.isFinite(t)) return '';
    const mins = Math.max(0, Math.round((nowMs - t) / 60_000));
    if (mins < 60) return `${mins}m ago`;
    const h = Math.floor(mins / 60);
    return `${h}h${mins % 60 > 0 ? `${(mins % 60).toString().padStart(2, '0')}m` : ''} ago`;
}

export function buildPostClearContext(
    cwd: string,
    checkpointDirName: string,
    sessionDir: string,
    nowMs: number = Date.now()
): string | null {
    const active = listActive(cwd, checkpointDirName);
    if (active.length === 0) return null;
    let lane: string;
    try { lane = resolveLaneName(undefined, sessionDir); } catch { lane = ''; }
    const ckpt = active.find(c => laneOf(c.frontmatter) === lane) ?? (active.length === 1 ? active[0]! : null);
    if (!ckpt) return null;
    const ckptLane = laneOf(ckpt.frontmatter);
    const handoffLines = formatHandoffLines(listHandoffs(cwd, checkpointDirName), checkpointDirName);
    const framing = 900;
    const cap = Math.max(1000, POST_COMPACT_BODY_CAP - framing - handoffLines.join('\n').length);
    const view = checkpointView(ckpt.body, cap);
    const relPath = ckpt.path.startsWith(cwd) ? ckpt.path.slice(cwd.length + 1) : ckpt.path;
    const others = active.length - 1;
    const pickUp = view.shortened
        ? `This view was shortened to fit. Run \`pacekeeper-checkpoint resume ${ckptLane} --session-id "$CLAUDE_CODE_SESSION_ID"\` now to read the fuller view and mark the checkpoint resumed.`
        : `Run \`pacekeeper-checkpoint resume ${ckptLane} --quiet --session-id "$CLAUDE_CODE_SESSION_ID"\` now to mark it resumed without printing it again.`;
    const lines = [
        `🔁 This session was just cleared. This is the active checkpoint for lane ${ckptLane} (${agoLabel(ckpt.frontmatter.created_at, nowMs)}, ${relPath}):`,
        '',
        view.text.replace(/\n+$/, ''),
        '',
        `${pickUp} Then continue from its "Next" unless the user asks for something else. If an item matters and is not shown here, \`pacekeeper-checkpoint show <id>\` or \`show --all\` prints it.`
    ];
    if (others > 0) lines.push('', `${others} other active lane(s) exist; \`pacekeeper-checkpoint list\` shows them.`);
    if (handoffLines.length > 0) lines.push('', ...handoffLines);
    return lines.join('\n');
}

const cwd = process.argv[2]!;
const out = buildPostClearContext(cwd, '.claude-checkpoints', cwd);
process.stdout.write(out ?? '');
