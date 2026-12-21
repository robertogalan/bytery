/**
 * Builds public/demo/recording.json from the mockup's data.js, in the real wire types.
 * Run: node apps/web/scripts/make-demo.mjs
 *
 * The recording is { recordedAt, taskId, snapshot, messages: [{ at, m }], details }. The demo transport
 * shifts every timestamp so "today" is the day you open it, then replays `messages` on a timer.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_AGENTS } from '../../../packages/core/src/roster.ts';
import { GUARDRAIL_DEFS } from '../../../packages/core/src/guardrails.ts';
import { presetById } from '../../../packages/core/src/presets.ts';
// The same list GET /api/providers answers, so the demo's deploy forms match the server's.
import { PROVIDERS, PROVIDER_INFO } from '../../server/src/deploy.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const src = readFileSync(root + 'mockup/data.js', 'utf8');
const D = new Function(`${src}; return { AGENTS, STAGES, PROJECTS, TASKS, RUN_LED14, QUESTIONS, ACTIVITY, GUARDRAILS, EVAL_CASES, CHAT_SEED, DOCS, CRITERIA, AUTOMATIONS, AUTOPILOT, SKILLS, ACTED };`)();
const STAGES = D.STAGES;

/* ---------- time ---------- */
const DAY = 86400000;
const NOW = Date.parse('2026-12-19T14:34:00-03:00');
const today = hhmm => Date.parse(`2026-12-19T${hhmm}:00-03:00`);
const MONTHS = { Mar: '03', Dec: '12' };
const dateOf = s => { const [m, d] = s.split(' '); return Date.parse(`2026-${MONTHS[m]}-${d}T12:00:00-03:00`); };
function when(s) {
  if (!s || s === 'Never') return null;
  let m = s.match(/^Today (\d\d:\d\d)/); if (m) return today(m[1]);
  m = s.match(/^(\d+) days ago/); if (m) return NOW - +m[1] * DAY;
  if (s.startsWith('Yesterday')) return NOW - DAY;
  if (s.startsWith('Mon')) return NOW - 5 * DAY;
  return null;
}

/* ---------- agents, skills, guardrails ---------- */
const MODEL = { 'Opus 5.5': 'opus', 'Sonnet 5': 'sonnet', 'Haiku 4.5': 'haiku', 'No model': 'none' };
const agents = DEFAULT_AGENTS.map(a => { const m = D.AGENTS.find(x => x.id === a.id); return { ...a, model: MODEL[m.model], soul: m.soul, skills: m.skills }; });
const skills = D.SKILLS.map(s => ({ ...s, ver: s.installed ? s.ver.replace('pinned ', '') : '' }));
const guardrails = GUARDRAIL_DEFS.map(def => {
  // A guardrail the mockup has no row for (added to core later) appears with its definition and no history.
  const g = D.GUARDRAILS.find(x => x.name === def.name) ?? { ...def, on: true, fired: 0, last: 'Never' };
  const pct = D.ACTED[def.name];
  return { id: def.id, name: def.name, layer: g.layer, blocks: g.blocks, on: g.on, fired: g.fired, acted: pct == null ? 0 : Math.round(g.fired * pct / 100), lastTs: when(g.last) };
});

/* ---------- projects ---------- */
const GATES = [['Lint', 'pnpm lint'], ['Typecheck', 'pnpm tsc --noEmit'], ['Tests', 'pnpm vitest run'], ['Build', 'pnpm build']].map(([name, cmd]) => ({ name, cmd }));
const CONFIG = {
  ssh: p => ({ host: '203.0.113.24', user: 'deploy', deployCommand: 'bash scripts/deploy.sh', healthUrl: `https://${p.url}/health` }),
  actions: p => ({ workflow: '.github/workflows/deploy.yml', healthUrl: `https://${p.url}` }),
};
const projects = D.PROJECTS.map((p, k) => ({
  id: p.id, key: p.key, name: p.name, desc: p.desc, repo: p.repo, stack: p.stack,
  branchMain: 'main', branchStaging: 'staging', gates: GATES, budgets: { turns: 200, rounds: 100 }, autonomy: 'low-risk',
  deploy: { provider: p.deploy, config: (CONFIG[p.deploy] || (() => ({})))(p), connected: true },
  direction: D.DOCS[p.id]?.direction ?? `${p.name}: ${p.desc}.\n\nWrite who it is for, what matters and what you will not build. Every agent reads this before it starts.`,
  criteria: p.id === 'ledger' ? D.CRITERIA.map((c, i) => ({ id: `c${i + 1}`, ...c })) : [],
  defaultPreset: 'feature', url: p.url, health: p.health,
  seq: Math.max(...D.TASKS.filter(t => t.project === p.id).map(t => +t.id.split('-')[1])),
  createdAt: NOW - (300 - k * 90) * DAY,
}));

/* ---------- tasks, steps, events ---------- */
let eid = 0;
const ev = (o) => ({ id: ++eid, ts: NOW, projectId: null, taskId: null, round: null, stage: null, who: 'system', kind: 'line', lvl: 1, text: '', ...o });
const GENERIC = { planner: 'Plan ready with acceptance criteria.', builder: 'Change built in the worktree.', gates: 'Lint, typecheck, tests and build passed.', security: 'Pass. No findings.', tester: 'All tests passed.', reviewer: 'It does what was asked. Guide written.', shipper: 'PR is open.', qa: 'Every criterion met, with evidence.' };
const KIND = { planner: 'handoff', builder: 'handoff', gates: 'gate', security: 'verdict', tester: 'verdict', reviewer: 'verdict', shipper: 'deploy', qa: 'verdict' };
const UPDATED = { 'LED-12': today('12:47'), 'LED-11': dateOf('Dec 11'), 'TID-29': today('11:40'), 'FLD-08': today('10:05'), 'LED-13': today('13:58'), 'FLD-07': today('13:15'), 'TID-30': today('12:20'), 'LED-10': today('14:11'), 'TID-31': today('14:25'), 'ORB-01': today('14:22') };
const PR = { 'LED-13': '#41', 'LED-12': '#40', 'LED-11': '#38', 'FLD-07': '#12', 'TID-30': '#88' };
const SIM = 'LED-14';

function support(t) {
  const s = [];
  if (presetById(t.preset).lead === 'explorer') s.push('explorer');
  if (t.labels.includes('ui')) s.push('designer');
  if (['Review', 'Done'].includes(t.state)) s.push('scribe');
  if (t.auto) s.push('dispatcher');
  return s;
}

const tasks = D.TASKS.map((t, k) => {
  const [met, total] = t.crit;
  const sim = t.id === SIM;
  const criteria = sim
    ? D.RUN_LED14.criteria.map(c => ({ text: c.text, met: null, evidence: '' }))
    : Array.from({ length: total }, (_, i) => ({ text: `Acceptance criterion ${i + 1}`, met: i < met ? true : t.state === 'Done' || t.state === 'Review' ? false : null, evidence: i < met ? 'Evidence recorded by Amiga.' : '' }));
  const started = t.round > 0;
  return {
    id: t.id, projectId: t.project, title: t.title, intent: sim ? D.RUN_LED14.intent : t.title, preset: t.preset,
    state: t.state, at: sim ? 'planner' : t.at ?? null, pri: t.pri, risk: t.risk, labels: t.labels,
    round: sim ? 1 : t.round, turns: sim ? 0 : t.turns ?? 0, add: sim ? null : t.add ?? null, del: sim ? null : t.del ?? null,
    criteria, branch: started ? `bytery/${t.id.toLowerCase()}` : null, pr: PR[t.id] ?? null,
    preview: sim ? null : t.preview ?? null, needs: t.needs ?? null, snoozed: t.snoozed ?? null, auto: t.auto ?? null,
    paused: false, askShip: false, extraTurns: 0, support: sim ? ['designer'] : support(t),
    position: k + 1, createdAt: NOW - (k + 2) * 3 * 3600000, updatedAt: UPDATED[t.id] ?? NOW - (k + 1) * 3600000,
  };
});
const T = Object.fromEntries(tasks.map(t => [t.id, t]));

const stepId = (id, r, st) => `${id}-r${r}-${st}`;
const steps = [], details = {};
for (const t of tasks) {
  if (t.id === SIM) continue;
  const runs = presetById(t.preset).runs, atIdx = t.at ? STAGES.indexOf(t.at) : -1, r = Math.max(1, t.round);
  const mine = [], events = [];
  STAGES.forEach((st, k) => {
    if (!runs.includes(st)) return;
    let status = 'pending';
    if (t.state === 'Done' || t.state === 'Review') status = 'pass';
    else if (t.state === 'Running') status = k < atIdx ? 'pass' : k === atIdx ? 'running' : 'pending';
    else if (t.state === 'Blocked') status = k < atIdx ? 'pass' : k === atIdx ? 'fail' : 'pending';
    else if (t.state === 'Planned' || t.state === 'Queued') status = st === 'planner' ? 'pass' : 'pending';
    if (status === 'pending') return;
    const ts = t.updatedAt - (STAGES.length - k) * 90000;
    mine.push({ id: stepId(t.id, r, st), taskId: t.id, round: r, stage: st, status, turns: st === 'gates' ? 0 : 4 + ((k * 7 + t.id.length) % 19), secs: status === 'running' ? 0 : 30 + k * 23, startedAt: ts, output: null, guard: null });
    if (status !== 'running') events.push(ev({ ts: ts + 60000, projectId: t.projectId, taskId: t.id, round: r, stage: st, who: st, kind: KIND[st], text: status === 'fail' ? (t.needs || 'Failed.') : GENERIC[st] }));
  });
  if (!runs.length && t.round > 0) events.push(ev({ ts: t.updatedAt, projectId: t.projectId, taskId: t.id, round: r, who: 'explorer', kind: 'handoff', text: 'Report ready: what it is, how it runs, and the risks.' }));
  if (t.id !== 'LED-11') steps.push(...mine);
  details[t.id] = { task: t, steps: mine, events, diff: '', findings: null, guide: null, shots: [], rounds: Array.from({ length: r }, (_, i) => i === 0 ? 'First pass' : `Round ${i + 1}`) };
}

/* Activity feed (newest last). The LED-14 lines are left out: the replay produces them. */
const feed = D.ACTIVITY.filter(a => a.task !== SIM).map(a => ({ ...a, ts: today(a.t) })).sort((a, b) => a.ts - b.ts)
  .map(a => ev({ ts: a.ts, projectId: a.p, taskId: a.task, who: a.who, kind: a.kind, text: a.text }));

/* ---------- the rest of the snapshot ---------- */
const questions = D.QUESTIONS.map((q, k) => ({ id: q.id, taskId: q.task, from: q.from, short: q.short, detail: q.detail, suggestion: q.sol, options: q.options, needsHuman: !!q.needsHuman, status: 'open', answer: null, createdAt: [today('14:11'), today('12:02'), today('13:40')][k] }));
const allDecisions = D.DOCS.ledger.decisions.map((d, k) => ({ id: `d${k + 1}`, projectId: 'ledger', ts: dateOf(d.date), text: d.text, taskId: d.task }));
const simDecision = allDecisions.find(d => d.taskId === SIM);
const decisions = allDecisions.filter(d => d !== simDecision);
const TRIGGER = [{ type: 'schedule', spec: 'weekly mon 08:00' }, { type: 'schedule', spec: 'daily 02:00' }, { type: 'event', spec: 'issue.labeled:bug' }, { type: 'event', spec: 'task.approved' }];
const AUTO_LAST = [[NOW - 5 * DAY, 'Opened LED-12'], [today('02:00'), 'No findings'], [NOW - DAY, 'Opened LED-16'], [null, '']];
const automations = D.AUTOMATIONS.map((a, k) => ({ id: `a${k + 1}`, projectId: 'ledger', name: a.name, trigger: TRIGGER[k], preset: a.preset, intent: a.name, on: a.on, lastTs: AUTO_LAST[k][0], lastNote: AUTO_LAST[k][1] }));
const autopilot = D.AUTOPILOT.map((a, k) => ({ id: ['checks', 'conflicts', 'comments'][k], name: a.name, on: a.on, lastNote: a.last === 'Never' ? '' : a.last }));
const evals = { running: false, progress: 0, lastTs: today('11:02'), cases: D.EVAL_CASES.map((c, k) => ({ id: `e${k + 1}`, name: c.name, tests: c.tests, kind: c.turns <= 2 ? 'deterministic' : 'model', prev: c.prev, now: c.now, turns: c.turns, note: '' })) };
const chat = [
  { id: 'm1', who: 'chief', text: D.CHAT_SEED[0].text, ts: today('14:12') },
  { id: 'm2', who: 'you', text: D.CHAT_SEED[1].text, ts: today('14:33') },
  { id: 'm3', who: 'chief', text: 'LED-14 just started. PC is planning it now, and I will tell you if anything needs you.', ts: today('14:33') },
];
guardrails.find(g => g.id === 'paths').fired -= 1; // the replay fires it once more
guardrails.find(g => g.id === 'paths').lastTs = NOW - DAY;

const snapshot = {
  agents, projects, tasks, steps, questions, decisions, guardrails, automations, autopilot, skills, evals, chat,
  events: feed, meta: { version: '0.1.0', runner: 'fake', claude: 'connected', demo: true },
};
const snapshotJson = JSON.parse(JSON.stringify(snapshot)); // frozen before the replay mutates the task

/* ---------- the LED-14 replay ---------- */
const SEQ = [[1, 'planner'], [1, 'builder'], [1, 'gates'], [2, 'builder'], [2, 'gates'], [2, 'security'], [2, 'tester'], [2, 'reviewer'], [2, 'shipper'], [2, 'qa']];
const STAGE_MS = 4800, LEAD = 900;
const messages = [], simEvents = [], simSteps = {};
let task = { ...T[SIM] }, turns = 0;
const push = (at, m) => messages.push({ at: Math.round(at), m });
const upTask = (at, patch) => { task = { ...task, ...patch }; push(at, { t: 'upsert', k: 'tasks', v: task }); };
const upStep = (at, s) => { simSteps[s.id] = s; push(at, { t: 'upsert', k: 'steps', v: s }); };
const say = (at, o) => { const e = ev({ ts: NOW + at, projectId: 'ledger', taskId: SIM, ...o }); simEvents.push(e); push(at, { t: 'event', e }); };

SEQ.forEach(([r, st], k) => {
  const d = D.RUN_LED14.rounds[r - 1].steps[st], t0 = LEAD + k * STAGE_MS;
  const base = { id: stepId(SIM, r, st), taskId: SIM, round: r, stage: st, status: 'running', turns: 0, secs: 0, startedAt: NOW + t0, output: null, guard: null };
  upStep(t0, base);
  upTask(t0, { at: st, round: r, state: 'Running' });
  d.lines.filter(l => l.lvl === 3).forEach((l, j) => say(t0 + STAGE_MS * (0.24 + j * 0.13), { round: r, stage: st, who: st, kind: 'tool', lvl: 3, text: l.t, tool: l.tool }));
  if (d.guard) {
    const at = t0 + STAGE_MS * 0.42, g = guardrails.find(x => x.id === 'paths');
    say(at, { round: r, stage: st, who: 'guard', kind: 'guardrail', text: 'Protected path: an edit to .env.local was refused.' });
    upStep(at, { ...base, guard: d.guard });
    push(at, { t: 'upsert', k: 'guardrails', v: { ...g, fired: g.fired + 1, acted: g.acted, lastTs: NOW + at } });
  }
  d.lines.filter(l => l.lvl === 2).forEach(l => say(t0 + STAGE_MS * 0.64, { round: r, stage: st, who: st, kind: 'line', lvl: 2, text: l.t }));
  const end = t0 + STAGE_MS - 350;
  d.lines.filter(l => l.lvl === 1).forEach(l => say(end, { round: r, stage: st, who: st, kind: KIND[st], text: l.t }));
  upStep(end, { ...base, status: d.status, turns: d.turns, secs: d.secs, output: d.output ?? null, guard: d.guard ?? null });
  turns += d.turns;
  const patch = { turns };
  if (st === 'builder') Object.assign(patch, r === 1 ? { add: 128, del: 6, branch: 'bytery/led-14' } : { add: 141, del: 8 });
  if (st === 'shipper') Object.assign(patch, { pr: '#42', preview: 'ledger-git-led-14-you.vercel.app' });
  upTask(end, patch);
  if (d.status === 'fail') say(end + 120, { round: r, stage: st, who: st, kind: 'handoff', text: 'Sending it back to Mac with the output. Round 2 starts.' });
});
const END = LEAD + SEQ.length * STAGE_MS;
upTask(END, { state: 'Review', at: 'qa', support: ['designer', 'scribe'], criteria: D.RUN_LED14.criteria.map(c => ({ text: c.text, met: true, evidence: c.ev })) });
say(END + 200, { who: 'scribe', kind: 'handoff', text: 'Decisions log updated with the theme storage rule.' });
push(END + 200, { t: 'upsert', k: 'decisions', v: simDecision });
push(END + 400, { t: 'toast', text: 'LED-14 passed QA. It is waiting for your review.' });

const diff = (() => {
  const out = [];
  for (const [k, l] of D.RUN_LED14.diff) {
    if (k === 'h') out.push(`diff --git a/${l} b/${l}`, `--- a/${l}`, `+++ b/${l}`, '@@');
    else out.push(k + l);
  }
  return out.join('\n');
})();
details[SIM] = {
  task, steps: Object.values(simSteps), events: simEvents, diff, findings: D.RUN_LED14.findings, guide: D.RUN_LED14.guide,
  shots: [{ label: 'Before', url: 'demo/shots/settings-light.svg' }, { label: 'After', url: 'demo/shots/settings-dark.svg' }],
  rounds: D.RUN_LED14.rounds.map(r => r.why),
};

/* ---------- write ---------- */
const out = root + 'apps/web/public/demo/';
mkdirSync(out + 'shots', { recursive: true });
const providers = PROVIDERS.map(p => ({ id: p.id, ...PROVIDER_INFO[p.id], fields: p.fields }));
writeFileSync(out + 'recording.json', JSON.stringify({ recordedAt: NOW, taskId: SIM, snapshot: snapshotJson, messages, details, providers }));
const shot = (bg, fg, sw) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="${bg}"/><g fill="${fg}"><rect x="38" y="30" width="110" height="9" rx="4.5" opacity=".8"/><rect x="38" y="62" width="200" height="7" rx="3.5" opacity=".3"/><rect x="38" y="84" width="150" height="7" rx="3.5" opacity=".3"/><rect x="38" y="106" width="176" height="7" rx="3.5" opacity=".3"/></g><rect x="252" y="27" width="30" height="16" rx="8" fill="${sw}"/><circle cx="${sw === '#ff5c93' ? 274 : 260}" cy="35" r="5.5" fill="${bg}"/></svg>`;
writeFileSync(out + 'shots/settings-light.svg', shot('#f6f5f1', '#2a2c30', '#b9b7ae'));
writeFileSync(out + 'shots/settings-dark.svg', shot('#1b1c1f', '#ecebe6', '#ff5c93'));
console.log(`recording.json: ${tasks.length} tasks, ${steps.length} steps, ${feed.length} events, ${messages.length} messages, ${(END / 1000).toFixed(1)}s`);
