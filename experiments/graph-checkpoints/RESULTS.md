# Object graph checkpoints vs markdown: a small experiment

Status: prototype only. Nothing here is wired into the plugin. Not for merge.

## Question

Would cc-pacekeeper resume long, complex tasks better if a checkpoint were an
object graph (typed nodes and edges) instead of the current markdown body with
YAML frontmatter?

## What exists today (for reference)

- A checkpoint is one `.md` file in `<project-root>/.claude-checkpoints/`:
  hand-rolled YAML frontmatter (meters, lane, git HEAD, session id) plus a
  markdown body with Goal / Status / In flight / Next / Open questions /
  References (`src/checkpoint.ts`, `skills/checkpoint/SKILL.md`).
- Each save is a full rewrite of the body by the model. The only structural
  guard is the goal lock in `verbSave` (`src/checkpoint-cli.ts`), which refuses
  a changed `## Goal` section unless `--goal-changed` is passed.
- After compaction, `buildPostCompactContext` (`src/tick.ts`) re-injects the
  body capped at 8000 chars (`POST_COMPACT_BODY_CAP`).

## Prototype (`src/`)

- `graph.ts`: node types goal, constraint, subtask, decision, rejected,
  question, finding, file, next; edges depends_on, resolves, touches,
  supersedes, part_of, blocks.
- Saves are **ops**, not rewrites: the model emits `add` / `update` / `link`
  ops and code applies them. Untouched nodes are never re-emitted, so they
  cannot drift. The goal node is immutable in code. Re-adding an existing id
  is treated as an update (dedup). Exactly one `next` node survives a save.
- `readySubtasks()` gives the ready set (open subtasks with no open
  dependency), the same idea as beads' `bd ready`.
- `render(g, 'full' | 'open')`: `full` renders everything as markdown; `open`
  drops finished work and resolved questions to save space.
- `cli.ts`: `apply`, `render`, `tokens`. `graph.test.ts`: 5 tests, all pass
  with `bun test src/graph.test.ts` (no dependencies needed).

## Method

- Scenario (`scenario/`): a synthetic 6-session task ("per-project threshold
  overrides via .pacekeeper.json") with 3 user constraints, 7 subtasks, 3
  questions resolved along the way, 2 rejected approaches, one parked bug, one
  deferred subtask, a mid-task correction of the PR target, and an
  interruption in the middle of the last subtask.
- Two arms, two independent runs each (md-a, md-b, graph-a, graph-b). Each
  cycle, a fresh model (Claude, via a subagent with no other context) got only
  the previous checkpoint plus that session's log and wrote the next
  checkpoint. Markdown arm: the plugin's real save template plus goal lock.
  Graph arm: the op schema. 6 cycles per run, so the final checkpoint has been
  through 6 save/resume hops.
- Evaluation: (1) size per cycle, (2) save output size per cycle, (3) a
  16-fact keyword retention probe (`retention.sh`), (4) 13 recall questions
  (`scenario/questions.json`) answered by a fresh reader given only the final
  checkpoint (markdown, graph full view, graph open view).
- Sizes are characters. Tokens were approximated as chars/4; the real Claude
  tokenizer was not used.

## Results

Checkpoint size after each cycle (chars):

| cycle | md-a | md-b | graph full a | graph full b |
|---|---|---|---|---|
| 1 | 3204 | 3286 | 3309 | 3256 |
| 2 | 5075 | 5433 | 5740 | 5474 |
| 3 | 6341 | 6645 | 7565 | 8201 |
| 4 | 8014 | 8215 | 9331 | 10113 |
| 5 | 9243 | 8946 | 10979 | 12319 |
| 6 | 11022 | 11040 | 12798 | 14643 |

Graph "open" view at cycle 6: 8310 (a), 11117 (b).

Output the model had to write per save: markdown grows with every cycle
(3.2K to 11K, total about 43K per run) because each save rewrites everything.
Graph op replies stay roughly flat (3.9K to 6.9K, total about 30K and 32K):
about 28% less output, and the cost does not grow with task length.

Op errors: 1 in 24 graph saves (a link to a node the same save had removed),
skipped harmlessly. No JSON parse failures.

Keyword retention at cycle 6: 16 of 16 facts present in all six artifacts.

Recall (13 questions, my grading):

| artifact | score | misses |
|---|---|---|
| md-a | 13/13 | none |
| md-b | 13/13 | none |
| graph full a | 12.5/13 | q1 next step put verification first |
| graph full b | 13/13 | none |
| graph open a | 11/13 | q11 (done work, dropped by design); q13 hedged |
| graph open b | 12/13 | q11 (dropped by design) |

On q1 every reader gave the first item of a longer "next" list. All six
checkpoints still contained the version bump, commit and PR steps.

## What the numbers say

1. **No recall advantage for the graph at 6 cycles.** Markdown with the goal
   lock kept every fact. The fear that markdown "forgets" did not show up at
   this length.
2. **Markdown's failure mode here is bloat, not loss.** Every markdown run
   passed the plugin's 8000-char post-compaction cap by cycle 4, so
   today the tail of the body would be cut after
   compaction (`body.slice(0, bodyCap)` in `buildPostCompactContext`). In
   both cycle-6 markdown files `## Next` starts at about 7.5K chars, so most
   of Next, plus Open questions and References, would be cut. That is a real,
   current problem, independent of format.
3. **The graph's real wins are structural:** constant-size saves, untouched
   facts that cannot be rewritten, a goal lock enforced by code, dedup, a
   queryable ready set, and partial loading (the open view) that can be fit to
   a budget.
4. **The graph's costs:** the full render was 16 to 33% bigger than markdown,
   it is more code and more schema for the model to follow, and it does not
   stop the model from inventing extra "next" work. Both arms grew the Next
   list with self-added verification steps.

## Prior art

- Anthropic, "Effective harnesses for long-running agents"
  (https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents):
  the feature list is JSON because "the model is less likely to
  inappropriately change or overwrite JSON files compared to Markdown files";
  agents only flip a `passes` field. Free-text progress notes and git history
  stay alongside it.
- beads by Steve Yegge (https://github.com/steveyegge/beads): a dependency
  graph issue tracker for agents, meant to replace markdown plans; `bd ready`
  lists work with no open blockers.

Both point the same way as these results: structure helps most for the parts
the model should not rewrite (task list, status, dependencies), while prose is
fine for orientation.

## Suggested direction (not built)

A hybrid rather than a switch:

- Keep the markdown file as the thing a human and the model read.
- Store the durable parts (constraints, subtasks with status and deps,
  decisions, rejected approaches) as structured data, updated by ops.
- Render markdown from it, and on post-compaction inject a budgeted view
  (open work first, done work summarized) that always fits under 8000 chars.

A cheaper first step would be fixing the cap problem alone: render Next and
Constraints first so truncation hits the oldest status, not the next step.

## Not tested

- Real long sessions with real compaction (all transcripts are synthetic and
  condensed; 6 cycles, one scenario).
- More than 6 cycles, where markdown rewrites may start losing facts.
- The real tokenizer (chars/4 only).
- Multiple concurrent sessions writing the same checkpoint.
- Any change to the plugin itself; the repo's full test suite was not run for
  this branch.

## Files

- `src/`: prototype and its tests.
- `scenario/`: goal, six session logs, questions with answer keys.
- `make-prompt.sh`, `step.sh`, `retention.sh`: harness.
- `runs/`: every prompt, reply, graph JSON, render and QA answer.
