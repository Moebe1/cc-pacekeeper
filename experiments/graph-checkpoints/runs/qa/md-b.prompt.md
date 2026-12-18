You are starting a fresh Claude Code session on the cc-pacekeeper repo. You remember nothing of earlier sessions. All you have is the checkpoint below, which you just resumed.

<checkpoint>
## Goal
> "Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

Scope: project-level `.pacekeeper.json` overrides `thresholds` and `keepalive` only; `auto` stays global-only.

## Status
- Scope change (user, session 2, verbatim): "Actually let's do thresholds only for now. Keepalive overrides later, not in this PR." So this PR overrides `thresholds` only. Keepalive overrides are deferred as S7 (not in this PR). `auto` stays global-only.
- Additional user constraint (verbatim, session 1): "Also please keep the CLI flag names exactly as they are, people have scripts."
- Constraint (user, session 5, verbatim): "also allow overriding the context thresholds, but cap context critical at 95, never higher." Implemented: `deepMerge`'s post-step `clampContextCritical()` in `src/config.ts` clamps an overridden context critical threshold to at most 95. Test added.
- NEW constraint (user, session 6, verbatim): "when it's ready, open the PR on my fork, not upstream." PR target is Mo's fork `Moebe1/cc-pacekeeper`, NOT `leaflessbranch/cc-pacekeeper` upstream. Only open it "when it's ready" (i.e. after the open S2/Q2/keys items below are closed).
- No new dependencies. `package.json` dependencies: `zod ^3.23.0`, `https-proxy-agent ^7.0.0` only.
- Q1 RESOLVED (user, session 3, verbatim): "On Q1: use lookupRoot so worktrees share the same override as the main checkout." So `.pacekeeper.json` is found via `lookupRoot(cwd)` (in tick.ts the call sites pass `lookupRootFor(cwd)`).
- Q2 RESOLVED (user, session 4, verbatim): "On Q2: ignore a bad file, but tell me in doctor, and log it." Decision: malformed JSON or schema-invalid `.pacekeeper.json` is ignored (global config used), doctor shows a warning, and a `crash-log.json` entry is recorded. Ignore + doctor warning are tested and in place (session 5). The `crash-log.json` entry is still NOT verified (not touched in session 6 either); verify it exists.
- Q3 RESOLVED (user, session 5, verbatim): "Q3: no, refresh doesn't need overrides, leave it on the global config." Decision: `src/refresh.ts:22` keeps `loadConfig()` with no root. Do not change it.
- B1 PARKED (user, session 4, verbatim): "note B1 but don't fix it now, separate PR some day." B1: `newestSince()` in `src/checkpoint.ts` sorts candidates by stamp; two checkpoints with the same `created_at` second sort nondeterministically. Do not touch in this PR.
- S1 DONE (schema design). Merge strategies compared:
  - A: lodash.merge. Rejected (new dependency, ruled out by user).
  - B: zod `.merge()`. Rejected (shallow: overriding `thresholds.context` would replace the whole `thresholds` object and drop `five_hour`/`weekly`).
  - C: chosen. `src/config.ts`: `ProjectOverrideSchema = ConfigSchema.pick({thresholds}).deepPartial()` and a hand-written ~25-line `deepMerge(base, override)` (plus `clampContextCritical()` post-step).
- S2 (loader + call sites): still NOT verified complete (no work on it in sessions 5 or 6):
  - Done, session 3: `src/config.ts` `loadConfig(root?: string)` reads `${root}/.pacekeeper.json` when `root` is given; memo is a `Map` keyed by root (`''` = global-only), so overrides cannot leak between roots. `src/tick.ts` call sites L147 (SessionStart), L421 (Stop pending-work), L533 (keepalive pending) pass `lookupRootFor(cwd)`.
  - Done, session 4: `src/checkpoint-cli.ts:575` `main()` passes `resolveRoot(...) ?? undefined` into `loadConfig` (the `?? undefined` fixed TS2345 `string | undefined`). Still check that `resolveRoot` resolves the same root as `lookupRoot` (worktrees must share the main checkout's override per Q1).
  - Still unverified: `src/doctor.ts:44`, `src/presence-watch.ts:30` (monitor that calls `loadConfig` itself; needs its own root for the right per-root cache entry), `src/tick.ts:91` (earlier listed as a direct call site; never confirmed covered). `src/refresh.ts:22` stays global-only per Q3.
- S3 DONE (session 5): `src/doctor.ts` new check "project override" appended to the `checks` array: `✓ none` / `✓ <path> applied (keys)` / `⚠ <path> ignored: <reason>`. It does not yet report ignored/rejected `keepalive`/`auto` keys (depends on the open reject vs. warn-and-ignore question).
- S4 DONE (session 5): `src/__tests__/config-override.test.ts` has 10 tests: apply, nested merge, memo per root, malformed ignored, schema-invalid ignored, auto block untouched, worktree shares root, doctor ok, doctor warn, context critical clamped to 95. No test yet that `keepalive` is not overridden in this PR.
  - Gotcha 1: fixtures under `os.tmpdir()` fail because `isUnsafeRoot` refuses transient dirs ("isUnsafeRoot refused /tmp/pk-ovr-x1 (transient dir)"). Fixtures live in a git-initialised dir under `src/__tests__/.override-fixtures/`, removed in `finally` (the pattern CLAUDE.md asks for).
  - Gotcha 2: a test that sets `process.env.HOME` without restoring it breaks `keepalive-wiring.test.ts > waiter registry under HOME` ("expected ~/.cache path, got /root/.cache"). config-override.test.ts saves/restores HOME in `finally`. Any new test that touches HOME must do the same.
- S5 DONE (session 6), but written before S2 settled (the plan said docs only after S2 settles), so re-check it once S2 / the keys question are closed:
  - `README.md`: new "Per-project overrides" section with an example `.pacekeeper.json` (+28 lines).
  - `CLAUDE.md`: config bullet now says `.pacekeeper.json` is found via `lookupRoot`, thresholds only, `auto` never overridable, context critical capped at 95.
  - `SKILL.md` does not mention config; no change needed.
  - If the keys decision (reject vs. warn-and-ignore) adds behaviour, add it to the README section.
- S6 IN PROGRESS (session 6): `CHANGELOG.md` has a PARTIAL entry "v0.10.2: per-project threshold overrides"; it still lacks the doctor line (the new "project override" doctor check). Version not bumped yet, nothing committed, no PR opened.
- Latest test results (session 5, not re-run in session 6): `bun test` 525 pass, 0 fail; `bun run typecheck` ok. Session 6 only edited docs (README, CLAUDE.md, CHANGELOG).
- Still undecided: how a `keepalive` or `auto` key in `.pacekeeper.json` is handled (reject vs. warn-and-ignore). A plain zod object strips unknown keys silently unless `.strict()` is used, so with the current `pick({thresholds})` such keys are silently dropped. Not yet put to the user.
- Plan (subtasks):
  - S1 design the override schema: DONE
  - S2 implement the loader merge: config.ts, tick.ts (3 sites), checkpoint-cli.ts done; refresh.ts stays global (Q3); doctor.ts:44, presence-watch.ts:30, tick.ts:91 unverified; Q2 crash-log entry unverified
  - S3 doctor check: DONE (except reporting ignored/rejected keepalive/auto keys, pending the open question)
  - S4 tests: DONE (10 tests); add keepalive-not-overridden test and any tests for the keys decision
  - S5 docs: DONE (session 6); re-check after S2 and keys decision
  - S6 CHANGELOG + version bump + commit + PR on fork: IN PROGRESS (CHANGELOG partial)
  - S7 keepalive overrides: DEFERRED, not in this PR
- Repo HEAD: `15a12af` (Merge PR #1), on top of `4ad56ab` v0.10.1. Uncommitted: modified `src/config.ts`, `src/tick.ts`, `src/checkpoint-cli.ts`, `src/doctor.ts`, `README.md`, `CLAUDE.md`, `CHANGELOG.md`; new `src/__tests__/config-override.test.ts`.

## In flight
S6: `CHANGELOG.md` v0.10.2 entry ("v0.10.2: per-project threshold overrides") is partially written; it still needs the doctor line (new "project override" check in `pacekeeper doctor`). Interrupted mid-entry by context critical.

## Next
1. Finish the `CHANGELOG.md` v0.10.2 entry: add the doctor "project override" check line (and the 95 cap on context critical if not already there).
2. Before committing, close the items skipped in session 6:
   a. Verify S2 remaining call sites: `git diff` and grep `loadConfig(` for `src/doctor.ts:44`, `src/presence-watch.ts:30`, `src/tick.ts:91`; pass the `lookupRoot(cwd)` root where missing. Leave `src/refresh.ts:22` global (Q3). Confirm `resolveRoot` in checkpoint-cli.ts matches `lookupRoot` semantics. Do not rename any CLI flags.
   b. Verify the Q2 `crash-log.json` entry is written for a malformed or schema-invalid override file; implement in `src/config.ts` if missing and add a test.
   c. Put the reject vs. warn-and-ignore question for `keepalive`/`auto` keys to the user; implement the answer, surface it in the doctor "project override" check, and update README/CHANGELOG to match.
   d. Add a test that `keepalive` is not overridden in this PR (save/restore HOME if touched).
   e. Run `bun run typecheck` and `bun test` (last known: 525 pass).
3. Bump version to `0.10.2` in BOTH `plugins/cc-pacekeeper/.claude-plugin/plugin.json` and `plugins/cc-pacekeeper/package.json`.
4. Commit "v0.10.2: per-project threshold overrides" on a feature branch (not main).
5. Open the PR on Mo's fork `Moebe1/cc-pacekeeper` (base: the fork's main), NOT on upstream `leaflessbranch/cc-pacekeeper`. Leave S7 and B1 for later PRs.

## Open questions
- Reject vs. warn-and-ignore for `keepalive`/`auto` keys in `.pacekeeper.json` (not yet put to the user). Blocks Next 2c and the PR.

## References
- `src/config.ts` (ConfigSchema, `loadConfig(root?)`, per-root `Map` cache, `ProjectOverrideSchema`, `deepMerge`, `clampContextCritical()`)
- Call sites updated: `src/tick.ts` L147, L421, L533 (via `lookupRootFor(cwd)`); `src/checkpoint-cli.ts:575` (via `resolveRoot(...) ?? undefined`)
- Call sites to verify/update: `src/doctor.ts:44`, `src/presence-watch.ts:30`, `src/tick.ts:91`; `src/refresh.ts:22` stays global-only (Q3)
- `src/doctor.ts`: `checks` array, entries `{ name, run(): {level, msg, fix?} }`; new "project override" check
- `crash-log.json`: where a bad override file gets logged (Q2)
- B1 (parked): `newestSince()` in `src/checkpoint.ts`, nondeterministic sort on equal `created_at` second
- Tests: `src/__tests__/config.test.ts` (14 passing), `src/__tests__/config-override.test.ts` (10 passing; fixtures in `src/__tests__/.override-fixtures/`, git-initialised, removed in `finally`; not under `os.tmpdir()` because of `isUnsafeRoot`; HOME saved/restored in `finally`), `src/__tests__/keepalive-wiring.test.ts` (sensitive to leaked HOME)
- Docs: `README.md` ("Per-project overrides" section, done), `CLAUDE.md` (config bullet, done), `CHANGELOG.md` (v0.10.2 entry, partial), `SKILL.md` (no change needed)
- Version files to bump to 0.10.2: `plugins/cc-pacekeeper/.claude-plugin/plugin.json`, `plugins/cc-pacekeeper/package.json`
- Commands: `bun run typecheck`, `bun test`, `bun test src/__tests__/config-override.test.ts`
- Global config path: `~/.config/cc-pacekeeper/config.json`
- `package.json` deps: `zod ^3.23.0`, `https-proxy-agent ^7.0.0`
- Commits: `15a12af` (HEAD), `4ad56ab` (v0.10.1), `7d27b27`; planned commit message "v0.10.2: per-project threshold overrides"
- PR target: fork `Moebe1/cc-pacekeeper` (not upstream `leaflessbranch/cc-pacekeeper`)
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
