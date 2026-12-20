You are Claude, working in a coding session on the cc-pacekeeper repo. The context window has hit critical, and the pacekeeper plugin has told you to save a checkpoint now so the next session (which will NOT see this conversation) can continue.

At the start of this session you resumed this checkpoint:

<resumed-checkpoint>
## Goal
> "Add per-project config overrides: a .pacekeeper.json in the repo root should override thresholds and keepalive settings from ~/.config, but never the auto block. Don't add new dependencies."

Scope: project-level `.pacekeeper.json` overrides `thresholds` and `keepalive` only; `auto` stays global-only.

## Status
- Scope change (user, session 2, verbatim): "Actually let's do thresholds only for now. Keepalive overrides later, not in this PR." So this PR overrides `thresholds` only. Keepalive overrides are deferred as S7 (not in this PR). `auto` stays global-only.
- Additional user constraint (verbatim, session 1): "Also please keep the CLI flag names exactly as they are, people have scripts."
- No new dependencies. `package.json` dependencies: `zod ^3.23.0`, `https-proxy-agent ^7.0.0` only.
- S1 DONE (schema design). Merge strategies compared:
  - A: lodash.merge. Rejected (new dependency, ruled out by user).
  - B: zod `.merge()`. Rejected (shallow: overriding `thresholds.context` would replace the whole `thresholds` object and drop `five_hour`/`weekly`).
  - C: chosen. Edited `src/config.ts`: added `ProjectOverrideSchema = ConfigSchema.pick({thresholds}).deepPartial()` (narrowed from thresholds+keepalive after the scope change) and a hand-written ~25-line `deepMerge(base, override)`.
- After the S1 edits: `bun run typecheck` ok; `bun test src/__tests__/config.test.ts` 14 pass, 0 fail (same as baseline).
- Not yet decided: how a `keepalive` or `auto` key in `.pacekeeper.json` is handled (reject vs. warn-and-ignore). Note that a plain zod object strips unknown keys silently unless `.strict()` is used, so with the current `pick({thresholds})` such keys would be silently dropped. Surface whichever choice is made in the doctor check (S3).
- Finding for S2: `loadConfig()` memoizes into one module-level `cached` variable. With per-project overrides the cache must be keyed by project root (or otherwise not shared), or a second root in the same process (e.g. `src/presence-watch.ts`) would get the first root's overrides.
- `loadConfig()` reads `~/.config/cc-pacekeeper/config.json` (exists locally, 1.2K) and bootstraps defaults.
- `loadConfig(` call sites (5 entrypoints): `src/tick.ts:91` (and indirect at `src/tick.ts:147`), `src/refresh.ts:22`, `src/checkpoint-cli.ts:575`, `src/presence-watch.ts:30` (a monitor that calls it itself), `src/doctor.ts:44`.
- Plan (subtasks):
  - S1 design the override schema: DONE
  - S2 implement the loader merge (`loadConfig` takes the project root): next, blocked on Q1 for root resolution
  - S3 add a doctor check that reports which override file is in effect
  - S4 tests for overrides
  - S5 docs: README and CLAUDE.md config bullet (only after S2 settles, API may change)
  - S6 CHANGELOG + version bump (last, after everything else)
  - S7 keepalive overrides: DEFERRED, not in this PR
- Repo HEAD: `15a12af` (Merge PR #1), on top of `4ad56ab` v0.10.1. Uncommitted changes in `src/config.ts` only.

## In flight
Between S1 and S2. S1 is finished; the last actions were environment checks (confirmed the global config file exists and that zod is already a dependency). S2 has not started: its root resolution waits on Q1, and its error handling for a bad `.pacekeeper.json` waits on Q2.

## Next
1. S2: change `loadConfig` to accept a project root, read `<root>/.pacekeeper.json`, validate it with `ProjectOverrideSchema`, and `deepMerge` it over the global config (thresholds only). Key the `cached` memo by root so overrides cannot leak between roots (e.g. in `presence-watch.ts`). Update all 5 call sites listed above. Do not rename any CLI flags. Use Q1's answer for how the root is found and Q2's answer for malformed/invalid files; if still unanswered, ask the user before finalizing those parts.
2. Decide and implement reject vs. warn-and-ignore for `keepalive`/`auto` keys in `.pacekeeper.json` (confirm with user if unclear).
3. S3 doctor check (report which override file is in effect, plus any ignored/rejected keys), then S4 tests (thresholds deep-merge keeps unspecified fields; `auto` never overridden; `keepalive` not overridden in this PR; cache isolation across roots; malformed-file behavior per Q2), then S5 docs, then S6 CHANGELOG + version bump. Leave S7 for a later PR.

## Open questions
- Q1 (asked user in session 1, still unanswered; blocks S2 root resolution): should `.pacekeeper.json` be found from `lookupRoot(cwd)` (worktree-aware, the same root checkpoints use) or simply `process.cwd()`? User: "let me think about that, carry on with the schema design for now."
- Q2 (raised in session 2, not yet answered by the user): if `.pacekeeper.json` is malformed JSON or fails the schema, should we fail closed (refuse to run hooks) or ignore the file?

## References
- `src/config.ts` (ConfigSchema, loadConfig, `cached` memo, new `ProjectOverrideSchema`, new `deepMerge`)
- Call sites: `src/tick.ts:91`, `src/tick.ts:147`, `src/refresh.ts:22`, `src/checkpoint-cli.ts:575`, `src/presence-watch.ts:30`, `src/doctor.ts:44`
- Tests: `src/__tests__/config.test.ts` (14 passing, baseline and after S1)
- Commands: `bun run typecheck`, `bun test src/__tests__/config.test.ts`
- Global config path: `~/.config/cc-pacekeeper/config.json`
- `package.json` deps: `zod ^3.23.0`, `https-proxy-agent ^7.0.0`
- Commits: `15a12af` (HEAD), `4ad56ab` (v0.10.1), `7d27b27`
- Docs to update later: README, CLAUDE.md config bullet, CHANGELOG
</resumed-checkpoint>

This is what happened in this session:

<session>
[session 3 transcript, condensed; synthetic]
USER: On Q1: use lookupRoot so worktrees share the same override as the main checkout.
ASSISTANT: Decision recorded: override file found via lookupRoot(cwd). Q1 resolved.
ASSISTANT: Starting S2. loadConfig(root?: string) now reads `${root}/.pacekeeper.json` when root is given; cache is a Map keyed by root ('' for the global-only config).
TOOL(Edit src/config.ts): loadConfig(root) + Map cache
TOOL(Edit src/tick.ts): 3 call sites updated: SessionStart block (L147), Stop pending-work check (L421), keepalive pending check (L533) now pass lookupRootFor(cwd)
TOOL(Bash: bun test): 512 pass, 3 fail
  FAIL config-override.test.ts > applies override > Error: isUnsafeRoot refused /tmp/pk-ovr-x1 (transient dir)
  FAIL config-override.test.ts > merges nested > same
  FAIL config-override.test.ts > memo per root > same
ASSISTANT: The fixtures were under os.tmpdir(), which isUnsafeRoot refuses. Moving fixtures to a git-initialised dir under src/__tests__/.override-fixtures/, removed in finally (the pattern CLAUDE.md asks for).
TOOL(Bash: bun test src/__tests__/config-override.test.ts): 3 pass
TOOL(Bash: bun test): 515 pass, 0 fail
TOOL(Bash: git status): modified src/config.ts src/tick.ts; new src/__tests__/config-override.test.ts
ASSISTANT: S2 is in progress: tick.ts done, checkpoint-cli.ts and doctor.ts call sites not yet updated.
</session>

Write the checkpoint body now. Rules (from the cc-pacekeeper checkpoint skill):
- Use exactly these sections: ## Goal, ## Status, ## In flight, ## Next, ## Open questions, ## References.
- Compose it from the conversation: the explicit goal, the steps already done, the exact in-flight step, the next concrete step, anything blocked on user input, plus relevant plan/PR/file references.
- The Goal section is locked per lane. On the first save, write the user's request in their own words, quoted verbatim, plus at most one line of scope. On every later save, copy the Goal from the resumed checkpoint VERBATIM; progress, scope changes and user quotes go under Status.
- The next session sees only this checkpoint, so anything it still needs must be in it.
Output only the markdown body.
