#!/usr/bin/env bash
# step.sh <cycle>: after both writers finished cycle N: render graph, probe both, write briefs for N+1
set -euo pipefail
H=$(cd "$(dirname "$0")" && pwd); n=$1; nn=$(printf %02d "$n"); m=$((n+1)); mm=$(printf %02d "$m")
bun "$H/cli2.ts" render "$H/runs/graph/cycle$nn.json" > "$H/runs/graph/cycle$nn.render.md"
echo "md    $(python3 "$H/probe.py" "$H/world/truth$nn.json" "$H/runs/md/cycle$nn.md")"
echo "graph $(python3 "$H/probe.py" "$H/world/truth$nn.json" "$H/runs/graph/cycle$nn.render.md")"
[ -f "$H/runs/graph/cycle$nn.ops.json" ] && echo "ops chars $(wc -c < "$H/runs/graph/cycle$nn.ops.json")"
if [ "$m" -le 16 ]; then "$H/brief.sh" md "$m" > "$H/runs/md/brief$mm.txt"; "$H/brief.sh" graph "$m" > "$H/runs/graph/brief$mm.txt"; fi
