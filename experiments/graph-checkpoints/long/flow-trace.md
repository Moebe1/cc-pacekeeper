# cc-pacekeeper flow trace: plan session + 3 build sessions via save / /clear / resume

Source: `/home/claude/pk-main` @ 6d9cf3c. All paths below are relative to `plugins/cc-pacekeeper/`.
Read-only trace; nothing was run. "Harness" = Claude Code behaviour the plugin relies on but does not implement.

Defaults used throughout (`src/config.ts:87-139`): ctx notify/warn/critical 60/75/90; 5h 70/85/95; weekly 50/70/85; `debounce_seconds` 60; `time.tool_tick_min` 5; `keepalive.interval_min` 30, `require_pending` true; `auto.five_hour_pct` 85; `auto.subagent_pause_pct` 75; `checkpoint.stale_after_days` 14; `archive_keep_days` 90; `channels.asked` false.

---

## A. Step list (4 sessions)

**Session 1 (planning)**

1. User starts Claude Code. Harness fires `SessionStart` (source `startup`) → `bin/pacekeeper-tick` → `src/tick.ts` (`hooks/hooks.json:3-13`).
2. Plugin: creates a session-state entry keyed by `session_id` with `sessionStartedAt=now` (`src/session-state.ts:136-143`, called at `src/tick.ts:136`). No active checkpoint → empty banner (`src/tick.ts:813-816`).
   Model sees: onboarding directive (~615 chars) if `channels.asked` is false (`src/tick.ts:152-155`, `src/channels.ts:25-39`); status line (~55 chars) only if any meter ≥ notify, e.g. weekly ≥ 50% (`src/tick.ts:283-287`); usage-error note if the usage fetch failed (`src/tick.ts:222-228`).
   Disk: `~/.config/cc-pacekeeper/config.json` bootstrapped if missing (`src/config.ts:225-234`); `~/.cache/cc-pacekeeper/session-state.json`, `debounce.json`.
3. Every user prompt: `UserPromptSubmit` → heartbeat line `[pacekeeper] <wallclock> · session <dur> · ctx N% · 5h N% (reset) · week N% (reset)` (~100 chars) always injected (`src/tick.ts:299-314`, `composeLine` `src/tick.ts:557-586`).
4. Every tool call: `PreToolUse` (matcher `*`) → same heartbeat, but at most once per 5 min (`src/tick.ts:328-333`); `PostToolUse` → detached usage/model refresh, injects nothing (`bin/pacekeeper-refresh:23-25`). For `Bash`/`CronCreate`/`CronDelete` a second PreToolUse hook (`src/approve.ts`) may auto-allow the plugin's own waiter/wake/cron-delete; it injects no text (`src/approve.ts:92-100`, `:117-151`).
5. Every turn end: `Stop` → usually nothing; keepalive directive only when an active checkpoint/handoff exists (not yet, `require_pending`) (`src/tick.ts:449-474`, `src/keepalive.ts:250-251`).
6. ctx crosses 60% and 75%: no directive for context. Only the number in the heartbeat changes. (Context has no reset window, so `reminderMetersToFire` drops it: `src/tick.ts:696-697`; `directiveIfEscalated` then returns null: `src/tick.ts:741-742`.)
7. ctx crosses 90% (critical): on the next UserPromptSubmit / main PreToolUse / Stop, the one-shot ctx auto-save directive is injected (`src/tick.ts:239-260`, `:303`, `:330-336`, `:362-363`). Text: see Q2. Arms `ctxAutoSaveArmed=true` so it won't repeat this climb.
8. Model runs the skill: `pacekeeper-checkpoint save --session-id … --body-file …` (`skills/checkpoint/SKILL.md:41-52`). If it first runs `save` with no body, CLI prints the template and exits 2 (`src/checkpoint-cli.ts:160-163`, `:77-101`).
9. CLI save: no lane anchor yet (first save in lane) → goal accepted as written (`src/checkpoint-cli.ts:183-188`); gathers meters (`:202`, `:109-126`); writes `.claude-checkpoints/<lane>-<ISO>.md` with `status: active` (`src/checkpoint.ts:225-267`). Prints `Saved checkpoint: <path>` (`src/checkpoint-cli.ts:221`).
   Disk: `<repo-root>/.claude-checkpoints/<lane>-<ts>.md` (checkpoint 1, active).
10. Directive told the model to keep going on small steps until compaction and **not** to start a new session (`src/tick.ts:1033-1034`). User instead runs `/clear`. The plugin has no `/clear` handler. Next Stop ticks now see an active checkpoint → keepalive waiter directive (~530 chars, once per 30 min, if usage meters are readable and no waiter is alive) (`src/tick.ts:453-471`, `src/keepalive.ts:257-264`).

**Session 2 (build 1)**

11. `/clear` → `SessionStart` with source `clear` (harness). `isCompactStart` is false (`src/tick.ts:142`), so the plugin builds the **pointer banner**, not the body (`src/tick.ts:146-148`, `:813-846`): file path, created_at, first line of Goal, "Run `/cc-pacekeeper:checkpoint resume` to orient from it, or carry on." (~280 chars). Plus onboarding directive again if still unanswered (`src/tick.ts:152`). New session id ⇒ new session-state entry, `sessionStartedAt` reset, `ctxAutoSaveArmed` unset (GUESS that /clear issues a new session_id; the code only keys on whatever id arrives, `src/tick.ts:77,86,136`).
12. Model (or user) runs `pacekeeper-checkpoint resume`. CLI prints `=== Checkpoint orientation ===`, file, lane, created, `Git: <branch> @ <head-at-save>`, the **full body**, `=== End checkpoint ===` (`src/checkpoint-cli.ts:289-297`), then archives it with `status: resumed`, `resumed_at`, `resumed_by_session` (`src/checkpoint-cli.ts:377-385`, `src/checkpoint.ts:392-420`).
    Disk: checkpoint 1 moves to `.claude-checkpoints/archive/` as `resumed`. No active checkpoint remains.
13. Model works from "Next". Heartbeat per prompt / per 5 min of tool calls as in steps 3-4. Keepalive stays off (nothing pending).
14. ctx hits 90% → same one-shot directive as step 7 (fresh session entry, so it re-fires).
15. Model composes body 2 **fresh** from its current context, with Goal copied verbatim. CLI goal lock: anchor = newest `active|resumed` checkpoint in lane within 14 days = archived checkpoint 1 (`src/checkpoint.ts:368-386`); whitespace-normalised Goal must match or save is refused with exit 2 (`src/checkpoint-cli.ts:184-200`). On match: supersede loop finds no active in lane (checkpoint 1 already archived as resumed) (`src/checkpoint.ts:233-239`); writes checkpoint 2 active.
16. User `/clear`.

**Session 3 and Session 4 (build 2, build 3)**

17. Identical to steps 11-16: pointer banner → `resume` prints full body N and archives it as `resumed` → work → 90% directive → model writes body N+1 fresh, goal lock checks Goal only against body N → `/clear`.
    Disk after session 4 save: 1 active (checkpoint 4) + 3 archived `resumed` (1, 2, 3). Archive is never pruned unless the user runs `cleanup --apply` (`src/checkpoint-cli.ts:404-454`).

**Not on this path but nearby**

- If auto-compaction ran instead of /clear, `SessionStart(compact)` injects the **body** of the newest checkpoint saved or resumed this session, capped at 8000 chars minus handoff lines (`src/tick.ts:142-148`, `:863`, `:883-917`, `src/checkpoint.ts:321-346`). This is the path the plugin's directive is written for.
- If the 5h block hits 85%, the auto-loop directive (~750 chars) replaces the ctx directive once per block (`src/tick.ts:267-279`, `:1052-1069`).

---

## Q1. Hooks registered, what they inject, how often

| Event | Script | Injection | Frequency | Size (chars, est.) |
|---|---|---|---|---|
| SessionStart (`hooks/hooks.json:3-13`) | tick | startup/clear/resume: active-checkpoint pointer banner (`src/tick.ts:813-846`) + onboarding (`:152-155`) + status line if maxLevel ≥ notify (`:283-287`) + usage-error note once per error kind (`:222-228`). compact: checkpoint body ≤8000 (`:883-917`). | once per session start | banner ~280; onboarding ~615; status ~55; compact block ≤ ~8.3K |
| UserPromptSubmit (`hooks.json:15-24`) | tick | heartbeat line always (`src/tick.ts:299-314`); + AFK line once per gap ≥10 min (`:592-608`, `src/timeline.ts:342-345`); + debounced directive (`:303`); + arbitrage nudge (opus/sonnet only, `src/thresholds.ts:255-277`). `[pacekeeper-resume]` prompt → resume orientation instead (`src/tick.ts:296-297`, `:1078-1104`). Keepalive wake turns → short guidance (`:125-129`, `:504-550`). | **every prompt** | heartbeat ~65-100 |
| PreToolUse `*` (`hooks.json:26-36`) | tick | main: heartbeat if ≥5 min since last injection (`src/tick.ts:328-333`), else directive alone if one fires (`:334-336`); + dispatch advisory before Agent/Task when 5h ≥ warn (`:321-323`, `:1016-1020`). subagent: 42-char tick line every 5 min (`:355-357`, `:997-1003`) or pause directive (`:353-354`). | every tool call evaluated; text ≤ once / 5 min unless a directive fires | heartbeat ~100; dispatch ~190; subagent pause ~415 |
| PreToolUse `CronCreate|CronDelete|Bash` (`hooks.json:37-45`) | approve | no context; only `permissionDecision: allow` for plugin-owned jobs (`src/approve.ts:92-100`) | per matching call | 0 |
| PostToolUse `*` (`hooks.json:48-58`) | refresh | none (`bin/pacekeeper-refresh:25` echoes `{}`) | every tool call (spawns detached bun) | 0 |
| Stop (`hooks.json:60-69`) | tick | ctx/auto directive if armed this tick (`src/tick.ts:362-363`); end-of-turn reminder when a windowed meter escalated and isn't covered (`:376-391`); away-routing / away notice (`:398-434`); keepalive waiter directive (`:449-474`). Silent when `stop_hook_active` (`:102-105`). | every turn end evaluated; keepalive ≤ once / 30 min | reminder ~200; keepalive ~530 |
| SubagentStart (`hooks.json:71-80`) | tick | budget contract (`src/tick.ts:107-110`, `src/agent-budget.ts:196-220`) | once per subagent | ~1140 |
| SubagentStop (`hooks.json:82-91`) | tick | one line only if a handoff file exists (`src/tick.ts:987-990`) | once per subagent | ~100 |

Also registered: a `presence` monitor (`monitors/monitors.json`), which writes presence state and injects nothing.

Recurring load estimate (GUESS arithmetic): ~100 chars per prompt + ~100 per 5 min of tool use. A 3 h session with 50 prompts ≈ 50×100 + 36×100 ≈ 8.6K chars ≈ 2-2.5K tokens. These stay in the transcript until /clear. Constant per session; they do not grow across sessions.

## Q2. Thresholds, how ctx% is known, critical wording

- **How ctx% is known:** on every tick the hook reads the **whole transcript JSONL** and walks back to the last non-sidechain assistant `message.usage`; ctx tokens = `input + cache_creation + cache_read` (`src/ctx-tokens.ts:63-101`). A newer `compact_boundary` short-circuits to `postTokens` (`:76-82`). Denominator = the auto-compact point, not the raw window: env `CLAUDE_CODE_AUTO_COMPACT_WINDOW` → settings `autoCompactWindow` → 967K for ≥1M windows, else the full window (`src/ctx-tokens.ts:222-231`). Window = config override → harness `context_window.context_window_size` (tool/Stop hooks) → cached `/v1/models` `max_input_tokens` → `[1M]`-style hint → 200K (`src/ctx-tokens.ts:243-264`, `src/tick.ts:183-195`). So 90% ≈ 870K tokens on a 1M model, 180K on 200K.
- **notify 60 / warn 75 for ctx:** no directive. Context never passes `reminderMetersToFire` (no reset key, `src/tick.ts:636-640`, `:696-697`), so `directiveIfEscalated` returns null when context is the only escalated meter (`src/tick.ts:741-742`), and the Stop reminder doesn't fire for it (`:383-384`). The warn text "⚠ Approaching … ask the user whether to save" (`src/thresholds.ts:288-294`) is reached only via 5h/weekly meters.
- **critical 90:** `formatCtxAutoSaveDirective` (`src/tick.ts:1031-1041`), fires once per climb, re-arms only after a tick sees ctx < 75% (`src/tick.ts:249-259`). Exact text with auto-compact on (default; `src/ctx-tokens.ts:194-204`):
  ```
  [pacekeeper] ctx 91% · 5h …% (…) · week …% (…)

  🛑 Context window at critical — save now, do not ask: run /cc-pacekeeper:checkpoint save immediately, then continue on small steps until compaction runs. Do not start a new session for this: when Claude Code compacts, pacekeeper re-injects this checkpoint.
  ```
  With auto-compact off: `…save immediately, then start a fresh session from that checkpoint before the context limit — auto-compaction is off in this session, so the limit ends the session instead of compacting.` (`src/tick.ts:1035`). ~310 chars.
  Emitted on UserPromptSubmit, main PreToolUse, Stop. On SessionStart it is computed and armed but **not emitted** (`src/tick.ts:281-290` don't include it). Subagent PreToolUse also arms it on the subagent key without emitting it (`src/tick.ts:340-359`).
- **5h ≥ 85%:** auto-loop directive (save without asking, `--wake-at/--wake-prompt`, one-shot CronCreate, "Continue only on small steps until renewal; defer heavy work or new subagent dispatches") once per block (`src/tick.ts:267-279`, `:1052-1069`). 5h warn with reset < 60 min → bridge "wait it out… Keep working on small steps" (`src/tick.ts:745-751`, `src/thresholds.ts:231-244`). 5h/weekly critical (ask-style a/b/c) at `src/thresholds.ts:296-315`.
- SKILL.md also tells the model to save at warn or critical (`skills/checkpoint/SKILL.md:22`) and on auto directives (`:33-35`).

## Q3. Save

- **Model writes:** the template `## Goal / ## Status / ## In flight / ## Next / ## Open questions / ## References` (`src/checkpoint-cli.ts:80-98`). Rules: compose from the current conversation: goal, steps done, exact in-flight step, next step, blocked items, plan/PR/file refs (`skills/checkpoint/SKILL.md:43-48`). Pass `--session-id "$CLAUDE_CODE_SESSION_ID"` and `--body-file` (`:48-52`). No section exists for decisions, constraints, verified facts, files changed or commands to rerun.
- **Goal lock:** lane = `--name` → worktree branch → main checkout's current branch → `default` (`src/checkpoint-cli.ts:176`, `:183`; `src/checkpoint.ts:193-198`). Anchor = newest checkpoint in that lane, live or archive, status `active` or `resumed`, with a Goal section, created or resumed within 14 days (`src/checkpoint.ts:368-386`). If anchor Goal ≠ new Goal after whitespace normalisation, refuse with exit 2 and print both, unless `--goal-changed` (`src/checkpoint-cli.ts:184-200`, `src/checkpoint.ts:356-358`). SKILL.md: first save = user's words verbatim + ≤1 scope line; later saves copy it verbatim (`skills/checkpoint/SKILL.md:50`). No anchor (new lane, or > 14 days) ⇒ no check.
- **CLI frontmatter:** `status: active`, `created_at`, `name` (lane), `session_id` (only if a transcript exists for it, `src/checkpoint-cli.ts:140-144`), `trigger` (default `user_invoked`), `meters` {`context_pct`, `five_hour_pct`, `weekly_all_pct`, `weekly_sonnet_pct`, `weekly_opus_pct`, `five_hour_resets_at`, `weekly_resets_at`} (`:109-126`), `project_root`, `worktree`/`git_branch` if in a linked worktree, `wake_at`, `wake_prompt`, `goal_changed` (`:204-219`); `git_branch` + `git_head` (short) from `git rev-parse` (`src/checkpoint.ts:241-256`). `files_touched` exists in the type (`src/checkpoint.ts:20`) but **nothing writes it** (no other reference in `src/`). Note: `meters.context_pct` uses `resolveUsableContextWindow(ctx.model, cfgSize)` without the harness window (`src/checkpoint-cli.ts:114`), so it can differ from what the hook showed.
- **Previous checkpoint in lane:** every `active` one in the same lane is rewritten into `archive/` with `status: superseded`, body unchanged (`src/checkpoint.ts:231-239`, `:392-420`). Not merged. In this workflow the previous one is usually already archived as `resumed`, so nothing is superseded.
- **Body origin:** written fresh by the model every time; the CLI stores it verbatim (`src/checkpoint.ts:266`, `:173-175`). The CLI reads the old body only to extract its Goal for the lock.

## Q4. After /clear and resume

- **SessionStart(clear/startup/resume):** pointer only (`src/tick.ts:146-148`, `:813-846`): one active → path, created_at, first Goal line, "Run `/cc-pacekeeper:checkpoint resume` to orient from it, or carry on."; several → one row per lane and "Run `pacekeeper-checkpoint resume <name>`…". Pending handoffs are listed (`:849-859`). The body is injected only on `source === 'compact'` (`:142`, `:883-917`).
- **resume:** prints header + full body + footer with **no plugin-side cap or truncation** (`src/checkpoint-cli.ts:289-297`). Adds a wake re-arm note if `wake_at` is in the future (`:303-309`). Then archives it as `resumed` with `resumed_at` and `resumed_by_session` (`:377-385`). Bare `resume` with ≥2 active lanes prints a pick list and archives nothing (`:262-269`). Any truncation of long Bash output is the harness's (GUESS).
- **Verification:** nothing tells the resumed session to re-read files, rerun tests/commands, or compare git state. The printout shows `Git: <branch> @ <head at save>` (`src/checkpoint-cli.ts:294`) but never compares it with the current HEAD. SKILL.md says the opposite: "After running it, you have full orientation — proceed from "Next" unless the user redirects." (`skills/checkpoint/SKILL.md:60`).

## Q5. Information across more than one hop

- The only thing the plugin carries forward on its own is **the Goal section, by refusal**: the CLI doesn't copy it, but refuses a save whose Goal differs (`src/checkpoint-cli.ts:184-200`).
- Save does not read the previous body (beyond Goal), the archive (beyond Goal anchor), `files_touched` (never populated), git diff/status/log (no such calls anywhere in `src/`; only `rev-parse` in `src/checkpoint.ts:211-223`), or the transcript (only for meters/root, `src/checkpoint-cli.ts:109-126`, `:170`).
- Archived bodies are read only by `laneGoalAnchor` (Goal only) and by `newestSince` for the post-compact injection, limited to checkpoints created/resumed this session (`src/checkpoint.ts:321-346`).
- Handoffs persist until archived and are listed at every SessionStart (`src/tick.ts:840-844`).
- **Answer:** if the model leaves a fact out of checkpoint 2, the plugin will not bring it back in checkpoint 3. It returns only if session 3 rediscovers it from the repo, git, or by reading an archived checkpoint by hand. SHOWN.

## Q6. Other things that could make sessions 3-4 slower or lossier

- **Directive contradicts the workflow.** At 90% the model is told "continue on small steps until compaction… Do not start a new session" (`src/tick.ts:1033-1034`). In the /clear workflow, any work done after the save and before /clear is not in the checkpoint, and the next session gets a pointer, not the body (`src/tick.ts:146-148`). SHOWN.
- **"or carry on"** in the banner (`src/tick.ts:827`): if the model doesn't run `resume`, it starts with no body and the checkpoint stays active. SHOWN wording; model behaviour GUESS.
- **Recursive re-summarisation.** Body N+1 is written fresh from a context that holds body N plus new work, with nothing merged or checked (`src/checkpoint.ts:225-267`). Detail can only shrink or drift across hops, except Goal. Mechanism SHOWN; decay rate GUESS.
- **Lane drift bypasses the goal lock.** The lane follows the current branch (`src/checkpoint.ts:193-198`). Planning on `main` and building on a feature branch gives a new lane with no anchor, so Goal is unchecked and the old lane's goal isn't carried (`src/checkpoint-cli.ts:183-188`). If a checkpoint was read directly instead of resumed, two lanes stay active and bare `resume` refuses (`src/checkpoint-cli.ts:262-269`). SHOWN.
- **Subagents told to pause late in a session or late in the week.** Subagent PreToolUse escalates on `snap.maxLevel === 'critical'` for **any** meter (`src/tick.ts:349-354`). The ctx reading comes from `transcript_path`, which the code says is shared with the parent (`src/tick.ts:994-996`), and weekly critical is 85%. With main ctx ≥ 90% or weekly ≥ 85%, every subagent tool call gets the ~415-char pause directive with no debounce, so dispatched work turns into handoffs. The weekly part gets worse across days of heavy-model use. SHOWN (the shared-path premise is the code's own comment).
- **5h auto-loop / bridge say "small steps only".** On a heavy model the 5h block reaching 85% injects "Continue only on small steps until renewal; defer heavy work or new subagent dispatches" (`src/tick.ts:1067`); the bridge says "Keep working on small steps" (`src/thresholds.ts:242`). This can look like slowdown in later sessions within the same block. SHOWN text; effect GUESS.
- **Repeated onboarding.** The ~615-char channel question is injected at every non-compact SessionStart until `channels.asked` is written (`src/tick.ts:152`, `src/channels.ts:26`). Same cost each session. SHOWN.
- **Hook cost grows within a session.** Every tick does `readFileSync` + split of the whole transcript (`src/ctx-tokens.ts:63-71`), sometimes twice (`readMostRecentModel`, `src/tick.ts:170`). Stop's legacy cron scan JSON-parses every line when `session_crons` is absent (`src/tick.ts:463`, `src/keepalive.ts:98-129`). Each tool call spawns 2-3 bun processes (`hooks/hooks.json`). This resets per transcript, so it doesn't grow across /clear. GUESS that /clear starts a new transcript file. Affects latency, not model context.
- **State files.** `debounce.json` is never pruned (no prune in `src/state.ts:62-134`) and gains a key per session and per subagent (`src/state.ts:27-29`). `session-state.json` is pruned after 7 days (`src/session-state.ts:224`, `:239-243`). Both are fully read, parsed and rewritten several times per tick. Small, slow growth. SHOWN.
- **Archive growth.** One file per save/resume; read in full by `laneGoalAnchor` on every save (`src/checkpoint.ts:380`). Pruned only by manual `cleanup --apply` (`src/checkpoint-cli.ts:404-454`). Negligible at 4 sessions. SHOWN.
- **Keepalive.** Wanted only while a checkpoint or handoff is pending (`src/keepalive.ts:250-251`, `src/tick.ts:457-458`). In this flow that is the window between save and resume. The directive (~530 chars) repeats at most every 30 min (`src/tick.ts:454-455`). A waiter started in session N carries session N's id (`src/idle-wait.ts:48-51`); what happens to it after /clear is harness behaviour (GUESS).
- **Coverage check ignores lanes.** `coveredLevel` uses the newest active checkpoint of any lane (`src/tick.ts:665-666`) despite the comment saying "default lane". This only affects 5h/weekly reminders. SHOWN.
- **Stale handoffs** are listed at every SessionStart and in post-compact blocks until archived (`src/tick.ts:840-844`, `:891-895`). SHOWN.

---

## Where information can be lost

- SHOWN: Body is model-written fresh each hop; no merge with the previous body, archive, git or files (`src/checkpoint.ts:225-267`, `src/checkpoint-cli.ts:134-226`).
- SHOWN: Only Goal is protected (goal lock); Status/In flight/Next/decisions have no carry-forward check (`src/checkpoint-cli.ts:178-200`).
- SHOWN: Template has no slot for decisions, constraints, rejected options, verified facts, or commands/tests (`src/checkpoint-cli.ts:80-98`).
- SHOWN: Work done after the save and before /clear ("continue on small steps") is not in the checkpoint (`src/tick.ts:1033-1034`).
- SHOWN: After /clear the new session gets a pointer plus first Goal line, not the body; it must choose to run `resume` (`src/tick.ts:813-827`).
- SHOWN: `files_touched` is never populated (`src/checkpoint.ts:20`; no writer in `src/`).
- SHOWN: Resume doesn't prompt re-verification of files, tests or git HEAD vs `git_head`; SKILL.md says "proceed from Next" (`src/checkpoint-cli.ts:289-297`, `skills/checkpoint/SKILL.md:60`).
- SHOWN: Branch change ⇒ new lane ⇒ goal lock off for that lane (`src/checkpoint.ts:193-198`, `:368-386`).
- SHOWN: With main ctx ≥ 90% or any meter critical, subagents are told to pause at their next tool call; their work sits in handoffs (`src/tick.ts:349-354`).
- GUESS: A summary written at 90%+ context is less complete than one written earlier.
- GUESS: Harness truncation of long Bash output could cut a long `resume` printout; the plugin itself doesn't cap it.
- GUESS: The model may "carry on" from the banner without resuming, leaving the checkpoint active and the new session uninformed.

## Where load grows

- SHOWN: Heartbeat ~100 chars on every prompt and ≤ every 5 min of tool calls; constant per session, reset by /clear (`src/tick.ts:299-314`, `:328-333`).
- SHOWN: Onboarding ~615 chars at every non-compact SessionStart until answered (`src/tick.ts:152`).
- SHOWN: SubagentStart contract ~1140 chars per subagent (`src/agent-budget.ts:196-220`); pause directive ~415 chars on every subagent tool call once critical (`src/tick.ts:353-354`).
- SHOWN: Keepalive directive ~530 chars, ≤ once per 30 min while a checkpoint is pending (`src/tick.ts:449-474`).
- SHOWN: Hook I/O is O(transcript size) per tick (full transcript read), so it grows within a session (`src/ctx-tokens.ts:63-71`).
- SHOWN: `debounce.json` grows without pruning (`src/state.ts:62-134`); `session-state.json` is bounded at 7 days (`src/session-state.ts:224`).
- SHOWN: Archive grows by one file per hop; read on each save (`src/checkpoint.ts:380`).
- SHOWN: "Small steps / defer heavy work" instructions from the auto-loop and bridge once the 5h block is high (`src/tick.ts:1067`, `src/thresholds.ts:242`).
- GUESS: Checkpoint bodies may get longer per hop (more Status bullets), raising resume cost; nothing in the plugin caps or trims them on the resume path.
- GUESS: Weekly meter climbing past 70/85% over several heavy sessions adds critical-level behaviour (subagent pauses) that session 2 didn't have.
