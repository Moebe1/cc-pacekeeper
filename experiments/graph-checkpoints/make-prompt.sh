#!/usr/bin/env bash
# make-prompt.sh <md|graph> <run-dir> <cycle>  -> writes <run-dir>/cycle<N>.prompt.md
set -euo pipefail
arm=$1; dir=$2; n=$3; here=$(cd "$(dirname "$0")" && pwd)
p=$((n-1)); out="$dir/cycle$n.prompt.md"
{
echo "You are Claude, working in a coding session on the cc-pacekeeper repo. The context window has hit critical, and the pacekeeper plugin has told you to save a checkpoint now so the next session (which will NOT see this conversation) can continue."
echo
if [ "$n" -gt 1 ]; then
  if [ "$arm" = md ]; then
    echo "At the start of this session you resumed this checkpoint:"; echo; echo '<resumed-checkpoint>'; cat "$dir/cycle$p.md"; echo '</resumed-checkpoint>'
  else
    echo "At the start of this session you resumed this graph checkpoint (rendered; node ids in brackets):"; echo; echo '<resumed-checkpoint>'; (cd "$here" && bun run src/cli.ts render "$dir/cycle$p.graph.json" full); echo '</resumed-checkpoint>'
  fi
  echo
fi
echo "This is what happened in this session:"; echo; echo '<session>'; cat "$here/scenario/phase$n.txt"; echo '</session>'
echo
if [ "$arm" = md ]; then cat <<'R'
Write the checkpoint body now. Rules (from the cc-pacekeeper checkpoint skill):
- Use exactly these sections: ## Goal, ## Status, ## In flight, ## Next, ## Open questions, ## References.
- Compose it from the conversation: the explicit goal, the steps already done, the exact in-flight step, the next concrete step, anything blocked on user input, plus relevant plan/PR/file references.
- The Goal section is locked per lane. On the first save, write the user's request in their own words, quoted verbatim, plus at most one line of scope. On every later save, copy the Goal from the resumed checkpoint VERBATIM; progress, scope changes and user quotes go under Status.
- The next session sees only this checkpoint, so anything it still needs must be in it.
Output only the markdown body.
R
else cat <<'R'
Save the checkpoint as a list of JSON ops against the graph. The plugin applies them; nodes you do not touch are kept unchanged, so do NOT restate unchanged nodes.
Ops:
  {"op":"add","node":{"id":"<short id>","type":"<type>","text":"...","status":"<status>","why":"...","source":"user|agent"}}
  {"op":"update","id":"<existing id>","set":{"status":"...","text":"...","why":"..."}}
  {"op":"link","from":"<id>","to":"<id>","type":"depends_on|resolves|touches|supersedes|part_of|blocks"}
Node types: goal, constraint, subtask, decision, rejected, question, finding, file, next.
Statuses: open, in_progress, done, deferred, parked, resolved. ("why" is the reason behind a decision, rejection, constraint, deferral or parking.)
Rules:
- Goal is locked: on the first save add one goal node with the user's request quoted verbatim; never change it later (scope changes become constraint/decision/subtask nodes).
- Each save adds exactly one "next" node (it replaces the previous one): the next concrete step, specific enough to act on.
- Record user rules as constraint nodes with source "user"; decisions with their why; rejected options with why; mark finished subtasks done and answered questions resolved (link the decision to the question with "resolves").
- Use files nodes for files touched, with a few words on what changed.
- The next session sees only the rendered graph, so anything it still needs must be in it.
Output only the JSON array.
R
fi
} > "$out"
echo "$out"
