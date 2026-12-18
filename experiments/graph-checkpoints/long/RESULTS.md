# Long-horizon test: 16 save, clear, resume cycles

Question: in Mo's workflow (long sessions to about 90% context, save, `/clear`, resume fresh, repeat), does an object graph checkpoint keep recall better than the markdown body?

## Setup

- `world.py world 16 7` builds a synthetic 16-session task: 49 subtasks with dependencies (30% referenced by codename only), 23 decisions (some reversed), 24 bugs, 14 settings with changing values and reasons, 10 constraints (some amended), 12 questions, 11 rejected approaches, owner and reviewer changes, reopened work. About 122K chars of noisy transcript per session (306 events in total). `truthNN.json` holds the exact state after each session.
- Markdown arm: a fresh model reads the last checkpoint and that session's transcript, then writes a new body using the plugin's real template and goal-lock rule (`brief.sh md`).
- Graph arm: the same inputs, but the model writes edit operations (`add`, `set`, `link`, `supersede`, `next`...) that `cli2.ts apply` validates and merges into the graph; `cli2.ts render` turns it into the text the next session reads (`brief.sh graph`).
- Recall: at cycles 4, 8, 12 and 16 a fresh reader sees only the checkpoint and answers 53 to 57 questions with exact keys (`qa.py`), graded correct, stale, unknown or wrong. `probe.py` counts how many current-truth tokens and stale values appear in each checkpoint.
- One run per arm.

## Results

| Cycle | md chars | graph render chars | graph ops per save |
|---|---|---|---|
| 1 | 4,833 | 1,644 | 3,051 |
| 4 | 14,258 | 4,595 | 2,723 |
| 8 | 26,738 | 7,697 | 3,819 |
| 9 | 30,754 | 8,572 | 3,416 |
| 12 | 41,944 | 11,033 | 3,020 |
| 16 | 61,356 | 12,901 | 1,837 |

- Both arms kept 100% of current-truth tokens at every cycle (245/245 at cycle 16). Markdown also kept stale values in prose; the graph keeps them only as labelled `(was ...)` lines.
- Recall (fresh reader): cycle 4 md 52/53, graph 51/53; cycle 8 md 56/57, graph 57/57; cycle 12 md 55/57, graph 57/57; cycle 16 md 56/57, graph 57/57. No stale answers in either arm. Every markdown miss was a dependency of a finished subtask: once work was done, markdown stopped saying what it had depended on. The graph keeps that as an edge.
- Cycle 4 graph misses came from a render that showed only unmet dependencies. I changed the render after cycle 5 to list all of them (`after S-01 (done)`). The graph data was correct throughout (19/19 dependencies matched truth).
- Markdown crossed 30K chars at cycle 9. Claude Code shows Bash output inline only up to about 30K (https://code.claude.com/docs/en/tools-reference, "Output limits"); past that the model gets a 2K preview and a file path. At cycle 16 the markdown Next section starts at char 41,287 and Status is 38,718 of the 61,356 chars.
- Save cost: markdown writer wall time went from 51s (cycle 7) to 101s (cycle 16), tokens from 250K to 285K. Graph writer stayed at 17 to 26s and 231K to 243K.
- A grader bug (a bare number key did not match "44735ms") marked one answer wrong in both arms at cycle 12. Fixed in `qa.py`; all quizzes regraded; sanity checks still pass (perfect answers score full marks).

## Reading

Markdown holds up on recall in this test. The graph's real gains are size (about a fifth by cycle 16), a flat save cost, history kept by code instead of rewritten, and structured links that do not fade when work finishes.

## Limits

- One run per arm; one or two questions apart may be noise. Size and save-time trends are steady.
- Writers were fresh models reading one transcript, not a model at 90% of a 1M context. The real end-of-context rewrite is probably lossier and grows faster per hop.
- The task is synthetic. The markdown writer noticed the fake code and added its own commentary, which inflated its size.
- The plugin was not run end to end, and the repo test suite was not run (it needs `bun install`).

See `flow-trace.md` for the code trace of the plan-plus-three-builds flow, and `flow-page.html` for the diagram page.
