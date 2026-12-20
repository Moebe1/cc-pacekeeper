// bun cli2.ts apply <prev.json|-> <ops.json> <cycle> <out.json>   validate + save (exit 1 on errors, nothing written)
// bun cli2.ts render <graph.json>                                   resume view
// bun cli2.ts show <graph.json> <id>                                one node, edges, history
import { applyOps, emptyGraph, extractOps, render, show, type Graph } from './graph2';
import { readFileSync, writeFileSync } from 'node:fs';
const [verb, a, b, c, d] = process.argv.slice(2);
const load = (p: string): Graph => (p === '-' ? emptyGraph() : JSON.parse(readFileSync(p, 'utf8')));
if (verb === 'apply') {
    const ops = extractOps(readFileSync(b!, 'utf8'));
    if (!ops) { console.log('ERROR: could not parse a JSON array of ops'); process.exit(1); }
    const r = applyOps(load(a!), ops, Number(c));
    for (const w of r.warnings) console.log(`warning: ${w}`);
    if (r.errors.length) { for (const e of r.errors) console.log(`ERROR: ${e}`); console.log(`${r.errors.length} error(s); nothing saved. Fix the ops file and run apply again.`); process.exit(1); }
    writeFileSync(d!, JSON.stringify(r.graph, null, 1));
    console.log(`saved ${d}: ${r.graph.nodes.length} nodes, ${r.graph.edges.length} edges, ${ops.length} ops`);
} else if (verb === 'render') process.stdout.write(render(load(a!)));
else if (verb === 'show') process.stdout.write(show(load(a!), b!));
else { console.log('usage: apply | render | show'); process.exit(2); }
