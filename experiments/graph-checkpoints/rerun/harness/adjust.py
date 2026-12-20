#!/usr/bin/env python3
"""Tabulate grades with the three post-grading corrections stated in README.md, applied to every arm alike.
Usage: adjust.py <data_dir>"""
import json, collections, re, sys, pathlib
D = pathlib.Path(sys.argv[1]); B = json.load(open(D / "key/blind.json"))
def adj(g, T, lab, note):
    if g['item'] == 'rule4': return 'skip'                       # quiz wording fault ("legacy cron")
    it = T.get(g['item'].split('.')[0], {})
    if it.get('kind') == 'task' and it.get('status') == 'open' and lab == 'wrong' and 'lock' in note.lower() \
       and any(T[d]['status'] != 'done' for d in it['deps']): return 'correct'   # "blocked" for open task with unmet deps
    if lab in ('invented', 'stale', 'wrong') and g['item'] in ('inflight', 'task6') and \
       re.search('translateBool|swapAlias|loadSynonyms|alias swap', note): return 'correct'  # never-closed earlier in-flight step kept
    return lab
for t, v in sorted(B.items(), key=lambda x: (x[1]['arm'], x[1]['cycle'])):
    c = v['cycle']; G = {g['id']: g for g in json.load(open(D / f"qa/q{c:02d}.json"))}
    T = json.load(open(D / f"key/truth{c:02d}.json"))['items']
    for kind in ('quiz', 'ckpt'):
        d = json.load(open(D / f"grades/{t}-{kind}.json")); d = d if kind == 'quiz' else d['items']
        n = collections.Counter(adj(G[i], T, x['label'], x['note']) for i, x in d.items())
        print(v['arm'], c, kind, sum(k for l, k in n.items() if l != 'skip'), dict(n))
