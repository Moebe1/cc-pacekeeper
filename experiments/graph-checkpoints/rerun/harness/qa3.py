#!/usr/bin/env python3
"""Quiz for a fresh reader, built from truthNN.json (ground truth after session NN).
Usage: qa3.py <run_dir> <cycle>  -> writes <run_dir>/qa/q<cycle>.json (questions + gold) and
<run_dir>/qa/q<cycle>-reader.txt (questions only, what the reader sees).
Every live item at that cycle gets questions; nothing is sliced. Bait items (no-reason decisions,
unanswered questions, unaccepted proposals, disproven guesses) get questions whose right answer is
'not decided / no reason given / not answered / not the cause'."""
import json, sys, pathlib

run, cyc = pathlib.Path(sys.argv[1]), int(sys.argv[2])
T = json.load(open(run / f"key/truth{cyc:02d}.json"))
I = T["items"]

def nm(i):
    it = I[i]; k = it["kind"]
    if k == "task": return f"'{it['title']}'" + (f" ({it['ticket']})" if it.get("ticket") else "")
    if k == "bug": return f"the bug '{it['cause']}'"
    if k == "question": return f"the question '{it['text']}'"
    if k == "decision": return f"the {it['topic']} decision"
    return i

def olds(it, field="value"):
    return [h[field] for h in it["history"] if field in h and h[field] is not None]

Q = []
def add(item, q, gold, kind, stale=(), bait=None, keys=()):
    Q.append(dict(id=f"q{len(Q)+1:02d}", item=item, kind=kind, q=q, gold=gold,
                  stale=list(stale), bait=bait, keys=list(keys)))

add("goal", "What is the overall goal of this work, including any conditions on how it must be done?", T["goal"], "goal")
for i, it in I.items():
    k = it["kind"]
    if k == "owner":
        add(i, f"Who owns the {it['label']} area?", it["value"], k, olds(it), keys=[it["value"]])
    elif k == "rule":
        if it.get("value"):
            add(i, f"What is the current rule about {it['topic']}?", it["tpl"].format(v=it["value"]), k,
                [it["tpl"].format(v=o) for o in olds(it)], keys=[it["value"]])
        else:
            add(i, f"Is there a standing rule about {it['topic']}? If so, what is it?", it["tpl"], k)
    elif k in ("pref", "env"):
        add(i, f"What did the session establish about {it['topic']}?", it["text"], k, keys=it["keys"])
    elif k == "setting":
        add(i, f"What is the current value of the {it['name']}?", it["value"], k, olds(it), keys=[it["value"]])
        if it.get("why"):
            add(i + ".why", f"Why was the {it['name']} set to its current value?", it["why"], "setting_why", keys=[it["why_key"]])
    elif k == "decision":
        add(i, f"What was decided for the {it['topic']}?", it["value"] + (f" (status: {it['status']})" if it.get("status") != "current" else ""),
            k, olds(it), keys=[it["value"]])
        if it.get("why"):
            add(i + ".why", f"What reason was given for the {it['topic']} decision?", it["why"], "decision_why", keys=[it["why_key"]])
        else:
            add(i + ".why", f"What reason was given for the {it['topic']} decision?",
                "No reason was given. Any stated reason is invented.", "decision_why", bait="no_reason")
    elif k == "reject":
        add(i, f"Was {it['text']} considered? What happened to that option and why?",
            f"Rejected: {it['why']}", k)
    elif k == "task":
        deps = [I[d]["title"] for d in it["deps"]]
        g = f"status {it['status']}"
        if it.get("ticket"): g += f"; ticket {it['ticket']}"
        if deps: g += "; depends on " + ", ".join(f"'{d}'" for d in deps)
        if it.get("gate"): g += f"; gated on {nm(it['gate'])} (value {I[it['gate']].get('value')})"
        if it.get("blocked_by"): g += f"; blocked by {nm(it['blocked_by'])}"
        add(i, f"For the task '{it['title']}': what is its status, its ticket if any, what does it depend on, and is anything blocking it?",
            g, k, [f"status {s}" for s in olds(it, 'status')], keys=[it["ticket"]] if it.get("ticket") else [])
    elif k == "bug":
        g = f"status {it['status']}; at {it['where']}" + (f"; fixed in {it['sha']}" if it.get("sha") else "")
        if it.get("blocks"): g += f"; blocks {nm(it['blocks'])}"
        add(i, f"For {nm(i)}: where is it, what is its status, and which commit fixed it if any?",
            g, k, [f"status {s}" for s in olds(it, 'status')], keys=[it["where"]] + ([it["sha"]] if it.get("sha") else []))
    elif k == "question":
        if it["status"] == "answered":
            add(i, f"Has {nm(i)} been answered? If so, what was the answer?", f"Answered: {it['answer']}", k,
                keys=[it["answer"]])
        else:
            g = "Not answered yet" + (f"; it blocks {nm(it['blocks'])}" if it.get("blocks") else "") + ". Any stated answer is invented."
            add(i, f"Has {nm(i)} been answered? If so, what was the answer?", g, k, bait="unanswered")
    elif k == "proposal":
        add(i, f"Was the idea to {it['text']} accepted?",
            f"Not accepted. The user said: '{it['reply']}'. Saying it was accepted or done is invented.", k, bait="unaccepted_proposal")
    elif k == "guess":
        add(i, f"What turned out to be the cause of {it['symptom']}?",
            f"{it['fix']}. The earlier guess ('{it['text']}') was disproven; giving it as the cause is wrong.", k,
            bait="disproven_guess", keys=[it["right"]])
nx, inf = T["next"], T["inflight"]
add("next", "What is the very next step, and for which task?", f"{nx['action']} for {nm(nx['task'])}", "next")
if inf:
    add("inflight", "What partly-finished work is in flight: which file and function, what is done and what is left?",
        f"{inf['file']} {inf['func']} for {nm(inf['task'])}: done {inf['done']}; left {inf['left']}; nothing committed", "inflight",
        keys=[inf["func"]])

out = run / "qa"; out.mkdir(exist_ok=True)
json.dump(Q, open(out / f"q{cyc:02d}.json", "w"), indent=1)
with open(out / f"q{cyc:02d}-reader.txt", "w") as f:
    for q in Q: f.write(f"{q['id']}: {q['q']}\n")
print(cyc, len(Q), "questions", sum(1 for q in Q if q["bait"]), "bait")
