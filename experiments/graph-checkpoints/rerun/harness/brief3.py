#!/usr/bin/env python3
"""brief3.py <arm> <cycle>  -> prints the writer prompt for that arm and cycle.

Arms
  A  markdown as shipped: the real upstream SKILL.md, nothing added.
  C  markdown + the shared content guidance (same text arm B gets).
  B  graph v2 from PR #3: its op schema and conventions, verbatim from
     experiments/graph-checkpoints/long/brief.sh, + the shared content guidance.
  H  hybrid from draft PR #4 (feat/graph-checkpoints @ 0941935): its SKILL.md as written,
     run through its real checkpoint-cli.ts with stubs only for config/meters.

Frozen before any scoring; sha256 of this file is recorded in run1/FROZEN.txt.
"""
import sys, pathlib

ROOT = pathlib.Path('/home/claude/rerun')
RUN = ROOT / 'run1'
arm, n = sys.argv[1], int(sys.argv[2])
nn = f'{n:02d}'
PROJ = RUN / 'proj' / arm          # the arm's project: a git repo on branch atlas-migration
LOG = RUN / 'timing' / f'{arm}-c{nn}.log'
T = RUN / 'sessions' / f'session{nn}.txt'
SKILL = (ROOT / 'harness/real/SKILL.md').read_text()

SHARED = """What the checkpoint must hold (read this before you write it):
The next session knows nothing except this checkpoint. Carry forward every item from the checkpoint you resumed that is still true, updated with this session's changes, and add everything new from this session. Never drop an item to save space: when something is finished, cancelled, reversed or replaced, keep it and mark it so. Cover:
- the goal, locked and verbatim;
- the user's standing rules and constraints, at their current values (when one changed, give the current value);
- the user's working preferences, and environment facts the session established (paths, cluster names, commands, where credentials come from; never a secret itself);
- people, and what each owns or reviews;
- decisions: the topic, the choice, and the reason only if one was stated; when a decision was reversed, the new choice;
- approaches that were considered and ruled out, with the reason given;
- every task: its name and any ticket id exactly as written, its status, what it depends on, any decision it waits on, and what blocks it;
- bugs: what it is, where (file:line), its status, the fix commit, and what it blocks;
- questions put to the user: the user's answer if they gave one, otherwise mark it unanswered;
- settings: the current value, and the reason for the last change if one was stated;
- the exact step in flight (function, file, what is done, what is left, what is uncommitted) and the next concrete step.
Record only what the session or the resumed checkpoint actually established. Do not fill gaps: no reasons that were never stated, no answers the user did not give, no acceptance of an idea the user only said they would think about, no cause taken from a guess that was later disproven. If something is uncertain, say it is unconfirmed. Use names, ids, numbers and values exactly as written."""

GRAPH = """Save the checkpoint as graph ops. The checkpoint is a graph; you never rewrite it. You write a JSON array of ops; code applies them to the previous graph, and every node you do not touch is kept exactly as it was. So send only what changed or is new this session.
   Ops:
   {"op":"add","node":{"id":"S-07","type":"subtask","text":"kestrel: validate webhook signatures","status":"open"}}
   {"op":"set","id":"S-07","set":{"status":"done"}}            (set changes any of: text, status, value, owner, why, where, answer; old values are kept as history automatically)
   {"op":"link","from":"S-07","to":"W1","type":"part_of"}       (edge types: depends_on, blocked_by, supersedes, part_of, touches, relates)
   {"op":"unlink","from":"S-07","to":"S-03","type":"depends_on"}
   {"op":"supersede","old":"D-03","node":{"id":"D-09","text":"event bus","value":"nats","why":"..."}}   (a reversed decision or replaced rule: old one is kept and marked superseded)
   {"op":"next","text":"the very next concrete step","subtask":"S-07"}   (exactly one per save; replaces the previous next)
   Node types: goal, constraint, workstream, subtask, setting, decision, rejected, question, finding, next, note.
   Statuses: open, in_progress, blocked, done, deferred, cancelled (subtasks); current, superseded (decisions); open, answered (questions); open, fixed (bugs).
   Conventions: use the task's own ids (S-07, D-03, K-02, C-04, F-05, Q-02, R-01, W3) as node ids. Goal node id G, text = the user's request verbatim; it is locked after the first save. Settings: type setting, text = name, value = current value with unit, why = reason for the last change. Rules: type constraint, value = the variable part if any. Workstreams: type workstream, owner = reviewer. Decisions: type decision, text = topic, value = choice, why = reason. Rejected approaches: type rejected, why = reason. Bugs: type finding, text = cause, where = file:line, value = fix commit once fixed. Questions: answer = the user's answer. Subtasks: link part_of to their workstream, depends_on to prerequisites; a blocked subtask must have a blocked_by edge to the bug, question or subtask blocking it (it is removed automatically when you set another status)."""

out = []
out.append("You are taking part in an experiment that simulates one Claude Code session in a very long engineering task. Play it straight: you are the Claude that did this session's work. Behave exactly as Claude Code would.")
BIN = "binH" if arm == "H" else "bin"
out.append(f"""
Setup for every shell command: run `export PATH=/home/claude/rerun/{BIN}:$PATH` first. The project is {PROJ} (a git repo on branch atlas-migration). Use the Bash tool for commands and the Read tool for files.
Only touch what is named here: {PROJ}, the transcript file below, files under /tmp/{arm}{nn}/ that you create, and the timing log {LOG}. Do not open, list or search anything else (in particular nothing else under /home/claude/rerun).

Timing: at each point marked [LOG name], run: echo "name $(date +%s.%N)" >> {LOG}
""")
out.append("[LOG start]")
HSKILL = (ROOT / 'harness/hybrid/SKILL.md').read_text()
if n > 1 and arm == 'H':
    out.append(f"""1. This session began right after /clear. Claude Code's SessionStart hook (pacekeeper, with inject_on_clear on) put some text into your context before anything else. To see it, run exactly: bun /home/claude/rerun/harness/hybrid/run/postclear.ts {PROJ}
   Treat that output as the hook's injected context, not as a command you chose. The user's first message was: "/cc-pacekeeper:checkpoint resume". Claude Code loads the plugin's skill (shown in step 3 below; read it now if you need it). Follow the injected text and the skill: use `pacekeeper-checkpoint ... --cwd {PROJ}` for every command. Treat command output as Claude Code shows it to you; if Claude Code shortened an output and gave you a file path, read that file the way you would in a real session. Then [LOG resumed].""")
elif n > 1:
    cmd = f"pacekeeper-graph resume --cwd {PROJ}" if arm == 'B' else f"pacekeeper-checkpoint resume --cwd {PROJ}"
    out.append(f"""1. This session began right after /clear. The user's first message was: "/cc-pacekeeper:checkpoint resume". Run exactly: {cmd}
   Treat its output as Claude Code shows it to you. If Claude Code shortened the output and gave you a file path, read that file the way you would in a real session. Then [LOG resumed].""")
else:
    out.append("1. This is the first session of the task; there is no checkpoint to resume. [LOG resumed]")
out.append(f"""2. Everything that happened in this session after that is in this transcript: {T}
   It is long (about a million characters). Read ALL of it with the Read tool, start to end, in consecutive chunks using offset and limit, until you reach the end. Do not grep, sample or skip. Then [LOG read].""")
out.append("""3. Context is now nearly full (about 13% left). The user types: "/cc-pacekeeper:checkpoint save". Claude Code loads the plugin's skill, shown below, and you follow it.""")
if arm in ('A', 'C'):
    out.append("----- skill: /cc-pacekeeper:checkpoint (SKILL.md, as shipped) -----\n" + SKILL + "\n----- end of skill -----")
    out.append(f"""   Notes for this simulation: the shim `pacekeeper-checkpoint` is on PATH. Always pass --cwd {PROJ} --trigger user_invoked. --session-id is not available here; leave it out. Write the body to a file under /tmp/{arm}{nn}/ and pass --body-file.""")
    if arm == 'C':
        out.append(SHARED)
elif arm == 'B':
    out.append(SHARED)
    out.append("   " + GRAPH)
    out.append(f"""   Write the ops to /tmp/B{nn}/ops.json and run: pacekeeper-graph save --cwd {PROJ} --ops-file /tmp/B{nn}/ops.json
   On the first save there is no earlier graph; later saves apply to the graph you resumed. If it prints errors, nothing was saved: fix the ops file and run it again until it prints "saved". Warnings are worth fixing too. You may look up any existing node with: pacekeeper-graph show --cwd {PROJ} <id>""")
elif arm == 'H':
    out.append("----- skill: /cc-pacekeeper:checkpoint (SKILL.md, from draft PR #4) -----\n" + HSKILL + "\n----- end of skill -----")
    out.append(f"""   Notes for this simulation: `pacekeeper-checkpoint` on PATH runs the PR #4 CLI. Always add --cwd {PROJ} to every pacekeeper-checkpoint command. $CLAUDE_CODE_SESSION_ID has no transcript here, so --session-id does nothing; you may pass it or leave it out. Put temp files under /tmp/H{nn}/.""")
out.append("""4. When the save has succeeded, [LOG saved]. Then reply with only: DONE <characters of body, or number of ops> <number of save attempts>.""")
print('\n'.join(out))
