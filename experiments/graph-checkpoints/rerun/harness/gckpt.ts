// Graph v2 checkpoint, wrapped to behave like the checkpoint CLI for the rerun.
// Store, validation and render are graph2.ts from draft PR #3 (c39bb1e), copied
// unchanged. This wrapper only adds: a project-local live file, archive on
// resume, and the same orientation frame the markdown resume prints.
//   bun gckpt.ts save --ops-file F --cwd DIR      apply ops to the live graph (nothing saved on errors)
//   bun gckpt.ts resume --cwd DIR                 print the rendered graph, archive the live copy
//   bun gckpt.ts peek --cwd DIR                   print without archiving
//   bun gckpt.ts show <id> --cwd DIR              one node with edges and history
import * as fs from 'fs';
import * as path from 'path';
import { applyOps, emptyGraph, extractOps, render, show, type Graph } from './graph2';
const argv = process.argv.slice(2); const verb = argv[0];
const flags: Record<string, string> = {}; const pos: string[] = [];
for (let i = 1; i < argv.length; i++) { const a = argv[i]!; if (a.startsWith('--')) { flags[a.slice(2)] = argv[++i] ?? ''; } else pos.push(a); }
const cwd = flags.cwd ?? process.cwd();
const dir = path.join(cwd, '.claude-checkpoints-graph'); const live = path.join(dir, 'live.json'); const arch = path.join(dir, 'archive');
fs.mkdirSync(arch, { recursive: true });
const latest = (): string | null => {
    if (fs.existsSync(live)) return live;
    const a = fs.readdirSync(arch).filter(f => f.endsWith('.json')).sort(); return a.length ? path.join(arch, a[a.length - 1]!) : null;
};
const load = (p: string | null): Graph => (p ? JSON.parse(fs.readFileSync(p, 'utf8')) : emptyGraph());
if (verb === 'save') {
    const ops = extractOps(fs.readFileSync(flags['ops-file']!, 'utf8'));
    if (!ops) { console.log('ERROR: could not parse a JSON array of ops; nothing saved.'); process.exit(1); }
    const prev = load(latest());
    const r = applyOps(prev, ops, prev.cycle + 1);
    for (const w of r.warnings) console.log(`warning: ${w}`);
    if (r.errors.length) { for (const e of r.errors) console.log(`ERROR: ${e}`); console.log(`${r.errors.length} error(s); nothing saved. Fix the ops file and run save again.`); process.exit(1); }
    if (fs.existsSync(live)) fs.renameSync(live, path.join(arch, `superseded-${Date.now()}.json`));
    fs.writeFileSync(live, JSON.stringify(r.graph, null, 1));
    console.log(`Saved checkpoint: ${live} (${r.graph.nodes.length} nodes, ${r.graph.edges.length} edges, ${ops.length} ops)`);
} else if (verb === 'resume' || verb === 'peek') {
    if (!fs.existsSync(live)) { console.log('No active checkpoints.'); process.exit(0); }
    const g = load(live);
    process.stdout.write(`=== Checkpoint orientation ===\nFile: ${live}\nLane: graph\nCycle: ${g.cycle}\n\n${render(g)}\n=== End checkpoint ===\n`);
    if (verb === 'resume') { const to = path.join(arch, `resumed-${Date.now()}.json`); fs.renameSync(live, to); console.log(`\nCheckpoint marked resumed and moved to: ${to}`); }
} else if (verb === 'show') { process.stdout.write(show(load(latest()), pos[0]!)); }
else { console.log('usage: save --ops-file F --cwd DIR | resume --cwd DIR | peek --cwd DIR | show <id> --cwd DIR'); process.exit(2); }
