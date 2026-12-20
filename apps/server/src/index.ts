/** Wires the real parts together and listens. Run with: node apps/server/src/index.ts */
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Snapshot } from '@bytery/core';
import { CASES } from '@bytery/evals';
import { createAutomations } from './automations.ts';
import { createDeployer } from './deploy.ts';
import { createEngine } from './engine.ts';
import { createFakeRunner } from './fake.ts';
import { createGitHub } from './github.ts';
import { makeRig } from './harness.ts';
import { createClaudeRunner, findClaude, rootError } from './runner.ts';
import { parseSchedule } from './schedule.ts';
import { createSecrets } from './secrets.ts';
import { VERSION, buildApp } from './server.ts';
import { createStore } from './store.ts';

const env = process.env;
const refused = rootError();
if (refused) { console.error(refused); process.exit(1); }
const dataDir = path.resolve(env.BYTERY_DATA ?? path.join(homedir(), '.bytery'));
const port = Number(env.BYTERY_PORT ?? 4400);
const host = env.BYTERY_HOST ?? '127.0.0.1';
mkdirSync(dataDir, { recursive: true });

const claude = findClaude();
const kind: 'claude' | 'fake' = env.BYTERY_RUNNER === 'fake' || env.BYTERY_RUNNER === 'claude' ? env.BYTERY_RUNNER : claude ? 'claude' : 'fake';
const runner = kind === 'claude' ? createClaudeRunner({ dataDir }) : createFakeRunner({ delayMs: Number(env.BYTERY_FAKE_DELAY ?? 400) });
const meta: Snapshot['meta'] = { version: VERSION, runner: kind, claude: claude ? 'connected' : 'missing', demo: false };
// The binary being there does not mean it is logged in. A setup-token counts as logged in.
if (claude && !env.BYTERY_CLAUDE_TOKEN) execFile(claude, ['auth', 'status'], (err, out) => { if (err || !/"loggedIn":\s*true/.test(out)) meta.claude = 'missing'; });

const store = createStore(path.join(dataDir, 'bytery.db'), CASES);
const secrets = createSecrets(dataDir);
const github = createGitHub();
const engine = createEngine({ store, runner, dataDir, deployer: createDeployer(), secrets, github, concurrency: Number(env.BYTERY_CONCURRENCY ?? 2) });
const automations = createAutomations({ store, engine, github, parseSchedule });
const app = await buildApp({
  store, engine, secrets, dataDir, meta, makeRig, host, password: env.BYTERY_PASSWORD || undefined,
  webDist: fileURLToPath(new URL('../../web/dist', import.meta.url)),
});

await app.listen({ port, host });
engine.recover();
const stopLoop = automations.start();
console.log(`Bytery ${VERSION} on http://${host}:${port} (runner: ${kind}, data: ${dataDir}${env.BYTERY_PASSWORD ? ', password on' : ''})`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.once(sig, async () => {
    stopLoop();
    // Running tasks stay Running in the store, so the next start picks them up from their snapshots.
    await engine.shutdown();
    await app.close();
    store.close();
    process.exit(0);
  });
}
