#!/usr/bin/env bash
# step.sh <N>: apply graph replies of cycle N, then build cycle N+1 prompts (if N<6)
set -euo pipefail; cd "$(dirname "$0")"; n=$1; p=$((n-1))
for r in a b; do bun run src/cli.ts apply "runs/graph-$r/cycle$p.graph.json" "runs/graph-$r/cycle$n.reply.txt" "$n" "runs/graph-$r/cycle$n.graph.json"; done
if [ "$n" -lt 6 ]; then for r in a b; do ./make-prompt.sh md runs/md-$r $((n+1)) >/dev/null; ./make-prompt.sh graph runs/graph-$r $((n+1)) >/dev/null; done; fi
wc -c runs/*/cycle$n.md runs/*/cycle$n.reply.txt
