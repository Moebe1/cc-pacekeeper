---
name: checkpoint
description: Save, resume, show, list, or clean up cc-pacekeeper checkpoint files. Use when limits are nearing, before context compaction, to preserve in-flight work for resumption in a fresh session, or to orient a new session from a previously saved checkpoint. To orient from or pick up a checkpoint, ALWAYS run the `resume` verb — never open/Read the .md file directly, because `resume` also archives it (marks it resumed and moves it to archive/) so a stale checkpoint isn't re-surfaced next session; reading the file skips that archival and leaves it dangling. Checkpoints live in the project's .claude-checkpoints/ and the user controls commit/ignore/delete via git.
---

# /cc-pacekeeper:checkpoint

Persistent resumable handoff files for cc-pacekeeper. All operations run via the shim `pacekeeper-checkpoint` (added to PATH while the plugin is enabled).

## Lanes

Checkpoints are organized into named **lanes** — parallel active checkpoints that don't supersede one another. A lane defaults to the sanitized current git branch name (lowercase, non-`[a-z0-9]` runs collapsed to `-`), or `default` outside a repo / on detached HEAD; from a linked worktree it is the *worktree's* branch, not the main checkout's, even though the file is written at the main repo root. Pass `--name <slug>` to `save` to pick a lane explicitly.

Saving into a lane only supersedes the *previous active checkpoint in that same lane* — actives in other lanes are left untouched. This is what lets you keep a checkpoint alive on `main` while iterating on a feature branch in a worktree, for instance.

Legacy checkpoints saved before lanes existed have no `name` in frontmatter; they're treated as belonging to the lane derived from their `git_branch` (or `default` if that's also absent) — never a hard error.

## Verbs

| Verb | When to use |
|---|---|
| `save --ops-file <path> [--name <slug>] [--goal-changed]` | **Preferred save.** Sends only what changed, as edits to the lane's graph (see Save flow). User wants to preserve current state. Limits nearing critical. When the context meter is at warn or critical (compaction is coming; after it runs, pacekeeper re-injects this checkpoint automatically). End of a working session. Lane defaults to the current branch. |
| `save --body-file <path> [--name <slug>] [--goal-changed]` | Markdown save: the whole checkpoint rewritten as markdown. Still supported; use it when the user asks for markdown. |
| `resume [name\|N] [--worktree] [--quiet]` | New session in a project that has active checkpoints. Bare `resume` picks the sole active lane, or lists all lanes and asks you to choose if there are several (nothing is archived in that case). `--worktree` re-enters (or creates) a worktree for the resumed checkpoint afterward. `--quiet` marks it resumed without printing it, for when the checkpoint is already in this session (after `/clear`). |
| `peek <name\|N>` | Preview a checkpoint's view without archiving or mutating anything — use when checking a lane before committing to resume it. |
| `show [<id>] [--lane <name\|N>] [--all] [--page N]` | Read the lane's current checkpoint (active, or already resumed) without archiving. Bare: the resume view. `<id>`: one graph item with its links and history. `--all`: everything, page by page. Use it before a graph save to see current ids and statuses, and whenever the resume view says something was not shown. |
| `list [--archived]` | User asks "what checkpoints do I have here?" or wants to choose a non-default lane to resume. Shows index, lane name, branch, worktree, age, and first Goal line. |
| `discard [name\|N] [--reason …]` | User says a checkpoint is no longer relevant; mark superseded without resuming. |
| `cleanup [--older-than Nd] [--apply]` | Periodic tidy, lane-aware: the newest checkpoint in each lane is never marked stale, even past the threshold. Dry-run first; only pass `--apply` after user confirms. |
| `handoffs list` | Show pending subagent budget-pause handoffs (agent_id, type, trigger, age). |
| `handoffs write <agent_id>` | Used by a paused subagent to write its handoff file (Goal / Done / Next / Files touched). |
| `handoffs archive <agent_id>` | After re-dispatching (or explicitly dropping) a paused handoff's work, archive it so it isn't re-surfaced. Never `mv` handoff files by hand. |
| `doctor [--network]` | User asks "is pacekeeper working?", meters are missing from the status line, or after install/upgrade. Prints ✓/⚠/✗ environment checks with fixes; `--network` also tries a live usage fetch. Pass `--transcript <current transcript path>` when you have it, to also validate transcript-format assumptions. |

## Auto-save (no asking)

When the 5-hour block crosses the configured auto buffer (`auto.five_hour_pct`, default 85) or context hits critical, the pacekeeper tick injects a directive to **save immediately without asking the user** — full-auto is the design. Follow it: compose the save (graph edits by preference, see Save flow) and run `save` right away. An auto-save follows the same checklist and rules as any other save: saving quickly is no reason to leave anything out (with `--wake-at`/`--wake-prompt` when the directive supplies them), then keep to small steps until the block renews. The wake one-shot it schedules delivers a `[pacekeeper-resume]` prompt after reset; on that prompt, run `resume` (this consumes/archives the checkpoint even in-session) and re-dispatch any pending handoffs, archiving each once absorbed.

## Clear mode

`checkpoint.resume_mode` in the config is `compact` by default: at critical context you save, keep to small steps, and Claude Code compacts (pacekeeper re-injects the checkpoint afterwards). With `clear`, the critical-context directive instead asks you to save, finish only the step already in progress, save again with what changed, and tell the user the checkpoint is ready for `/clear`. Do exactly that: no new work after the second save, and say plainly that they can `/clear` now and the fresh session will start from the checkpoint.

## Handoffs

Paused-subagent handoff files live in `<project-root>/.claude-checkpoints/handoffs/` (archived ones in `handoffs/archive/`), named `<agent_id>.md`. A subagent that hits its budget pause point writes one and returns `PAUSED-BUDGET <agent_id>`. The files are the registry — always operate on them via the `handoffs` verbs above, never with raw file moves. The SessionStart banner and the auto-wake orientation both list pending handoffs so nothing dangles.

## Save flow

A checkpoint is the only thing a fresh session will know about this work. Whatever is not in it is lost when the context is cleared or compacted. So a save must be **complete** and **true**: it carries forward everything still relevant, and it records only what this session actually established.

### Before you write anything

1. If this lane already has a checkpoint, run `pacekeeper-checkpoint show --session-id "$CLAUDE_CODE_SESSION_ID"` (add `--lane <name>` if needed) to see its current items, ids and statuses. Do not work from memory of an earlier view.
2. Go back over the session since the last save (or since the start), message by message, and list what changed. Use the checklist below. Every user message that set a rule, made a choice, answered a question or changed direction must end up recorded.

### What must be recorded (checklist)

Record each of these that exists. If a kind does not apply, record nothing for it; never invent an item to fill a kind.

- **Goal:** the user's request in their own words, quoted verbatim, plus at most one line of scope. Only on the first save in a lane (it is locked after that; see below).
- **Constraints and rules** the user set (what to do, what never to do, limits, standards), in the user's words where they gave them.
- **Settings and values** in use: names, numbers, versions, ids, URLs, flags, thresholds. Record the exact value, not a description of it.
- **Decisions:** what was chosen, the value, and why. When a decision is reversed, supersede it so both the new choice and what it replaced stay on record.
- **Rejected approaches:** what was tried or considered and ruled out, and why, so it is not retried.
- **Work items** (tasks): every step that is planned, in progress, blocked, parked, done or dropped, with its status, and its **dependencies**: what it depends on, what blocks it, which workstream it belongs to, and which files or systems it touches.
- **The exact step in progress:** what you were in the middle of, precisely enough that a fresh session can continue without redoing it (file, function, command, the part already done and the part not).
- **Findings:** bugs, errors, test results, measurements, surprises, and where they are (file and line, command, URL).
- **Files and references:** every file, branch, PR, issue, doc, command or URL the work depends on, with what it is for.
- **Questions:** every question put to the user that is still open, and every answered one with the user's answer.
- **Next:** the next concrete step, and what it waits on.

### Rules that keep it complete and true

- **Carry forward, never drop.** An item stays until the session explicitly closes it. Close it by status, with the reason, only when it really closed: `done` when the work was finished and checked, `answered` with the answer, `fixed` with where, `cancelled` or `deferred` only when the user dropped or parked it. Never remove, cancel or shorten an item to make the checkpoint smaller: size is handled by pacekeeper (the resume view puts live work first and `show` prints the rest). In a graph save, items you do not mention are kept as they were, so send edits only for what changed.
- **No assumptions.** Record what the session established: what the user said, what you saw in files, and what this session's own tool results and command output showed. Those count as established without re-checking: a commit or merge in git output, a file you read or edited, a test run and its result, a command's output. Do not mark them unverified. Mark unverified only what was not shown: something inferred, recalled from memory, not re-checked after a later change, partly tested, or claimed (by you, the user's paste, a log or someone else) with no tool result showing it. Say in one short line what is unconfirmed and how to check it (`"unverified": "tests not run since the refactor; run bun test"`). Mark the specific items; never add a blanket item telling the next session to distrust everything. Do not fill a gap with a guess, and do not mark work `done` on the strength of an intention or a plan.
- **Keep every field true.** When an item changes, update each of its fields that no longer holds in the same edit: a new status needs its new reason (`why`), the step in progress moving to another file or function needs a new `where`, a checked item needs `"unverified": ""`. In a graph save, a status change on a task, question, finding or workstream moves its old `why` and `unverified` to history unless the same edit sends them again, so send them again if they still hold; the save prints which fields it moved.
- **Exact over summary.** Keep exact values, names, paths, error messages and the user's own wording. A summary that loses a value is a lost value.
- **One item, one fact.** Do not merge separate decisions, tasks or questions into one line; give each its own item so its status and links can change on their own.
- **Dependencies are part of the record.** For every open task, say what it depends on and what blocks it. A blocked task must name its blocker.

### Graph save (preferred): send only what changed

Write the edits as a JSON array to a temp file and run:

```bash
pacekeeper-checkpoint save --ops-file /tmp/pk-ops.json --trigger user_invoked --session-id "$CLAUDE_CODE_SESSION_ID"
```

The CLI applies the edits to the lane's current graph, checks them, renders the markdown view and saves both in one checkpoint file. It reads common near-misses the way they were meant (`"in-progress"`, `"completed"`, type `bug`, a flat `{"op":"set","id":"T4","status":"done"}`, one edit per line), so use the shapes below and do not spend a save re-checking spelling. If anything is still wrong (unknown id, unknown status, missing field) it lists every problem with an example of the right shape, saves **nothing**, and exits 2: fix those edits and run the same save again. Never drop an edit to make an error go away. Warnings (such as a blocked task with no blocker, or a field it did not recognise) do not stop the save, but fix them in the next save.

Item ids are short and stable: letters, digits and `- _ . : / #` (for example `T12`, `D-upload-format`, `Q3`). Reuse an item's id for every later change to it. Types: `goal`, `constraint`, `setting`, `decision`, `rejected`, `workstream`, `task`, `question`, `finding`, `reference`, `note`. Statuses: `open`, `in_progress`, `blocked`, `done`, `deferred`, `cancelled`, `current`, `superseded`, `answered`, `fixed`. Fields (all text): `text` (required), `status`, `value`, `owner`, `why`, `where` (file, line, URL), `answer`, `unverified` (what is unconfirmed; set it to `""` once checked). Links: `depends_on`, `blocked_by`, `part_of`, `touches`, `supersedes`, `relates`, and `blocks` (stored as the reverse `blocked_by`). A link can also go inside the item it starts from, as a key with one id or a list (`"depends_on": ["T2","T3"]`, `"blocks": "T7"`), and may name an item added later in the same save.

| Edit | Shape |
|---|---|
| Add an item | `{"op":"add","node":{"id":"T4","type":"task","text":"Add retry on 503","status":"open","where":"src/upload.ts","depends_on":["T2"]}}` |
| Change an item | `{"op":"set","id":"T4","set":{"status":"in_progress"}}` (old status, value, owner and answer are kept as history) |
| Link two items | `{"op":"link","from":"T4","to":"T2","type":"depends_on"}` |
| Remove a link | `{"op":"unlink","from":"T4","to":"Q1","type":"blocked_by"}` |
| Reverse a decision | `{"op":"supersede","old":"D1","node":{"id":"D2","text":"Upload format","value":"Parquet","why":"finance asked on the call"}}` |
| Set the next step | `{"op":"next","text":"Finish multipart upload in T4","task":"T4"}` |
| Delete a note, reference or the next step | `{"op":"remove","id":"N3"}` (other types are closed by status, never deleted) |

The **first graph save in a lane** must add the goal (`{"op":"add","node":{"id":"GOAL","type":"goal","text":"<the user's request, verbatim>"}}`) and everything on the checklist. If the lane's last checkpoint was markdown, the CLI starts the graph from that checkpoint's Goal; add everything else from it that is still relevant as items in the same save, so nothing is lost in the switch.

### Markdown save

When invoked without `--body`, `--ops` or stdin, the CLI prints a markdown template and exits 2. Fill every section from the checklist (Goal / Constraints / Status / In flight / Next / Decisions / Open questions / References; state dependencies and blockers for each open step), then write it to a temp file and pass `--body-file <tmpfile>` (or pipe it on stdin) so YAML-unfriendly content (colons, hashes) is safe. A markdown save rewrites the whole checkpoint, so it must repeat everything still relevant from the previous one. The same rules apply: carry forward, no assumptions (write `UNVERIFIED:` and what to check), exact values.

### After saving: check nothing is missing

Run `pacekeeper-checkpoint show --all` (with `--lane <name>` when more than one lane is active; add `--page 2` and so on when it says there are more pages) and compare it with the list you made in step 2 of "Before you write anything". Every item on that list must appear with the right status, value and links. If anything is missing or wrong, save again with the fix right away (another graph save with just those edits, or a corrected markdown save). Only then report the saved checkpoint to the user.

### The Goal is locked per lane

On the first save in a lane, record the user's request in their own words, quoted verbatim, plus at most one line of scope. After that the goal does not change: a graph save keeps it automatically, and a markdown save must copy the lane's Goal **verbatim** (no paraphrase, progress notes, ETAs or quotes; those go under Status). The CLI refuses a markdown save whose Goal differs, and a graph edit to the goal. Pass `--goal-changed` only when the user explicitly redirected the work in this session; a graph save may then `set` the goal's `text` (the old goal is kept in its history), and the checkpoint records `goal_changed: true`. Never pass the flag to make an error go away.

**Always pass `--session-id "$CLAUDE_CODE_SESSION_ID"`** (Claude Code exports it to the Bash tool; it matches the hook's `session_id`). The CLI finds the session transcript from that id, so frontmatter captures live meter readings and the checkpoint is anchored to the project root; `--transcript-path <path>` is only needed to override that. <!-- Anchoring: transcript cwd → --cwd → git root → process cwd; refuses transient dirs so the file lands where git can track it. -->

> **Anchoring is internal mechanics — never mention `/tmp`, root resolution, or anchoring to the user. Just save and report the saved checkpoint path.**

The body or ops temp file's location does **not** affect where the checkpoint is written. If `save` can only resolve a transient dir it refuses and exits non-zero; re-invoke with `--cwd <project-root>`.

## Resume flow

**Always resume via the CLI — never by reading the `.md` file yourself.** `pacekeeper-checkpoint resume` prints the body of the target active checkpoint **and archives it** (status `resumed`, moved to `archive/`, with `resumed_at` and — if `--session-id` was passed — `resumed_by_session` recorded). Reading the file directly gives you the same text but skips the archival, so the checkpoint stays `active` and gets re-surfaced on the next SessionStart as if it were never picked up. If the SessionStart banner shows an active checkpoint, run `resume` to orient — do not Read the path it prints. After running it, you have full orientation — proceed from "Next" unless the user redirects.

**What `resume` prints.** A graph checkpoint prints its view: Goal, Next, live work (in progress, blocked, open, with dependencies and blockers) and open questions always in full, then constraints, settings, decisions, rejected approaches, findings and the rest while they fit `checkpoint.resume_budget_chars` (default 25,000 characters, under the ~30,000 that Claude Code shows inline). A markdown checkpoint that fits prints unchanged; a longer one keeps Goal, Next, In flight and Open questions whole and the newest part of Status. When anything was left out, the view ends with a line naming it: run `pacekeeper-checkpoint show <id>` or `show --all` for those parts before relying on them. The file always holds everything.

**After `/clear`.** With `checkpoint.inject_on_clear` on (the default), pacekeeper puts the lane's active checkpoint into the fresh session itself, shortened to fit, and leaves it active. Follow its instruction: run `resume <lane> --quiet --session-id "$CLAUDE_CODE_SESSION_ID"` to mark it resumed without printing it again (or plain `resume <lane>` when it says the view was shortened), then continue from Next.

If a single lane is active, bare `resume` picks it. If multiple lanes are active, bare `resume` lists them and asks the user to pick — nothing is archived until you re-run `resume <name>` or `resume N` with a specific lane. Use `peek <name|N>` first if you just want to preview a lane without committing to resuming it.

**Worktree provenance:** run `resume <name> --worktree` when the user wants to switch into the checkpoint's original working tree. It prints the checkpoint's recorded `worktree` path if that directory still exists; otherwise it creates a fresh worktree for the checkpoint's `git_branch` (under `.worktrees/<branch>` at the repo root) and prints that path, or explains why it couldn't (e.g. the branch is checked out elsewhere already). Re-enter the printed path with `EnterWorktree`. Do this silently; don't narrate the worktree mechanics to the user.

## Cleanup safety

`cleanup` defaults to dry-run. **Always show the user the dry-run output and get confirmation before re-running with `--apply`.** The `--apply` flag will:

- Move live files with `status: active` older than `stale_after_days` (config default 14) into `archive/` with `status: stale`
- **Permanently delete** archive files older than `archive_keep_days` (config default 90)

Files in the project's working tree — if the user committed any to git, those are recoverable; uncommitted ones aren't. Surface this before applying.

## File locations

When the project is a git repo, checkpoints live at the repo root.

| Path | Purpose |
|---|---|
| `<project-root>/.claude-checkpoints/*.md` | Live (active or stranded-orphan) checkpoints |
| `<project-root>/.claude-checkpoints/archive/*.md` | Resumed / superseded / stale checkpoints |
| `~/.config/cc-pacekeeper/config.json` | Thresholds, debounce, checkpoint cleanup ages, `checkpoint.resume_budget_chars`, `resume_mode`, `inject_on_clear` |

## Tip

Suggest adding `.claude-checkpoints/` to the project's `.gitignore` unless the user explicitly wants checkpoints committed.
