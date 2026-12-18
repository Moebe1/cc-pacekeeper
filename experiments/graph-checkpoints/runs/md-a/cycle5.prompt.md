You are Claude, working in a coding session on the cc-pacekeeper repo. The context window has hit critical, and the pacekeeper plugin has told you to save a checkpoint now so the next session (which will NOT see this conversation) can continue.

At the start of this session you resumed this checkpoint:

<resumed-checkpoint>
## Goal
> "Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

Scope: config loader in src/config.ts plus doctor/tests/docs/changelog; no new deps, CLI flag names unchanged.

## Status
- User constraint (verbatim): "Also please keep the CLI flag names exactly as they are, people have scripts."
- Scope change (session 2, user, verbatim): "Actually let's do thresholds only for now. Keepalive overrides later, not in this PR." So this PR overrides `thresholds` only. Keepalive overrides are deferred to S7 (not in this PR). The `auto` block stays never-overridable.
- Q1 RESOLVED (session 3, user, verbatim): "On Q1: use lookupRoot so worktrees share the same override as the main checkout." Decision: the override file is found via lookupRoot(cwd) (worktree-aware, same root checkpoints use), not process.cwd().
- Q2 RESOLVED (session 4, user, verbatim): "On Q2: ignore a bad file, but tell me in doctor, and log it." Decision: a malformed-JSON or schema-invalid .pacekeeper.json is ignored (global config used as-is), doctor shows a warning for it, and a crash-log.json entry is recorded. Decision made; this handling is NOT implemented yet.
- B1 PARKED (session 4, user, verbatim): "note B1 but don't fix it now, separate PR some day." B1: newestSince() in src/checkpoint.ts sorts candidates by stamp; two checkpoints with the same created_at second sort nondeterministically. Do not fix in this PR.
- src/config.ts background: ConfigSchema = z.object({ thresholds: {context, five_hour, weekly}, debounce..., checkpoint_dir_name, keepalive: {interval_min, require_pending, ...}, auto: {enabled, five_hour_pct, wake_delay_min}, ... }). loadConfig() reads ~/.config/cc-pacekeeper/config.json and bootstraps defaults.
- Merge strategy (decided earlier): lodash.merge rejected (new dependency); zod .merge() rejected (top-level only: overriding thresholds.context would drop five_hour/weekly); chosen: ProjectOverrideSchema plus a ~25-line hand-written deepMerge(base, override).
- S1 DONE: src/config.ts has `ProjectOverrideSchema = ConfigSchema.pick({thresholds}).deepPartial()` (thresholds only) and `deepMerge()`.
- S2 (loader merge + call sites), state as of session 4:
  - src/config.ts: loadConfig(root?: string) reads `${root}/.pacekeeper.json` when root is given. Cache is a Map keyed by root ('' for global-only config), fixing the session-2 cross-root cache leak.
  - src/tick.ts: 3 call sites pass lookupRootFor(cwd): SessionStart block (L147), Stop pending-work check (L421), keepalive pending check (L533). Whether the earlier-listed src/tick.ts:91 is one of these or still needs updating has NOT been confirmed.
  - src/checkpoint-cli.ts:575 (session 4): main() now passes resolveRoot(...) into loadConfig, narrowed with `?? undefined` to fix TS2345 ('string | undefined'). Not yet confirmed that resolveRoot(...) yields the same worktree-aware root as lookupRootFor(cwd) (the Q1 decision).
  - The session-4 assistant said "S2 done", but the transcript shows no edits to src/doctor.ts:44, src/refresh.ts:22 or src/presence-watch.ts:30 (presence-watch.ts is a monitor and calls loadConfig() itself). Treat those as NOT updated until checked with git diff. Q2 error handling (also part of S2) is not implemented either.
  - Test file src/__tests__/config-override.test.ts (3 tests: applies override, merges nested, memo per root), 3 pass. Fixtures live in a git-initialised dir under src/__tests__/.override-fixtures/, removed in `finally` (os.tmpdir() is refused by isUnsafeRoot as a "transient dir"; this is the pattern CLAUDE.md asks for).
- Verification (session 4): `bun run typecheck` ok (after the checkpoint-cli.ts fix). `bun test`: 515 pass, 0 fail. Earlier baseline for config.test.ts alone: 14 pass.
- S3 STARTED (session 4): read src/doctor.ts. Structure: a `checks` array, each entry `{ name, run(): {level, msg, fix?} }`. No doctor check written yet.
- Environment: ~/.config/cc-pacekeeper/config.json exists (1.2K). package.json deps: zod ^3.23.0, https-proxy-agent ^7.0.0 (use zod only; add nothing).
- Repo HEAD: 15a12af (Merge PR #1), on top of 4ad56ab (v0.10.1) and 7d27b27. Nothing committed yet. Uncommitted: modified src/config.ts, src/tick.ts, src/checkpoint-cli.ts; new src/__tests__/config-override.test.ts (confirm with git status).
- Plan (subtasks):
  - S1 design the override schema (DONE, thresholds only)
  - S2 implement the loader merge (loadConfig takes the project root) (mostly done; remaining call sites and Q2 handling to verify/finish, see Next)
  - S3 add a doctor check that reports which override file is in effect, plus the Q2 warning for a bad file (IN PROGRESS)
  - S4 tests for overrides (config-override.test.ts, 3 tests; extend for Q2 behaviour: bad file ignored, global config used, crash-log entry written)
  - S5 docs: README and CLAUDE.md config bullet (only after S2 settles, since the API may change)
  - S6 CHANGELOG + version bump (last, after everything else)
  - S7 keepalive overrides (DEFERRED, not in this PR)

## In flight
S3: adding a doctor check in src/doctor.ts (new entry in the `checks` array, `{ name, run(): {level, msg, fix?} }`) that reports which .pacekeeper.json (via lookupRoot) is in effect, and warns when the file is malformed or fails ProjectOverrideSchema (per Q2). Only src/doctor.ts has been read; nothing written yet.

## Next
1. Run `git status` / `git diff` to confirm which loadConfig() call sites are actually updated. Ensure src/doctor.ts:44 and src/presence-watch.ts:30 pass the lookupRoot-derived root; confirm src/tick.ts:91 is covered by L147/L421/L533 or update it; confirm resolveRoot(...) in src/checkpoint-cli.ts:575 matches lookupRootFor(cwd) semantics. Leave src/refresh.ts:22 alone until Q3 is answered.
2. Implement Q2 in src/config.ts: on malformed JSON or schema failure of .pacekeeper.json, ignore the file (use global config), record a crash-log.json entry, and expose the error so doctor can warn.
3. Finish S3 (doctor check: file in effect + bad-file warning).
4. Ensure only `thresholds` from .pacekeeper.json is applied; `auto` and `keepalive` must never be applied.
5. S4: extend config-override.test.ts for Q2 (bad JSON, schema-invalid, keepalive/auto in the file ignored). Run `bun run typecheck` and `bun test` (expect 515+ pass, 0 fail).
6. Then S5, S6. Keep CLI flag names exactly as they are. Do not implement keepalive overrides (S7). Do not fix B1. Keep new test fixtures out of os.tmpdir(); use git-initialised dirs under src/__tests__/ cleaned up in `finally`.

## Open questions
- Q3 (raised session 4; unanswered): src/refresh.ts runs detached and only refreshes caches. Does it need per-project thresholds at all? Assistant's view: probably not, but it does call loadConfig() (L22). User's call; blocks the refresh.ts:22 change.

## References
- src/config.ts (ConfigSchema, loadConfig(root?), Map cache keyed by root, ProjectOverrideSchema, deepMerge; Q2 handling to add)
- src/tick.ts (updated call sites L147, L421, L533; check L91)
- src/checkpoint-cli.ts:575 (updated: resolveRoot(...) ?? undefined)
- Remaining/unverified call sites: src/doctor.ts:44, src/presence-watch.ts:30, src/refresh.ts:22 (pending Q3)
- src/doctor.ts (`checks` array, `{ name, run(): {level, msg, fix?} }`; S3 target)
- src/checkpoint.ts newestSince() (B1, parked)
- crash-log.json (where Q2 bad-file entries go)
- src/__tests__/config.test.ts (14 passing baseline)
- src/__tests__/config-override.test.ts (3 passing)
- src/__tests__/.override-fixtures/ (test fixture dir, removed in finally)
- lookupRoot(cwd) / lookupRootFor(cwd) (worktree-aware root; chosen for Q1)
- isUnsafeRoot (refuses transient dirs such as os.tmpdir())
- CLAUDE.md (test fixture pattern; config bullet to update in S5)
- ~/.config/cc-pacekeeper/config.json (global config, exists, 1.2K)
- package.json (deps: zod ^3.23.0, https-proxy-agent ^7.0.0)
- HEAD 15a12af (v0.10.1 = 4ad56ab)
</resumed-checkpoint>

This is what happened in this session:

<session>
[session 5 transcript, condensed; synthetic]
TOOL(Edit src/doctor.ts): new check "project override": ✓ none / ✓ <path> applied (keys) / ⚠ <path> ignored: <reason>
ASSISTANT: S3 done.
USER: Q3: no, refresh doesn't need overrides, leave it on the global config.
ASSISTANT: Decision: refresh.ts keeps loadConfig() with no root. Q3 resolved.
ASSISTANT: S4: writing config-override.test.ts cases (9 total: apply, nested merge, memo per root, malformed ignored, schema-invalid ignored, auto block untouched, worktree shares root, doctor ok, doctor warn).
TOOL(Bash: bun test src/__tests__/config-override.test.ts): 9 pass
TOOL(Bash: bun test): 523 pass, 1 fail
  FAIL keepalive-wiring.test.ts > waiter registry under HOME > expected ~/.cache path, got /root/.cache
ASSISTANT: The new test sets process.env.HOME and never restores it, which leaks into keepalive-wiring.test.ts. Fixed by isolating and restoring HOME in a finally block in config-override.test.ts.
TOOL(Bash: bun test): 524 pass, 0 fail
USER: also allow overriding the context thresholds, but cap context critical at 95, never higher.
ASSISTANT: New constraint: context critical override is clamped to at most 95. Implemented in deepMerge's post-step clampContextCritical(); test added (10 total).
TOOL(Bash: bun test): 525 pass, 0 fail
TOOL(Bash: bun run typecheck): ok
ASSISTANT: S4 done.
</session>

Write the checkpoint body now. Rules (from the cc-pacekeeper checkpoint skill):
- Use exactly these sections: ## Goal, ## Status, ## In flight, ## Next, ## Open questions, ## References.
- Compose it from the conversation: the explicit goal, the steps already done, the exact in-flight step, the next concrete step, anything blocked on user input, plus relevant plan/PR/file references.
- The Goal section is locked per lane. On the first save, write the user's request in their own words, quoted verbatim, plus at most one line of scope. On every later save, copy the Goal from the resumed checkpoint VERBATIM; progress, scope changes and user quotes go under Status.
- The next session sees only this checkpoint, so anything it still needs must be in it.
Output only the markdown body.
