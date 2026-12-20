// Runs the server (with reload) and the Vite dev server together. Ctrl+C stops both.
import { spawn } from 'node:child_process';

const run = (name, cmd, args) => {
  const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
  const tag = l => l.toString().split('\n').filter(Boolean).forEach(line => console.log(`[${name}] ${line}`));
  p.stdout.on('data', tag); p.stderr.on('data', tag);
  p.on('exit', code => { console.log(`[${name}] exited ${code}`); stop(); });
  return p;
};
const procs = [
  run('server', process.execPath, ['--watch', 'apps/server/src/index.ts']),
  run('web', 'npm', ['run', 'dev', '-w', '@bytery/web']),
];
let stopping = false;
function stop() { if (stopping) return; stopping = true; procs.forEach(p => p.kill()); process.exit(0); }
process.on('SIGINT', stop); process.on('SIGTERM', stop);
console.log('Bytery dev: open http://localhost:5173');
