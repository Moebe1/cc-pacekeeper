## Goal
> "Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

Scope: config loader in src/config.ts plus doctor/tests/docs/changelog; no new deps, CLI flag names unchanged.

## Status
- User constraint (verbatim): "Also please keep the CLI flag names exactly as they are, people have scripts."
- Read src/config.ts (160 lines). ConfigSchema = z.object({ thresholds: {context, five_hour, weekly}, debounce..., checkpoint_dir_name, keepalive: {interval_min, require_pending, ...}, auto: {enabled, five_hour_pct, wake_delay_min}, ... }). loadConfig() reads ~/.config/cc-pacekeeper/config.json, bootstraps defaults, and memoizes the result in a module-level variable `cached`.
- Baseline tests: `bun test src/__tests__/config.test.ts` → 14 pass, 0 fail.
- Repo HEAD: 15a12af (Merge PR #1), on top of 4ad56ab (v0.10.1) and 7d27b27 (feat: keepalive stays off...).
- Found loadConfig() call sites (5 entrypoints): src/tick.ts:91, src/tick.ts:147 (indirect), src/refresh.ts:22, src/checkpoint-cli.ts:575, src/presence-watch.ts:30, src/doctor.ts:44. presence-watch.ts is a monitor and calls loadConfig() itself.
- Plan agreed (subtasks):
  - S1 design the override schema
  - S2 implement the loader merge (loadConfig takes the project root)
  - S3 add a doctor check that reports which override file is in effect
  - S4 tests for overrides
  - S5 docs: README and CLAUDE.md config bullet (only after S2 settles, since the API may change)
  - S6 CHANGELOG + version bump (last, after everything else)
- Nothing written to disk yet; no code changes made.

## In flight
S1: designing the override schema for .pacekeeper.json. It may override `thresholds` and `keepalive` only; the `auto` block must never be overridable (reject or ignore it). No new dependencies (use the existing zod). User said to carry on with schema design while they decide Q1.

## Next
1. Finish S1: define a project-override schema (partial thresholds + partial keepalive, auto excluded) in src/config.ts.
2. S2: loadConfig takes the project root and deep-merges the override over the ~/.config result. Account for the module-level `cached` memo (cache must be keyed by root or otherwise not leak across roots) and update all call sites listed in Status, including presence-watch.ts. How the root is found depends on Q1; do not finalize root discovery until the user answers.
3. Then S3, S4, S5, S6 in that order. Keep CLI flag names exactly as they are.

## Open questions
- Q1 (asked, user said "let me think about that"): should .pacekeeper.json be found from lookupRoot(cwd) (worktree-aware, the same root checkpoints use) or simply process.cwd()? Blocks root discovery in S2.

## References
- src/config.ts (ConfigSchema, loadConfig, `cached`)
- src/__tests__/config.test.ts (14 passing baseline)
- loadConfig call sites: src/tick.ts:91, src/tick.ts:147, src/refresh.ts:22, src/checkpoint-cli.ts:575, src/presence-watch.ts:30, src/doctor.ts:44
- lookupRoot(cwd) (worktree-aware root used by checkpoints)
- ~/.config/cc-pacekeeper/config.json (global config)
- HEAD 15a12af (v0.10.1 = 4ad56ab)
