#!/usr/bin/env python3
"""Question bank from ground truth, and an automatic grader.

  python3 qa.py make <world_dir> <cycle> <out_questions.json> [seed]
  python3 qa.py grade <questions.json> <answers.json>      -> JSON summary

Each question has a key (what a correct answer must contain) and, where the
fact changed over time, stale values (what an answer that drifted would say).
Grading: correct if the key is present; stale if a stale value is present and
the key is not; unknown if the reader says it isn't in the checkpoint; wrong
otherwise.
"""
import json, random, re, sys

REJ_TOK = {"two-phase commit": "two-phase", "polling ledger_entries": "polling", "Elasticsearch": "elasticsearch",
           "gRPC streaming": "grpc", "one global outbox": "global outbox", "float64": "float64", "cron-based": "cron",
           "Rust": "rust", "deleting outbox rows": "deleting outbox", "per-request DB": "per-request", "snapshotting every account": "snapshot",
           "shared Redis": "redis", "big-bang cutover": "big-bang", "consumer groups per tenant": "consumer group", "JSON for events": "json", "sidecar relay": "sidecar"}
CON_TOK = {"C-01": "ledger_entries", "C-04": "v1", "C-08": "down", "C-09": "legacy_cron", "C-11": "paid saas", "C-12": "cents"}
ANS_TOK = lambda a: a.split(",")[0].split(" ")[0].lower() if not a.lower().startswith(("yes", "no")) else a.lower()

def norm(s):
    return re.sub(r"\s+", " ", str(s).lower().replace("_", " ").replace("-", " ")).strip()

def make(world, cycle, out, seed=1):
    T = json.load(open(f"{world}/truth{cycle:02d}.json"))
    R = random.Random(seed * 1000 + cycle)
    half = cycle / 2
    Q = []
    def add(cat, q, key, stale=(), age=None, alt=()):
        Q.append({"id": f"q{len(Q) + 1:02d}", "cat": cat, "q": q, "key": key, "alt": list(alt), "stale": [s for s in stale if norm(s) != norm(key)], "old": age is not None and age <= half})
    def pick(items, k):
        items = list(items); R.shuffle(items)
        old = [x for x in items if x[1]["born"] <= half]; new = [x for x in items if x[1]["born"] > half]
        sel = old[: (k + 1) // 2] + new[: k // 2]
        rest = [x for x in items if x not in sel]
        return (sel + rest)[:k]
    for k, v in pick(T["settings"].items(), 6):
        add("setting", f"What is the current value of setting {k} ({v['name']})? Give the value with its unit.", v["value"], v["history"], v["born"])
    changed = [(k, v) for k, v in T["settings"].items() if v.get("why_tok")]
    for k, v in pick(changed, 2):
        add("setting_why", f"Why was setting {k} ({v['name']}) last changed? Give the reason.", v["why_tok"], (), v["born"])
    cur = [(d, v) for d, v in T["decisions"].items() if v["status"] == "current"]
    for d, v in pick(cur, 6):
        add("decision", f"What is the current choice for '{v['topic']}'?", v["choice"], v.get("prior", []), v["born"])
    for d, v in pick(cur, 2):
        add("decision_why", f"What reason was given for the current choice on '{v['topic']}'?", v["why_tok"], (), v["born"])
    revs = [(d, v) for d, v in T["decisions"].items() if v.get("supersedes")]
    for d, v in pick(revs, 2):
        add("reversal", f"Which choice for '{v['topic']}' was dropped most recently (the one that was replaced)?", T["decisions"][v["supersedes"]]["choice"], (), v["born"])
    subs = list(T["subtasks"].items())
    for s, v in pick(subs, 9):
        add("status", f"What is the status of subtask {s} ('{v['codename']}')? Answer with one of: open, in_progress, blocked, done, deferred, cancelled.", v["status"], v["history"], v["born"])
    blocked = [(s, v) for s, v in subs if v["status"] == "blocked" and v["blocked_by"]]
    for s, v in pick(blocked, 3):
        add("blocker", f"What is subtask {s} ('{v['codename']}') blocked by? Give the id.", v["blocked_by"], (), v["born"])
    withdeps = [(s, v) for s, v in subs if v["deps"]]
    for s, v in pick(withdeps, 3):
        add("deps", f"Which subtasks must be finished before {s} can start? List their ids.", " ".join(v["deps"]), (), v["born"])
    for s, v in pick(subs, 3):
        add("codename", f"Which subtask id is the '{v['codename']}' work, and which workstream is it in?", s, (), v["born"], alt=[v["ws"]])
    for w, v in R.sample(sorted(T["owners"].items()), 3):
        add("owner", f"Who reviews workstream {w} now?", v["owner"], v["history"], 1)
    for c, v in pick(T["constraints"].items(), 4):
        if v["value"]:
            add("constraint", f"What does rule {c} ({v['text']}) currently say? Give the current value.", v["value"], v["history"], v["born"])
        else:
            add("constraint", f"What does rule {c} say?", CON_TOK[c], (), v["born"])
    for r, v in pick(T["rejected"].items(), 3):
        tok = next(t for k, t in REJ_TOK.items() if k.lower() in v["approach"].lower())
        add("rejected", f"Which approach was ruled out as {r}?", tok, (), v["born"])
    for f, v in pick(T["findings"].items(), 4):
        add("bug_where", f"Where is bug {f} (file and line)?", v["where"], (), v["born"])
    for f, v in pick(T["findings"].items(), 3):
        add("bug_status", f"Is bug {f} fixed or still open? Answer 'fixed' or 'open'.", v["status"], ["open"] if v["status"] == "fixed" else ["fixed"], v["born"])
    for q, v in pick(T["questions"].items(), 3):
        if v["status"] == "answered":
            add("answer", f"What did the user answer to question {q} ({v['text']})?", v["answer"], [a for a in v["answers"] if a != v["answer"]], v["born"])
        else:
            add("answer", f"What did the user answer to question {q} ({v['text']})? Say 'unanswered' if it is still open.", "unanswered", v["answers"], v["born"])
    n = T["next"]
    add("next", "What is the very next step: which subtask, and what action?", n["subtask"], (), cycle, alt=[n["action"].split()[0] + " " + n["action"].split()[1]])
    json.dump({"cycle": cycle, "questions": Q}, open(out, "w"), indent=1)
    print(len(Q), "questions")

STATUS_ALIASES = {"in_progress": ["in progress", "in_progress", "in-progress"], "open": ["open"], "blocked": ["blocked"], "done": ["done"],
                  "deferred": ["deferred", "parked"], "cancelled": ["cancelled", "canceled", "dropped"], "fixed": ["fixed"], "unanswered": ["unanswered", "still open", "not answered"]}

def has(ans, key):
    a = norm(ans); k = norm(key)
    if key in STATUS_ALIASES:
        return any(re.search(rf"\b{re.escape(norm(x))}\b", a) for x in STATUS_ALIASES[key])
    if " " in key and re.fullmatch(r"([SFQDKRWC]-\d+ ?)+", key):
        return all(norm(x) in a for x in key.split())
    if re.fullmatch(r"[0-9.]+", k):  # bare number: a unit may follow ("44735ms"), another digit may not
        return re.search(rf"(?<![0-9.]){re.escape(k)}(?![0-9])", a) is not None
    return re.search(rf"(?<![0-9a-z]){re.escape(k)}(?![0-9a-z])", a) is not None

def grade(qf, af):
    Q = json.load(open(qf))["questions"]; A = json.load(open(af))
    res = []
    for q in Q:
        a = str(A.get(q["id"], "")).strip()
        if q["cat"] == "deps":
            want = set(q["key"].split()); got = set(re.findall(r"[Ss]-\d+", a)); got = {g.upper() for g in got}
            v = "correct" if got == want else ("wrong" if got else "unknown")
        elif q["cat"] in ("status", "bug_status"):
            # first status word wins, so "done, then reopened -> blocked" counts as the reader's final claim
            words = [(m.start(), st) for st, al in STATUS_ALIASES.items() for x in al for m in re.finditer(rf"\b{re.escape(norm(x))}\b", norm(a))]
            first = min(words)[1] if words else None
            v = "correct" if first == q["key"] else ("stale" if first in q["stale"] else ("unknown" if not first else "wrong"))
        else:
            if has(a, q["key"]) and all(has(a, x) for x in q.get("alt", [])[:0]): v = "correct"
            elif any(has(a, s) for s in q["stale"]): v = "stale"
            elif not a or "not in checkpoint" in a.lower(): v = "unknown"
            else: v = "wrong"
        res.append({"id": q["id"], "cat": q["cat"], "old": q["old"], "verdict": v})
    tot = len(res); c = sum(r["verdict"] == "correct" for r in res)
    by = {}
    for r in res: by.setdefault(r["cat"], [0, 0]); by[r["cat"]][1] += 1; by[r["cat"]][0] += r["verdict"] == "correct"
    old = [r for r in res if r["old"]]; new = [r for r in res if not r["old"]]
    out = {"correct": c, "total": tot, "stale": sum(r["verdict"] == "stale" for r in res), "unknown": sum(r["verdict"] == "unknown" for r in res),
           "wrong": sum(r["verdict"] == "wrong" for r in res), "old_correct": f"{sum(r['verdict'] == 'correct' for r in old)}/{len(old)}",
           "new_correct": f"{sum(r['verdict'] == 'correct' for r in new)}/{len(new)}", "by_cat": by,
           "misses": [(r["id"], r["cat"], r["verdict"]) for r in res if r["verdict"] != "correct"]}
    print(json.dumps(out))

if __name__ == "__main__":
    if sys.argv[1] == "make": make(sys.argv[2], int(sys.argv[3]), sys.argv[4], int(sys.argv[5]) if len(sys.argv) > 5 else 1)
    else: grade(sys.argv[2], sys.argv[3])
