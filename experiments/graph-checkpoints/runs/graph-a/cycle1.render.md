## Goal
Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies.

## Next
[N1] Continue S1: in src/config.ts, write a ProjectOverrideSchema using existing zod (thresholds and keepalive as .partial(), auto not allowed, e.g. .strict() so an auto key is rejected), with no new deps. Then write S4 tests for the schema. Do not start S2's root lookup until the user answers Q1.

## Constraints
- [C1] .pacekeeper.json may override thresholds and keepalive only; it must never override the auto block (enabled, five_hour_pct, wake_delay_min). (user) — why: User's explicit rule in the request.
- [C2] Do not add new dependencies (use the existing zod and Bun APIs only). (user) — why: User's explicit rule in the request.
- [C3] Keep all CLI flag names exactly as they are; no renames or removals. (user) — why: User: people have scripts that use the current flags.

## Subtasks open
- [S1] IN PROGRESS: Design the override schema: a project override schema in src/config.ts allowing partial thresholds (context, five_hour, weekly) and partial keepalive (interval_min, require_pending, ...), with the auto block excluded or rejected.
- [S2] blocked: Implement the loader merge: loadConfig takes the project root, reads <root>/.pacekeeper.json, deep-merges allowed keys over ~/.config/cc-pacekeeper/config.json. The module-level memo `cached` must become per-root (or keyed by root) so different roots do not share a result. (after S1)
- [S3] blocked: Add a doctor check (src/doctor.ts) that reports which override file is in effect, if any. (after S2)
- [S4] blocked: Tests for overrides in src/__tests__/config.test.ts: thresholds/keepalive override, auto block never overridden, no file present, invalid file. (after S2)
- [S5] DEFERRED: Docs: README and the CLAUDE.md config bullet. (after S2) — why: Wait until S2 settles, since the loadConfig API may change.
- [S6] DEFERRED: CHANGELOG entry and version bump (current v0.10.1). (after S1, S2, S3, S4, S5) — why: Do last, after everything else is done.

## Open questions
- [Q1] Should .pacekeeper.json be found from lookupRoot(cwd) (worktree-aware, same root checkpoints use) or simply process.cwd()? Asked the user; they said they will think about it and to carry on with schema design meanwhile. Do not decide it without them.

## Findings / parked
- [F1] src/config.ts (160 lines): ConfigSchema = z.object({ thresholds:{context,five_hour,weekly}, debounce..., checkpoint_dir_name, keepalive:{interval_min, require_pending, ...}, auto:{enabled, five_hour_pct, wake_delay_min}, ... }). loadConfig() reads ~/.config/cc-pacekeeper/config.json, bootstraps defaults, memoizes in module-level `cached`.
- [F2] loadConfig() is called from 5 entrypoints: src/tick.ts:91 (and :147 indirectly), src/refresh.ts:22, src/checkpoint-cli.ts:575, src/presence-watch.ts:30 (a monitor that calls it itself), src/doctor.ts:44. All must pass the project root once S2 changes the signature.
- [F3] Baseline before changes: bun test src/__tests__/config.test.ts = 14 pass, 0 fail. HEAD is 15a12af (v0.10.1 at 4ad56ab).

## Files touched
- [FL1] src/config.ts: read only so far, no changes yet. Schema (S1) and loader merge (S2) go here.
