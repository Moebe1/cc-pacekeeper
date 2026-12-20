// STUB (simulation): project root is --cwd as given; no transcript, no worktrees.
export function projectRootFromTranscript(_p: string): string | undefined { return undefined; }
export function transcriptPathForSession(_id: string): string | undefined { return undefined; }
export function worktreeInfo(_d: string): any { return undefined; }
export function resolveProjectRoot(o: { cwdFlag?: string; processCwd: string }): string { return o.cwdFlag ?? o.processCwd; }
