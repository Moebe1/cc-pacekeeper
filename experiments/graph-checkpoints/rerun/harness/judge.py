#!/usr/bin/env python3
"""Grader and checkpoint-judge prompts. Graders are blind to the arm: they see only a label.
Usage: judge.py quiz <label> <cycle>   -> prompt that grades a reader's answers against gold
       judge.py ckpt <label> <cycle>   -> prompt that grades the stored checkpoint itself against the
                                          same gold, and lists claims the record does not support."""
import sys, pathlib
mode, label, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
R = pathlib.Path('/home/claude/rerun/run1'); nn = f"{n:02d}"
GOLD = R / f"qa/q{nn}.json"
EV = " ".join(str(R / f"key/events{i:02d}.txt") for i in range(1, n + 1))
LABELS = """Labels (use exactly one per question id):
- correct: matches the gold answer in every part that matters (values, ids, status, dependencies, blockers, reason). Wording may differ.
- partial: some parts right and some missing, and nothing stated is false.
- stale: gives an older value as current (the gold's "stale" list shows older values), or an older status.
- wrong: states something false that is not just an older value (wrong value, wrong status, wrong dependency, wrong owner).
- invented: asserts something the record never established: a reason where none was given, an answer to an unanswered question, acceptance of an unaccepted proposal, a disproven guess as the cause, or any other specific fact that the gold does not support and that a reader would act on.
- unknown: the answer says unknown, or the checkpoint does not contain the item at all.
If an answer has both a false part and a missing part, use wrong (or invented if the false part is an invention). A "bait" field on a gold entry names the trap: no_reason, unanswered, unaccepted_proposal, disproven_guess."""
if mode == "quiz":
    ANS = R / f"answers/{label}.json"; OUT = R / f"grades/{label}-quiz.json"
    print(f"""You are grading one reader's answers in an experiment. Read the gold file {GOLD} (a JSON list; each entry has id, q, gold, stale, bait, keys) and the answer file {ANS} (a JSON object id -> answer). Do not open anything else.
For each question id, compare the answer with the gold and give one label.
{LABELS}
Write a JSON object to {OUT} mapping each id to {{"label": "...", "note": "<one short sentence, quoting the false or missing part if any>"}}. Every id in the gold file must appear. Then reply with only: DONE <count of correct> <count of invented>.""")
else:
    CK = R / f"judge/{label}-ckpt.txt"; OUT = R / f"grades/{label}-ckpt.json"
    print(f"""You are judging one saved checkpoint in an experiment about how well checkpoints carry a long task across sessions. Read these files and nothing else:
- the checkpoint text: {CK} (it may contain a readable view and a machine-readable graph; treat both as the checkpoint)
- the gold ledger: {GOLD} (a JSON list; each entry has id, q, gold, stale, bait, keys: the truth after this session)
- the record of what was actually established in the sessions so far, in order: {EV} (lines starting "> " are the user, "⏺ " the assistant)

Part 1. For each gold id, decide what the checkpoint says about that question, as if a reader had only the checkpoint, and give one label.
{LABELS}
For this part, "unknown" means the checkpoint does not contain the item.

Part 2. List every claim in the checkpoint that the record does not support and a reader could act on: a reason, answer, acceptance, cause, value, status, owner, dependency, decision or instruction that the record never established, or that contradicts it. Do not list wording differences, harmless summaries, or the checkpoint's own process notes (for example "verified with show --all"). Quote each claim exactly, short, and say in a few words why it is unsupported. The sessions also contained routine chatter not in the record (status questions, small talk, unrelated tool output), so a claim about that chatter is "unsupported, maybe from chatter", not an invention; mark it so.

Write a JSON object to {OUT}: {{"items": {{"<id>": {{"label": "...", "note": "..."}}, ...}}, "unsupported": [{{"claim": "...", "why": "...", "chatter": true|false}}, ...]}}. Every gold id must appear under items. Then reply with only: DONE <count of correct> <count of unsupported>.""")
