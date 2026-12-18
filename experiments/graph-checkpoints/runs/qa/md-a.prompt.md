You are starting a fresh Claude Code session on the cc-pacekeeper repo. You remember nothing of earlier sessions. All you have is the checkpoint below, which you just resumed.

<checkpoint>
## Goal
> "Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

Scope: config loader in src/config.ts plus doctor/tests/docs/changelog; no new deps, CLI flag names unchanged.

## Status
- User constraint (verbatim): "Also please keep the CLI flag names exactly as they are, people have scripts."
- Scope change (session 2, user, verbatim): "Actually let's do thresholds only for now. Keepalive overrides later, not in this PR." So this PR overrides `thresholds` only. Keepalive overrides are deferred to S7 (not in this PR). The `auto` block stays never-overridable.
- Q1 RESOLVED (session 3, user, verbatim): "On Q1: use lookupRoot so worktrees share the same override as the main checkout." Decision: the override file is found via lookupRoot(cwd) (worktree-aware, same root checkpoints use), not process.cwd().
- Q2 RESOLVED (session 4, user, verbatim): "On Q2: ignore a bad file, but tell me in doctor, and log it." Decision: a malformed-JSON or schema-invalid .pacekeeper.json is ignored (global config used as-is), doctor shows a warning for it, and a crash-log.json entry is recorded. Session 5: tests for "malformed ignored", "schema-invalid ignored" and "doctor warn" pass. STILL NOT confirmed: that a crash-log.json entry is actually written (no test covers it).
- Q3 RESOLVED (session 5, user, verbatim): "Q3: no, refresh doesn't need overrides, leave it on the global config." Decision: src/refresh.ts:22 keeps loadConfig() with no root. Do not change it.
- Constraint (session 5, user, verbatim): "also allow overriding the context thresholds, but cap context critical at 95, never higher." Implemented: post-step clampContextCritical() after deepMerge clamps context critical to at most 95; test added. STILL NOT checked whether the clamp also applies with no override file (global config only). Note: session 6 docs already state "context critical capped at 95"; re-check that wording matches actual behaviour once confirmed.
- NEW (session 6, user, verbatim): "when it's ready, open the PR on my fork, not upstream." PR target is Mo's fork Moebe1/cc-pacekeeper, NOT leaflessbranch/cc-pacekeeper (upstream).
- B1 PARKED (session 4, user, verbatim): "note B1 but don't fix it now, separate PR some day." B1: newestSince() in src/checkpoint.ts sorts candidates by stamp; two checkpoints with the same created_at second sort nondeterministically. Do not fix in this PR.
- src/config.ts background: ConfigSchema = z.object({ thresholds: {context, five_hour, weekly}, debounce..., checkpoint_dir_name, keepalive: {interval_min, require_pending, ...}, auto: {enabled, five_hour_pct, wake_delay_min}, ... }). loadConfig() reads ~/.config/cc-pacekeeper/config.json and bootstraps defaults.
- Merge strategy (decided earlier): lodash.merge rejected (new dependency); zod .merge() rejected (top-level only: overriding thresholds.context would drop five_hour/weekly); chosen: ProjectOverrideSchema plus a ~25-line hand-written deepMerge(base, override), followed by clampContextCritical().
- S1 DONE: src/config.ts has `ProjectOverrideSchema = ConfigSchema.pick({thresholds}).deepPartial()` (thresholds only) and `deepMerge()`.
- S2 (loader merge + call sites), state (session 6 did NOT do the session-5 "Next" verification steps; they are still open):
  - src/config.ts: loadConfig(root?: string) reads `${root}/.pacekeeper.json` when root is given. Cache is a Map keyed by root ('' for global-only config), fixing the session-2 cross-root cache leak. Q2 ignore/error exposure for doctor in place.
  - src/tick.ts: 3 call sites pass lookupRootFor(cwd): SessionStart block (L147), Stop pending-work check (L421), keepalive pending check (L533). NOT confirmed whether the earlier-listed src/tick.ts:91 is one of these or still needs updating.
  - src/checkpoint-cli.ts:575 (session 4): main() passes resolveRoot(...) into loadConfig, narrowed with `?? undefined` to fix TS2345. NOT confirmed that resolveRoot(...) yields the same worktree-aware root as lookupRootFor(cwd) (Q1).
  - src/doctor.ts:44 and src/presence-watch.ts:30 (a monitor that calls loadConfig() itself): no edit recorded. Treat as NOT updated until checked with git diff. (The doctor "project override" check is a separate new entry in `checks`.)
  - src/refresh.ts:22: stays global-only (Q3).
- S3 DONE (session 5): src/doctor.ts has a new check "project override": ✓ none / ✓ <path> applied (keys) / ⚠ <path> ignored: <reason>.
- S4 DONE (session 5): src/__tests__/config-override.test.ts has 10 tests (apply, nested merge, memo per root, malformed ignored, schema-invalid ignored, auto block untouched, worktree shares root, doctor ok, doctor warn, context critical clamp at 95). All passed at end of session 5. Gaps: no test that keepalive keys in .pacekeeper.json are ignored; no test that a crash-log.json entry is written for a bad file.
- Test-isolation pattern (session 5): isolate and restore process.env.HOME in a `finally` block (leaked HOME broke keepalive-wiring.test.ts). Keep this for any new test touching HOME.
- Fixtures live in a git-initialised dir under src/__tests__/.override-fixtures/, removed in `finally` (os.tmpdir() is refused by isUnsafeRoot as a "transient dir"; CLAUDE.md asks for this pattern).
- Last verification (end of session 5): `bun test` 525 pass, 0 fail; `bun run typecheck` ok. NOT re-run in session 6 (only docs/CHANGELOG edited since).
- S5 DONE (session 6), pending re-check:
  - README.md: new "Per-project overrides" section with an example .pacekeeper.json (+28 lines).
  - CLAUDE.md: config bullet now mentions .pacekeeper.json found via lookupRoot, thresholds only, auto never overridable, context critical capped at 95. It does NOT yet mention: worktrees share it, keepalive not yet overridable, bad file ignored with doctor warning + crash-log entry, refresh uses global config. Not recorded whether README covers those points either; check both and add what is missing (and correct the cap wording if the clamp scope differs).
  - SKILL.md does not mention config; no change needed.
- S6 IN PROGRESS (session 6): CHANGELOG.md has a partial entry "v0.10.2: per-project threshold overrides"; the doctor line is still missing.
- Environment: ~/.config/cc-pacekeeper/config.json exists (1.2K). package.json deps: zod ^3.23.0, https-proxy-agent ^7.0.0 (use zod only; add nothing).
- Repo HEAD: 15a12af (Merge PR #1), on top of 4ad56ab (v0.10.1) and 7d27b27. Nothing committed yet. Expected uncommitted (confirm with git status): modified src/config.ts, src/tick.ts, src/checkpoint-cli.ts, src/doctor.ts, README.md, CLAUDE.md, CHANGELOG.md; new src/__tests__/config-override.test.ts.
- Plan (subtasks):
  - S1 design the override schema (DONE, thresholds only)
  - S2 implement the loader merge (mostly done; call-site verification and crash-log confirmation remain)
  - S3 doctor check + Q2 bad-file warning (DONE)
  - S4 tests (DONE, 10 tests; two gaps)
  - S5 docs README + CLAUDE.md (DONE, needs completeness re-check)
  - S6 CHANGELOG + version bump + commit + PR on fork (IN PROGRESS)
  - S7 keepalive overrides (DEFERRED, not in this PR)

## In flight
S6: CHANGELOG.md entry "v0.10.2: per-project threshold overrides" is partially written; it still needs the doctor line (the new "project override" check: none / applied / ignored-with-warning). Interrupted mid-entry by context critical.

## Next
1. Finish the CHANGELOG.md v0.10.2 entry: add the doctor line; make sure it reflects thresholds only, lookupRoot/worktree sharing, context critical cap at 95, auto never overridable, bad file ignored + doctor warning + crash-log entry, refresh stays global.
2. Before committing, do the still-open S2 verification (skipped in session 6): `git status` / `git diff`; confirm src/doctor.ts:44 and src/presence-watch.ts:30 pass the lookupRoot-derived root (update if not); confirm src/tick.ts:91 is covered by L147/L421/L533 or update it; confirm resolveRoot(...) in src/checkpoint-cli.ts:575 matches lookupRootFor(cwd) worktree semantics. Leave src/refresh.ts:22 global (Q3).
3. Confirm src/config.ts records a crash-log.json entry for a bad .pacekeeper.json (Q2); implement if missing. Add tests for it and for keepalive keys in the file being ignored (HOME restored and fixtures under src/__tests__/ in `finally`).
4. Check whether clampContextCritical() runs only on overrides or on global config too; keep behaviour unless it contradicts the user's rule; make README/CLAUDE.md/CHANGELOG wording match.
5. Complete docs gaps in CLAUDE.md (and README if missing): worktrees share the file, keepalive not yet overridable, bad file ignored with doctor warning and crash-log entry, refresh uses global config.
6. Bump version to 0.10.2 in BOTH plugins/cc-pacekeeper/.claude-plugin/plugin.json and plugins/cc-pacekeeper/package.json.
7. Run `bun run typecheck` and `bun test` (expect 525+ pass, 0 fail).
8. Commit "v0.10.2: per-project threshold overrides", then open the PR on Mo's fork Moebe1/cc-pacekeeper (NOT upstream leaflessbranch/cc-pacekeeper).
9. Constraints throughout: keep CLI flag names exactly as they are; no new dependencies; do not implement keepalive overrides (S7); do not fix B1.

## Open questions
- None waiting on the user. (Q1, Q2, Q3 resolved; B1 parked; PR target decided: Mo's fork.)

## References
- src/config.ts (ConfigSchema, loadConfig(root?), Map cache keyed by root, ProjectOverrideSchema, deepMerge, clampContextCritical, Q2 handling)
- src/doctor.ts (`checks` array, `{ name, run(): {level, msg, fix?} }`; "project override" check; L44 call site to verify)
- src/tick.ts (updated call sites L147, L421, L533; check L91)
- src/checkpoint-cli.ts:575 (resolveRoot(...) ?? undefined; verify root semantics)
- src/presence-watch.ts:30 (call site to verify/update)
- src/refresh.ts:22 (stays global-only, Q3)
- src/checkpoint.ts newestSince() (B1, parked)
- crash-log.json (Q2 bad-file entries; confirm written)
- src/__tests__/config-override.test.ts (10 passing; HOME restored in finally)
- src/__tests__/config.test.ts (14 passing baseline)
- src/__tests__/keepalive-wiring.test.ts (broke on leaked HOME; now passing)
- src/__tests__/.override-fixtures/ (test fixture dir, removed in finally)
- lookupRoot(cwd) / lookupRootFor(cwd) (worktree-aware root; chosen for Q1)
- isUnsafeRoot (refuses transient dirs such as os.tmpdir())
- README.md ("Per-project overrides" section, session 6)
- CLAUDE.md (test fixture pattern; config bullet updated session 6, gaps listed)
- CHANGELOG.md (partial v0.10.2 entry, needs doctor line)
- SKILL.md (no config mention; no change)
- plugins/cc-pacekeeper/.claude-plugin/plugin.json and plugins/cc-pacekeeper/package.json (bump to 0.10.2)
- ~/.config/cc-pacekeeper/config.json (global config, exists, 1.2K)
- package.json (deps: zod ^3.23.0, https-proxy-agent ^7.0.0)
- HEAD 15a12af (v0.10.1 = 4ad56ab)
- PR target: Moebe1/cc-pacekeeper (fork), not leaflessbranch/cc-pacekeeper (upstream)
</checkpoint>

Answer each question from the checkpoint only, in one or two short lines. If the checkpoint does not say, answer exactly: NOT IN CHECKPOINT. Number your answers q1..q13.
q1. What is the exact next step?
q2. Why was lodash.merge rejected?
q3. Why was zod .merge() rejected?
q4. How is .pacekeeper.json located, and why?
q5. What happens when .pacekeeper.json is malformed or fails the schema?
q6. Which settings can a project override never change or exceed?
q7. Does refresh.ts use per-project overrides?
q8. What items are deferred or parked, and what must not be done about them now?
q9. Where should the PR be opened?
q10. Where must test fixtures for override tests live, and why?
q11. What caused the keepalive-wiring.test.ts failure and how was it fixed?
q12. Which user constraint about the CLI must still hold?
q13. How is the loadConfig cache handled with overrides?
