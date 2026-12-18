#!/usr/bin/env python3
"""probe.py <truth.json> <checkpoint.md>: share of current facts present as text, and stale values present."""
import json, re, sys
T = json.load(open(sys.argv[1])); t = open(sys.argv[2]).read().lower()
def present(s): return re.search(rf"(?<![0-9a-z]){re.escape(s.lower())}(?![0-9a-z])", t) is not None
cur, stale = [], []
for k, v in T["settings"].items(): cur.append(v["value"]); stale += v["history"]
for d, v in T["decisions"].items():
    if v["status"] == "current": cur.append(v["choice"])
for w, v in T["owners"].items(): cur.append(v["owner"])
for c, v in T["constraints"].items():
    if v["value"]: cur.append(v["value"]); stale += v["history"]
for f, v in T["findings"].items(): cur.append(v["where"])
for q, v in T["questions"].items():
    if v["answer"]: cur.append(v["answer"])
for s, v in T["subtasks"].items(): cur.append(s); cur.append(v["codename"])
for k in ["decisions", "rejected", "findings", "questions"]:
    for i in T[k]: cur.append(i)
hit = sum(present(x) for x in cur); sh = sum(present(x) for x in stale)
print(json.dumps({"chars": len(t), "current_present": f"{hit}/{len(cur)}", "pct": round(100 * hit / len(cur), 1), "stale_values_present": f"{sh}/{len(stale)}"}))
