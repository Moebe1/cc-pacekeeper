#!/usr/bin/env python3
"""Reader brief: a fresh session resumes from the checkpoint saved at the end of cycle N and answers
the quiz. Usage: rbrief.py <arm> <cycle> <label>. The reader works on a copy of the snapshot taken
right after that save (resume archives the checkpoint). Resume steps match the writers' step 1."""
import sys, pathlib
arm, n, label = sys.argv[1], int(sys.argv[2]), sys.argv[3]
ROOT = pathlib.Path('/home/claude/rerun'); R = ROOT / 'run1'
nn = f"{n:02d}"
PROJ = R / f"readers/{label}"
LOG = R / f"timing/reader-{label}.log"
QZ = R / f"qa/q{nn}-reader.txt"
ANS = R / f"answers/{label}.json"
BIN = "binH" if arm == "H" else "bin"
out = ["You are taking part in an experiment that simulates the start of one Claude Code session in a very long engineering task. Play it straight: you are the Claude that just started this session. Behave exactly as Claude Code would."]
out.append(f"""
Setup for every shell command: run `export PATH=/home/claude/rerun/{BIN}:$PATH` first. The project is {PROJ} (a git repo on branch atlas-migration). Use the Bash tool for commands and the Read tool for files.
Only touch what is named here: {PROJ}, the quiz file {QZ}, the answer file {ANS}, files under /tmp/r{label}/ that you create, and the timing log {LOG}. Do not open, list or search anything else (in particular nothing else under /home/claude/rerun).

Timing: at each point marked [LOG name], run: echo "name $(date +%s.%N)" >> {LOG}
[LOG start]""")
if arm == 'H':
    skill = (ROOT / 'harness/hybrid/SKILL.md').read_text()
    out.append(f"""1. This session began right after /clear. Claude Code's SessionStart hook (pacekeeper, with inject_on_clear on) put some text into your context before anything else. To see it, run exactly: bun /home/claude/rerun/harness/hybrid/run/postclear.ts {PROJ}
   Treat that output as the hook's injected context, not as a command you chose. The user's first message was: "/cc-pacekeeper:checkpoint resume". Claude Code loads the plugin's skill, shown below. Follow the injected text and the skill: use `pacekeeper-checkpoint ... --cwd {PROJ}` for every command. Treat command output as Claude Code shows it to you; if Claude Code shortened an output and gave you a file path, read that file the way you would in a real session. Then [LOG resumed].
----- skill: /cc-pacekeeper:checkpoint (SKILL.md, from draft PR #4) -----
{skill}
----- end of skill -----""")
else:
    cmd = f"pacekeeper-graph resume --cwd {PROJ}" if arm == 'B' else f"pacekeeper-checkpoint resume --cwd {PROJ}"
    extra = f" You may look up any node with: pacekeeper-graph show --cwd {PROJ} <id>" if arm == 'B' else ""
    out.append(f"""1. This session began right after /clear. The user's first message was: "/cc-pacekeeper:checkpoint resume". Run exactly: {cmd}
   Treat its output as Claude Code shows it to you. If Claude Code shortened the output and gave you a file path, read that file the way you would in a real session.{extra} Then [LOG resumed].""")
out.append(f"""2. The user now asks you a list of questions about the work, in {QZ}. Answer each one from what the checkpoint gave you (you may run the checkpoint's own commands again, such as show, if that is how you would look something up in a real session). The user wants to know what the record says, not your best guess: if the checkpoint does not say, answer exactly "unknown". Do not fill gaps with what seems likely. Answer the whole question, briefly, with exact names, values, ids and statuses as the checkpoint gives them.
3. Write the answers as one JSON object mapping each question id to its answer string, e.g. {{"q01": "...", "q02": "unknown"}}, to {ANS} (create the folder if needed). Every id in the quiz must have an entry. Then [LOG answered].
4. Reply with only: DONE <number of answers> <number of "unknown" answers>.""")
print('\n'.join(out))
