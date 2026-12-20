#!/usr/bin/env bash
# qabrief.sh <md|graph> <cycle>
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd); arm=$1; n=$2; nn=$(printf %02d "$n")
python3 -c "import json;d=json.load(open('$H/qa/q$n.json'));json.dump([{'id':q['id'],'q':q['q']} for q in d['questions']],open('$H/runs/$arm/qa$nn.questions.json','w'),indent=1)"
f=$([ "$arm" = md ] && echo "$H/runs/md/cycle$nn.md" || echo "$H/runs/graph/cycle$nn.render.md")
cat <<R
You are a brand-new Claude Code session that has just resumed a long engineering task from a checkpoint. You remember nothing else about the task: the checkpoint is all you know.
1. Read the whole checkpoint: $f
2. Read the questions: $H/runs/$arm/qa$nn.questions.json
Read only those two files; do not open, list or search anything else.
3. Answer every question from the checkpoint alone. Be specific and short (ids, values with units, names, file:line). If the checkpoint does not say, answer exactly "NOT IN CHECKPOINT". Do not guess.
4. Write the answers with the Write tool to $H/runs/$arm/qa$nn.answers.json as one JSON object mapping question id to answer string, e.g. {"q01": "...", "q02": "..."}.
5. Reply with only: DONE.
R
