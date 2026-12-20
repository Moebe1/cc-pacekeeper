## Goal
> "Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

Scope: project-level `.pacekeeper.json` overrides `thresholds` and `keepalive` only; `auto` stays global-only.

## Status
- Additional user constraint (verbatim): "Also please keep the CLI flag names exactly as they are, people have scripts."
- Read `src/config.ts` (160 lines). `ConfigSchema = z.object({ thresholds: {context, five_hour, weekly}, debounce..., checkpoint_dir_name, keepalive: {interval_min, require_pending, ...}, auto: {enabled, five_hour_pct, wake_delay_min}, ... })`. `loadConfig()` reads `~/.config/cc-pacekeeper/config.json`, bootstraps defaults, and memoizes the result in a module-level variable `cached`.
- Baseline tests green: `bun test src/__tests__/config.test.ts` -> 14 pass, 0 fail.
- Repo HEAD: `15a12af` (Merge PR #1), on top of `4ad56ab` v0.10.1.
- `loadConfig(` call sites (5 entrypoints): `src/tick.ts:91` (and indirect at `src/tick.ts:147`), `src/refresh.ts:22`, `src/checkpoint-cli.ts:575`, `src/presence-watch.ts:30` (a monitor that calls it itself), `src/doctor.ts:44`.
- Plan (subtasks):
  - S1 design the override schema  <- in flight
  - S2 implement the loader merge (`loadConfig` takes the project root)
  - S3 add a doctor check that reports which override file is in effect
  - S4 tests for overrides
  - S5 docs: README and CLAUDE.md config bullet (only after S2 settles, API may change)
  - S6 CHANGELOG + version bump (last, after everything else)
- No code changes made yet.

## In flight
S1: designing the override schema. User said to carry on with the schema design while they think about Q1. Intended shape: a partial schema allowing only `thresholds` and `keepalive` (deep-partial), rejecting or ignoring `auto`, reusing the existing zod schemas in `src/config.ts` (zod is already a dependency; add nothing new).

## Next
1. Finish S1: define the override schema in `src/config.ts` (partial `thresholds` + `keepalive` only; decide reject vs. warn-and-ignore for an `auto` key and surface it in doctor).
2. S2: change `loadConfig` to accept a project root and merge overrides over the global config. Account for the module-level `cached` memo (cache must be keyed by root or otherwise not leak one project's overrides into another, e.g. in `presence-watch.ts`). Update all 5 call sites listed above. Do not rename any CLI flags.
3. Then S3, S4, S5, S6 in that order.

## Open questions
- Q1 (asked user, awaiting answer; blocks S2 root resolution): should `.pacekeeper.json` be found from `lookupRoot(cwd)` (worktree-aware, the same root checkpoints use) or simply `process.cwd()`? User: "let me think about that, carry on with the schema design for now."

## References
- `src/config.ts` (ConfigSchema, loadConfig, `cached` memo)
- Call sites: `src/tick.ts:91`, `src/tick.ts:147`, `src/refresh.ts:22`, `src/checkpoint-cli.ts:575`, `src/presence-watch.ts:30`, `src/doctor.ts:44`
- Tests: `src/__tests__/config.test.ts` (14 passing baseline)
- Global config path: `~/.config/cc-pacekeeper/config.json`
- Commits: `15a12af` (HEAD), `4ad56ab` (v0.10.1), `7d27b27`
- Docs to update later: README, CLAUDE.md config bullet, CHANGELOG
