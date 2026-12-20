// Experiment driver. Usage (from experiments/graph-checkpoints):
//   bun run src/cli.ts apply <prev-graph.json|-> <reply.txt> <cycle> <out-graph.json>
//   bun run src/cli.ts render <graph.json> [full|open] [noids]
//   bun run src/cli.ts tokens <file>...
import * as fs from 'fs';
import { applyOps, emptyGraph, extractOps, render, approxTokens, type Graph, type View } from './graph';

const [verb, ...a] = process.argv.slice(2);
if (verb === 'apply') {
    const [prevPath, replyPath, cycleStr, outPath] = a;
    const prev: Graph = prevPath === '-' ? emptyGraph() : JSON.parse(fs.readFileSync(prevPath!, 'utf8'));
    const ops = extractOps(fs.readFileSync(replyPath!, 'utf8'));
    if (!ops) { console.error('PARSE_FAIL: no JSON op array in reply'); process.exit(3); }
    const { graph, errors } = applyOps(prev, ops, Number(cycleStr));
    fs.writeFileSync(outPath!, JSON.stringify(graph, null, 1));
    console.log(JSON.stringify({ ops: ops.length, errors }));
} else if (verb === 'render') {
    const g: Graph = JSON.parse(fs.readFileSync(a[0]!, 'utf8'));
    process.stdout.write(render(g, (a[1] as View) ?? 'full', a[2] !== 'noids'));
} else if (verb === 'tokens') {
    for (const f of a) { const s = fs.readFileSync(f, 'utf8'); console.log(`${approxTokens(s)}\t${s.length}\t${f}`); }
} else {
    console.error('verbs: apply | render | tokens'); process.exit(2);
}
