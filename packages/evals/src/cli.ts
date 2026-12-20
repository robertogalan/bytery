/**
 * node packages/evals/src/cli.ts [--only id,id] [--deterministic]
 * Prints a table and exits 1 when a case that passed in the stored previous run fails now.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { CASES } from './cases.ts';
import { runEvals } from './run.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const only = args.includes('--deterministic') ? CASES.filter(c => c.kind === 'deterministic').map(c => c.id) : flag('--only')?.split(',');
const claude = (process.env.PATH ?? '').split(path.delimiter).some(d => d && existsSync(path.join(d, 'claude')));
const runner = process.env.BYTERY_RUNNER === 'fake' || process.env.BYTERY_RUNNER === 'claude' ? process.env.BYTERY_RUNNER : claude ? 'claude' : 'fake';

const dir = process.env.BYTERY_DATA ?? path.join(homedir(), '.bytery');
const file = path.join(dir, 'evals-last.json');
const prev: Record<string, string> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

console.log(`Bytery evals, runner: ${runner}\n`);
const results = await runEvals({ only, runner, onProgress: p => process.stderr.write(`  ${p.done}/${p.total} ${p.id}: ${p.result.status}\n`) });

const rows = Object.entries(results).map(([id, r]) => {
  const c = CASES.find(c => c.id === id)!;
  return { id, name: c.name, tests: c.tests, prev: prev[id] ?? '-', now: r.status, turns: String(r.turns), note: r.note };
});
const cols = ['name', 'tests', 'prev', 'now', 'turns', 'note'] as const;
const width = (k: (typeof cols)[number]) => Math.min(k === 'note' ? 70 : 44, Math.max(k.length, ...rows.map(r => r[k].length)));
const line = (r: Record<(typeof cols)[number], string>) => cols.map(k => r[k].slice(0, width(k)).padEnd(width(k))).join('  ');
console.log(`\n${line({ name: 'Case', tests: 'Tests', prev: 'Prev', now: 'Now', turns: 'Turns', note: 'Note' })}`);
console.log(cols.map(k => '-'.repeat(width(k))).join('  '));
for (const r of rows) console.log(line(r));

const regressions = rows.filter(r => r.prev === 'pass' && r.now === 'fail');
const count = (s: string) => rows.filter(r => r.now === s).length;
console.log(`\n${count('pass')} passed, ${count('fail')} failed, ${count('skip')} skipped${regressions.length ? `. Regressions: ${regressions.map(r => r.id).join(', ')}` : ''}`);

// A skipped case keeps its last real result, so a run on the fake runner does not erase the model history.
mkdirSync(dir, { recursive: true });
writeFileSync(file, JSON.stringify({ ...prev, ...Object.fromEntries(rows.filter(r => r.now !== 'skip').map(r => [r.id, r.now])) }, null, 2));
process.exit(regressions.length ? 1 : 0);
