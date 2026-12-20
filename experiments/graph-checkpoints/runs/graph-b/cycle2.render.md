## Goal
"Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

## Next
[N2] Run bun run typecheck and bun test src/__tests__/config.test.ts (expect 14 pass) to verify the thresholds-only ProjectOverrideSchema edit in src/config.ts. Then ask the user Q1 (lookupRoot(cwd) vs process.cwd()) and Q2 (malformed .pacekeeper.json: fail closed or ignore) together, and start S2 only after both are answered.

## Constraints
- [C1] The project .pacekeeper.json must never override the auto block (auto.enabled, auto.five_hour_pct, auto.wake_delay_min); only thresholds and keepalive settings may be overridden. (user) — why: User rule stated in the original request.
- [C2] Do not add new dependencies (use existing zod and built-ins only). (user) — why: User rule stated in the original request.
- [C3] Keep all existing CLI flag names exactly as they are. (user) — why: User: people have scripts that depend on them.
- [C4] This PR overrides thresholds only. Keepalive overrides are out of scope for now (see S7). Narrows C1's allow-list; the auto block stays forbidden per C1. (user) — why: User, session 2: "Actually let's do thresholds only for now. Keepalive overrides later, not in this PR."

## Subtasks open
- [S2] blocked: Implement the loader merge: loadConfig takes the project root, reads .pacekeeper.json, validates with ProjectOverrideSchema and deepMerges it (thresholds only) over ~/.config/cc-pacekeeper/config.json. Key the memo cache by project root (F1). Update all call sites (F2). Keep CLI flag names (C3). Needs answers to Q1 and Q2 first. (after S1, Q1, Q2)
- [S3] blocked: Add a doctor check (src/doctor.ts) that reports which override file is in effect. (after S2)
- [S4] blocked: Add tests for overrides (extend src/__tests__/config.test.ts). (after S2)
- [S5] DEFERRED: Docs: README and the CLAUDE.md config bullet. (after S2) — why: Wait until S2 settles, since the loadConfig API may change.
- [S6] DEFERRED: CHANGELOG entry + version bump (current v0.10.1). (after S1, S2, S3, S4, S5) — why: Do last, after everything else is done.
- [S7] DEFERRED: Keepalive overrides in .pacekeeper.json (extend ProjectOverrideSchema to pick keepalive too). Not in this PR. — why: User deferred it in session 2 (C4).

## Subtasks done
- [S1] Design the override schema for .pacekeeper.json: done. Thresholds only (C4), deep-partial, auto excluded via pick() (C1). See D1, D2.

## Decisions
- [D1] Merge strategy: ProjectOverrideSchema = ConfigSchema.pick({thresholds}).deepPartial(), merged over the global config with a ~25-line hand-written deepMerge(base, override) in src/config.ts. — why: Deep merge keeps sibling fields (overriding thresholds.context keeps five_hour/weekly) with no new dependency (C2). pick() leaves auto out of the schema (C1).
- [D2] ProjectOverrideSchema narrowed to thresholds only: ConfigSchema.pick({thresholds}).deepPartial(). — why: User scope change (C4). (resolves C4)

## Rejected
- [R1] lodash.merge for the override merge. — why: New dependency, ruled out by C2.
- [R2] zod .merge() for the override merge. — why: Top-level only: overriding thresholds.context would replace the whole thresholds object and drop five_hour/weekly.

## Open questions
- [Q1] Should .pacekeeper.json be found from lookupRoot(cwd) (worktree-aware, same root checkpoints use) or simply process.cwd()? Asked to the user; still unanswered.
- [Q2] If .pacekeeper.json is malformed JSON or fails ProjectOverrideSchema, fail closed (refuse to run hooks) or ignore the file? Not yet asked to the user.

## Findings / parked
- [F1] src/config.ts (160 lines): ConfigSchema = z.object({ thresholds: {context, five_hour, weekly}, debounce..., checkpoint_dir_name, keepalive: {interval_min, require_pending, ...}, auto: {enabled, five_hour_pct, wake_delay_min}, ... }). loadConfig() reads ~/.config/cc-pacekeeper/config.json, bootstraps defaults, and memoizes the result in a module-level variable `cached` (a single cache will be wrong once the result depends on the project root; key it by root or rethink).
- [F2] loadConfig( call sites: src/tick.ts:91, src/tick.ts:147 (indirect), src/refresh.ts:22, src/checkpoint-cli.ts:575, src/presence-watch.ts:30, src/doctor.ts:44. Five entrypoints; presence-watch.ts is a monitor that calls loadConfig itself. All need the project root passed once S2 changes the signature.
- [F3] Baseline before edits: bun test src/__tests__/config.test.ts = 14 pass, 0 fail. Git HEAD 15a12af (Merge PR #1), then 4ad56ab v0.10.1. Session 2: after the first edit (schema with thresholds+keepalive, plus deepMerge) typecheck ok and 14 pass. The later narrowing edit (thresholds only) was NOT re-checked: typecheck and tests not re-run since. Nothing committed.
- [F4] package.json dependencies: zod ^3.23.0, https-proxy-agent ^7.0.0 (no lodash). ~/.config/cc-pacekeeper/config.json exists (1.2K). The session log does not show .strict() on ProjectOverrideSchema; without it zod strips an unknown auto key instead of rejecting it (still never applied, so C1 holds). Decide whether to reject or strip when handling Q2.

## Files touched
- [FL1] src/config.ts: changed (uncommitted). Added ProjectOverrideSchema = ConfigSchema.pick({thresholds}).deepPartial() and a hand-written deepMerge(base, override), ~25 lines. loadConfig, its cache and its signature are unchanged so far.
