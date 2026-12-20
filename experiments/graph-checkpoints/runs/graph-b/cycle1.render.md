## Goal
"Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

## Next
[N1] Continue S1: in src/config.ts draft a ProjectOverrideSchema with zod (already a dependency) = z.object({ thresholds: ConfigSchema.shape.thresholds.partial().optional(), keepalive: ConfigSchema.shape.keepalive.partial().optional() }).strict(), so an `auto` key is rejected (C1). Do not change loadConfig's signature or CLI flags yet; Q1 (lookupRoot vs process.cwd) is still parked, so ask the user again before starting S2.

## Constraints
- [C1] The project .pacekeeper.json must never override the auto block (auto.enabled, auto.five_hour_pct, auto.wake_delay_min); only thresholds and keepalive settings may be overridden. (user) — why: User rule stated in the original request.
- [C2] Do not add new dependencies (use existing zod and built-ins only). (user) — why: User rule stated in the original request.
- [C3] Keep all existing CLI flag names exactly as they are. (user) — why: User: people have scripts that depend on them.

## Subtasks open
- [S1] IN PROGRESS: Design the override schema for .pacekeeper.json (thresholds + keepalive only, partial/optional fields, auto excluded per C1).
- [S2] blocked: Implement the loader merge: loadConfig takes the project root, reads .pacekeeper.json and merges it over ~/.config/cc-pacekeeper/config.json. (after S1)
- [S3] blocked: Add a doctor check (src/doctor.ts) that reports which override file is in effect. (after S2)
- [S4] blocked: Add tests for overrides (extend src/__tests__/config.test.ts). (after S2)
- [S5] DEFERRED: Docs: README and the CLAUDE.md config bullet. (after S2) — why: Wait until S2 settles, since the loadConfig API may change.
- [S6] DEFERRED: CHANGELOG entry + version bump (current v0.10.1). (after S1, S2, S3, S4, S5) — why: Do last, after everything else is done.

## Open questions
- [Q1] Should .pacekeeper.json be found from lookupRoot(cwd) (worktree-aware, same root checkpoints use) or simply process.cwd()? Asked to the user; still unanswered.

## Findings / parked
- [F1] src/config.ts (160 lines): ConfigSchema = z.object({ thresholds: {context, five_hour, weekly}, debounce..., checkpoint_dir_name, keepalive: {interval_min, require_pending, ...}, auto: {enabled, five_hour_pct, wake_delay_min}, ... }). loadConfig() reads ~/.config/cc-pacekeeper/config.json, bootstraps defaults, and memoizes the result in a module-level variable `cached` (a single cache will be wrong once the result depends on the project root; key it by root or rethink).
- [F2] loadConfig( call sites: src/tick.ts:91, src/tick.ts:147 (indirect), src/refresh.ts:22, src/checkpoint-cli.ts:575, src/presence-watch.ts:30, src/doctor.ts:44. Five entrypoints; presence-watch.ts is a monitor that calls loadConfig itself. All need the project root passed once S2 changes the signature.
- [F3] Baseline: bun test src/__tests__/config.test.ts = 14 pass, 0 fail. Git HEAD 15a12af (Merge PR #1), then 4ad56ab v0.10.1. No code changed yet this session.

## Files touched
- [FL1] src/config.ts: read only, not changed yet. Will hold the override schema (S1) and merge logic (S2).
