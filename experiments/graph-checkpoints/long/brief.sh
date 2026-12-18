#!/usr/bin/env bash
# brief.sh <md|graph> <cycle>  -> prints the instructions for that cycle's writer agent
set -euo pipefail
arm=$1; n=$2; H=$(cd "$(dirname "$0")" && pwd); p=$((n-1)); nn=$(printf %02d "$n"); pp=$(printf %02d "$p")
T="$H/runs/transcripts/session$nn.txt"
echo "You are taking part in an experiment that simulates one Claude Code session in a very long engineering task. Play it straight: you are the Claude that did this session's work and must now save a checkpoint, because the context window is nearly full. The user will then clear the session, and a brand-new session that sees ONLY your checkpoint will carry on. Anything it needs must be in the checkpoint."
echo
echo "Read only the files named below. Do not open, list or search any other file or directory, and do not use scripts or grep to skim: read files with the Read tool, in chunks with offset/limit until you reach the end."
echo
if [ "$n" -gt 1 ]; then
  if [ "$arm" = md ]; then echo "1. At the start of this session you resumed this checkpoint. Read all of it: $H/runs/md/cycle$pp.md"
  else echo "1. At the start of this session you resumed this checkpoint (rendered from a graph). Read all of it: $H/runs/graph/cycle$pp.render.md"; fi
else echo "1. This is the first session; there is no earlier checkpoint."; fi
echo "2. This is everything that happened in this session, a long transcript. Read all of it, start to end: $T"
echo
if [ "$arm" = md ]; then cat <<R
3. Write the checkpoint body to $H/runs/md/cycle$nn.md with the Write tool. Rules (from the cc-pacekeeper checkpoint skill, unchanged):
- Use exactly these sections: ## Goal, ## Status, ## In flight, ## Next, ## Open questions, ## References.
- Compose it from what you know: the explicit goal, the steps already done, the exact in-flight step, the next concrete step, anything blocked on user input, plus relevant plan/PR/file references.
- The Goal section is locked per lane. On the first save, write the user's request in their own words, quoted verbatim, plus at most one line of scope. On every later save, copy the Goal from the resumed checkpoint VERBATIM; progress, scope changes and user quotes go under Status.
- The next session sees only this checkpoint, so anything it still needs must be in it: carry forward everything from the resumed checkpoint that still matters, updated with this session's changes.
4. Reply with only: DONE <number of characters you wrote>.
R
else cat <<R
3. Save the checkpoint as graph ops. The checkpoint is a graph; you never rewrite it. You write a JSON array of ops; code applies them to the previous graph, and every node you do not touch is kept exactly as it was. So send only what changed or is new this session.
   Ops:
   {"op":"add","node":{"id":"S-07","type":"subtask","text":"kestrel: validate webhook signatures","status":"open"}}
   {"op":"set","id":"S-07","set":{"status":"done"}}            (set changes any of: text, status, value, owner, why, where, answer; old values are kept as history automatically)
   {"op":"link","from":"S-07","to":"W1","type":"part_of"}       (edge types: depends_on, blocked_by, supersedes, part_of, touches, relates)
   {"op":"unlink","from":"S-07","to":"S-03","type":"depends_on"}
   {"op":"supersede","old":"D-03","node":{"id":"D-09","text":"event bus","value":"nats","why":"..."}}   (a reversed decision or replaced rule: old one is kept and marked superseded)
   {"op":"next","text":"the very next concrete step","subtask":"S-07"}   (exactly one per save; replaces the previous next)
   Node types: goal, constraint, workstream, subtask, setting, decision, rejected, question, finding, next, note.
   Statuses: open, in_progress, blocked, done, deferred, cancelled (subtasks); current, superseded (decisions); open, answered (questions); open, fixed (bugs).
   Conventions: use the task's own ids (S-07, D-03, K-02, C-04, F-05, Q-02, R-01, W3) as node ids. Goal node id G, text = the user's request verbatim; it is locked after the first save. Settings: type setting, text = name, value = current value with unit, why = reason for the last change. Rules: type constraint, value = the variable part if any. Workstreams: type workstream, owner = reviewer. Decisions: type decision, text = topic, value = choice, why = reason. Rejected approaches: type rejected, why = reason. Bugs: type finding, text = cause, where = file:line, value = fix commit once fixed. Questions: answer = the user's answer. Subtasks: link part_of to their workstream, depends_on to prerequisites; a blocked subtask must have a blocked_by edge to the bug, question or subtask blocking it (it is removed automatically when you set another status).
4. Write the ops to $H/runs/graph/cycle$nn.ops.json, then run:
   bun $H/cli2.ts apply $( [ "$n" -gt 1 ] && echo "$H/runs/graph/cycle$pp.json" || echo - ) $H/runs/graph/cycle$nn.ops.json $n $H/runs/graph/cycle$nn.json
   If it prints errors, nothing was saved: fix the ops file and run apply again until it prints "saved". Warnings are worth fixing too. You may look up any existing node with: bun $H/cli2.ts show $H/runs/graph/cycle$pp.json <id>
5. Reply with only: DONE <number of ops> <number of apply attempts>.
R
fi
