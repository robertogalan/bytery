/* Bytery mockup: views and interactions. No backend. Data lives in data.js. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- icons: one stroke weight, authored ---------- */
const ICON = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  inbox: 'M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 2.5h4l1-2.5h5',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  crew: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.900 6.5 5.5M16 4.500a3.500 3.500 0 0 1 0 6.500M18.500 15c1.700.800 2.700 2.500 3 5',
  shield: 'M12 3l7 3v5.5c0 4.300-2.900 7.600-7 9.500-4.100-1.900-7-5.200-7-9.500V6z',
  flask: 'M9 3h6M10 3v6l-5 9.500A1.500 1.500 0 0 0 6.300 21h11.400a1.500 1.500 0 0 0 1.300-2.500L14 9V3M7.500 15h9',
  stats: 'M5 20V10M12 20V4M19 20v-7',
  chat: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4.500 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600L19 19M19 5l-1.400 1.400M6.400 17.600L5 19',
  moon: 'M20 14.500A8 8 0 0 1 9.500 4 8 8 0 1 0 20 14.500z',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 5l12 7-12 7z',
  stop: 'M6 6h12v12H6z',
  skip: 'M5 5l9 7-9 7zM18 5v14',
  retry: 'M4 12a8 8 0 1 0 2.600-5.900M4 4v4.500h4.500',
  back: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v4',
  ask: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.500 9.500a2.500 2.500 0 1 1 3.700 2.200c-.800.500-1.200 1-1.200 1.800M12 17v.100',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  x: 'M6 6l12 12M18 6L6 18',
  gate: 'M4 7l1.500 1.500L8 6M4 13l1.500 1.500L8 12M4 19l1.500 1.500L8 18M11 7h9M11 13h9M11 19h9',
  deploy: 'M7 18a4.500 4.500 0 0 1-.500-9A6 6 0 0 1 18 10.500a3.800 3.800 0 0 1-.500 7.500M12 20v-8M9 14.500l3-3 3 3',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.500v5M8 14.500v5',
  board: 'M4 5h4.500v14H4zM9.800 5h4.500v9H9.800zM15.500 5H20v11h-4.500z',
  link: 'M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9',
  menu: 'M4 7h16M4 12h16M4 17h16',
  bolt: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.500 11h13v9h-13z',
  branch: 'M7 6.500v11M7 6.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM7 20.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM17 9.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM17 9.500c0 3-3 3.500-10 4',
  doc: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
};
const ico = (n, cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;

/* ---------- avatars: generated images in avatars/<id>.webp, drawn keyboard until they exist ---------- */
const noImg = new Set();
const KEYS = `<svg viewBox="0 0 40 40" aria-hidden="true"><rect x="6" y="15" width="28" height="13" rx="2.5" fill="rgba(255,255,255,.88)"/><g fill="rgba(0,0,0,.5)"><rect x="9" y="18" width="3" height="2.5" rx=".6"/><rect x="13.500" y="18" width="3" height="2.5" rx=".6"/><rect x="18" y="18" width="3" height="2.5" rx=".6"/><rect x="22.500" y="18" width="3" height="2.5" rx=".6"/><rect x="27" y="18" width="4" height="2.5" rx=".6"/><rect x="9" y="22.500" width="4" height="2.5" rx=".6"/><rect x="14.500" y="22.500" width="11" height="2.5" rx=".6"/><rect x="27" y="22.500" width="4" height="2.5" rx=".6"/></g></svg>`;
function avatar(id, size = 28) {
  const a = AG[id]; if (!a) return '';
  return `<span class="av" style="width:${size}px;height:${size}px;background:hsl(${a.hue} 40% 36%)" role="img" aria-label="${a.name}, ${a.machine}" title="${a.name}: ${a.machine}">${KEYS}${noImg.has(id) ? '' : `<img src="avatars/${id}.webp" data-av="${id}" alt="">`}</span>`;
}
document.addEventListener('error', e => { const i = e.target; if (i.tagName === 'IMG' && i.dataset.av) { noImg.add(i.dataset.av); i.remove(); } }, true);
const stageIcon = (s, size = 40) => avatar(s, size);

/* ---------- state ---------- */
const SEQ = [[1, 'planner'], [1, 'builder'], [1, 'gates'], [2, 'builder'], [2, 'gates'], [2, 'security'], [2, 'tester'], [2, 'reviewer'], [2, 'shipper'], [2, 'qa']];
const END = SEQ.length;
const S = {
  verbosity: 1, chat: false, tab: 'lines', sel: null, follow: true, round: null,
  sim: { i: 5, paused: false, askShip: false },
  questions: QUESTIONS.slice(), chatLog: CHAT_SEED.slice(), crewSel: 'planner',
  provider: {}, act: { p: '', who: '', kind: '' }, preset: '', evalRun: 0,
};
const task = id => TASKS.find(t => t.id === id);
const fmtSecs = s => s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
const VERB = ['', 'Headlines', 'Key exchanges', 'Full'];

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600);
}

/* ---------- run model ---------- */
const involved = (t, s) => s === 'chief' || (s === 'explorer' && PRESET[t.preset].lead === 'explorer') || (s === 'designer' && t.labels.includes('ui')) || (s === 'scribe' && ['Review', 'Done'].includes(t.state)) || (s === 'dispatcher' && !!t.auto);
const GENERIC = { planner: 'Plan ready with acceptance criteria.', builder: 'Change built in the worktree.', gates: 'Lint, typecheck, tests and build passed.', security: 'Pass. No findings.', tester: 'All tests passed.', reviewer: 'It does what was asked. Guide written.', shipper: 'PR is open.', qa: 'Every criterion met, with evidence.' };

function runOf(t) {
  if (t.id === 'LED-14') {
    const i = S.sim.i, rounds = [];
    RUN_LED14.rounds.forEach(r => {
      if (r.n === 2 && i < 3) return;
      const steps = {};
      STAGES.forEach(st => {
        const k = SEQ.findIndex(([n, s]) => n === r.n && s === st);
        if (k < 0) { steps[st] = { status: r.n === 2 && st === 'planner' ? 'prev' : 'pending', lines: [] }; return; }
        const d = r.steps[st];
        steps[st] = k < i ? d : k === i ? { ...d, status: 'running', guard: null, output: null, lines: [{ lvl: 1, t: 'Working on it.' }] } : { status: 'pending', lines: [] };
      });
      rounds.push({ n: r.n, why: r.why, steps });
    });
    return { rounds, criteria: RUN_LED14.criteria.map(c => ({ ...c, met: i >= END })), intent: RUN_LED14.intent, diff: RUN_LED14.diff, findings: i > 7 ? RUN_LED14.findings : null, guide: i > 7 ? RUN_LED14.guide : null };
  }
  const inPreset = PRESET[t.preset].runs, steps = {};
  const atIdx = t.at ? STAGES.indexOf(t.at) : -1;
  STAGES.forEach((st, k) => {
    if (!inPreset.includes(st)) { steps[st] = { status: 'skip', lines: [] }; return; }
    let status = 'pending';
    if (t.state === 'Done' || t.state === 'Review') status = 'pass';
    else if (t.state === 'Running') status = k < atIdx ? 'pass' : k === atIdx ? 'running' : 'pending';
    else if (t.state === 'Blocked') status = k < atIdx ? 'pass' : k === atIdx ? 'fail' : 'pending';
    else if (t.state === 'Planned' || t.state === 'Queued') status = st === 'planner' ? 'pass' : 'pending';
    const text = status === 'pass' ? GENERIC[st] : status === 'running' ? 'Working on it.' : status === 'fail' ? (t.needs || 'Failed.') : '';
    steps[st] = { status, turns: status === 'pending' ? 0 : 4 + ((k * 7 + t.id.length) % 19), secs: 30 + k * 23, lines: text ? [{ lvl: 1, t: text }] : [] };
  });
  const [met, total] = t.crit;
  return { rounds: [{ n: Math.max(1, t.round), why: t.round > 1 ? `Round ${t.round}` : 'First pass', steps }],
    criteria: Array.from({ length: total }, (_, k) => ({ text: `Acceptance criterion ${k + 1}`, ev: k < met ? 'Evidence recorded by Amiga.' : '', met: k < met })),
    intent: t.title, diff: null, findings: null, guide: null };
}
function syncSimTask() {
  const t = task('LED-14'), i = S.sim.i;
  if (i >= END) { t.state = 'Review'; t.at = 'qa'; t.crit = [4, 4]; t.round = 2; }
  else { t.state = 'Running'; t.at = SEQ[i][1]; t.round = SEQ[i][0]; t.crit = [0, 4]; }
  t.turns = SEQ.slice(0, i).reduce((n, [r, s]) => n + RUN_LED14.rounds[r - 1].steps[s].turns, 0);
  t.add = i >= 4 ? 141 : 128; t.del = i >= 4 ? 8 : 6;
}

/* ---------- small pieces ---------- */
function statusChip(st) {
  return { pass: `<span class="chip ok">${ico('check')}Passed</span>`, fail: `<span class="chip bad">${ico('x')}Failed</span>`,
    running: `<span class="chip run">Working</span>`, pending: `<span class="chip">Waiting</span>`,
    skip: `<span class="chip">Not in preset</span>`, prev: `<span class="chip ok">Done in v1</span>` }[st];
}
function strip(t) {
  const steps = runOf(t).rounds.at(-1).steps;
  return `<span class="strip" title="Pipeline position">${STAGES.map(s => {
    const st = steps[s].status;
    return `<i class="${st === 'pass' || st === 'prev' ? 'done' : st === 'running' ? 'now' : st === 'fail' ? 'fail' : st === 'skip' ? 'skip' : ''}"></i>`;
  }).join('')}</span>`;
}
const riskChip = t => `<span class="chip ${t.risk === 'High' ? 'bad' : t.risk === 'Medium' ? 'warn' : ''}">${t.risk} risk</span>`;
const diffn = t => t.add != null ? `<span class="diffn"><span class="a">+${t.add}</span> <span class="d">-${t.del}</span></span>` : '';
const pri = p => `<span class="pri ${p}" title="${p} priority"><i></i><i></i><i></i></span>`;
const presetStrip = id => `<span class="preset-strip" title="Stages this preset runs">${STAGES.map(s => `<i class="${(id ? PRESET[id].runs : STAGES).includes(s) ? 'on' : ''}"></i>`).join('')}</span>`;

/* ---------- shell ---------- */
function renderNav(route) {
  const item = (href, icon, label, extra = '') => `<a href="#${href}" ${route === href || (href !== '/dashboard' && route.startsWith(href)) ? 'aria-current="page"' : ''}>${ico(icon)}<span>${label}</span>${extra}</a>`;
  $('#nav').innerHTML =
    item('/dashboard', 'home', 'Dashboard') +
    item('/inbox', 'inbox', 'Inbox', S.questions.length ? `<span class="count">${S.questions.length}</span>` : '') +
    item('/activity', 'activity', 'Activity') +
    item('/crew', 'crew', 'Crew') +
    item('/guardrails', 'shield', 'Guardrails') +
    item('/evals', 'flask', 'Evals') +
    item('/stats', 'stats', 'Stats') +
    `<h2>Projects</h2>` +
    PROJECTS.map(p => `<a href="#/p/${p.id}" ${route.startsWith('/p/' + p.id) ? 'aria-current="page"' : ''}><span class="pk">${p.name[0]}</span><span>${p.name}</span>${TASKS.some(t => t.project === p.id && t.state === 'Running') ? '<span class="live" title="A task is running"></span>' : ''}</a>`).join('') +
    `<a href="#/new">${ico('plus')}<span>New project</span></a>`;
}
function renderTop(crumb) {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('#top').innerHTML = `
    <button class="btn ghost icon only-phone" data-act="open-side" aria-label="Open menu">${ico('menu')}</button>
    <div class="crumb">${crumb}</div><span class="sp"></span>
    <div class="seg hide-phone" role="group" aria-label="How much agents show">
      ${[1, 2, 3].map(n => `<button data-act="verb" data-n="${n}" aria-pressed="${S.verbosity === n}" title="Press ${n}">${VERB[n]}</button>`).join('')}
    </div>
    <button class="btn hide-phone" data-act="palette">${ico('search')}<span class="muted">Search</span><kbd>Ctrl K</kbd></button>
    <button class="btn ghost icon" data-act="theme" aria-label="Switch to ${dark ? 'light' : 'dark'} theme">${ico(dark ? 'sun' : 'moon')}</button>
    <button class="btn ${S.chat ? '' : 'ghost'} icon" data-act="chat" aria-label="Chat with C64" aria-pressed="${S.chat}">${ico('chat')}</button>`;
}

/* ---------- views ---------- */
const V = {};

V.dashboard = () => {
  const rows = PROJECTS.map(p => {
    const ts = TASKS.filter(t => t.project === p.id), run = ts.find(t => t.state === 'Running');
    const n = s => ts.filter(t => t.state === s).length;
    const prov = DEPLOY_PROVIDERS.find(d => d.id === p.deploy).name;
    return `<a class="row prow" href="#/p/${p.id}">
      <div><div class="pname">${p.name}</div><div class="pdesc">${p.desc}</div></div>
      <div class="c-run">${run ? `<div class="runline">${stageIcon(run.at, 24)}<span class="t">${esc(run.title)}</span></div><div style="margin-top:7px">${strip(run)}</div>` : '<span class="faint">Idle</span>'}</div>
      <div class="hide-phone muted num">${n('Queued')} queued, ${n('Review')} in review${n('Blocked') ? `, <span style="color:var(--warn)">${n('Blocked')} blocked</span>` : ''}</div>
      <div><span class="chip ${p.health === 'ok' ? 'ok' : 'warn'}"><span class="dot ${p.health === 'ok' ? 'ok' : 'warn'}"></span>${p.health === 'ok' ? 'Healthy' : 'Deploying'}</span></div>
      <div class="hide-phone"><div>${prov}</div><div class="mono faint">${p.url}</div></div>
    </a>`;
  }).join('');
  const row = (t, extra = '') => `<div class="row srow">${t.at && t.state === 'Running' ? stageIcon(t.at, 24) : '<span class="mono faint" style="width:24px"></span>'}<a href="#/run/${t.id}" class="t"><span class="mono faint">${t.id}</span> ${esc(t.title)}</a>${extra}<span class="hide-phone">${t.state === 'Running' ? strip(t) : diffn(t)}</span><button class="btn ghost icon" data-act="snooze" data-id="${t.id}" aria-label="${t.snoozed ? 'Wake' : 'Snooze'} ${t.id}" title="${t.snoozed ? 'Wake' : 'Snooze until tomorrow'}">${ico(t.snoozed ? 'play' : 'clock')}</button></div>`;
  const awake = TASKS.filter(t => !t.snoozed);
  const buckets = [
    ['Needs you', [...S.questions.map(q => `<a class="row srow" href="#/inbox">${avatar(q.from, 24)}<span class="t">${esc(q.short)}</span><span class="chip mono">${q.task}</span><span class="chip warn hide-phone">Question</span><span></span></a>`),
      ...awake.filter(t => t.state === 'Review').map(t => row(t, '<span class="chip ok">Review</span>'))]],
    ['Working', awake.filter(t => t.state === 'Running').map(t => row(t, `<span class="chip run">${AG[t.at].name}</span>`))],
    ['Snoozed', TASKS.filter(t => t.snoozed).map(t => row(t, `<span class="chip">${esc(t.snoozed)}</span>`))],
    ['Done today', awake.filter(t => t.state === 'Done').slice(0, 3).map(t => row(t, '<span class="chip ok">Shipped</span>'))],
  ];
  return { crumb: 'Dashboard', html: `<div class="page">
    <h1>Dashboard</h1>
    <p class="sub">${TASKS.filter(t => t.state === 'Running').length} tasks running across ${PROJECTS.length} projects. ${buckets[0][1].length} need you.</p>
    ${buckets.filter(b => b[1].length).map(([name, items]) => `<h2 class="sec">${name} <span class="faint num">${items.length}</span></h2><div class="rows">${items.join('')}</div>`).join('')}
    <h2 class="sec">Projects</h2>
    <div class="rows">
      <div class="row head prow hide-phone"><span>Project</span><span>Running now</span><span>Queue</span><span>Health</span><span>Deploy</span></div>
      ${rows}
    </div>
    <div style="margin-top:14px"><a class="btn primary" href="#/new">${ico('plus')}New project</a></div>
  </div>` };
};

V.new = () => ({ crumb: 'New project', html: `<div class="page" style="max-width:720px">
  <h1>New project</h1>
  <p class="sub">Describe the app. PC plans it, Mac scaffolds a repo, and Courier publishes it. You get a live URL.</p>
  <div class="intent" style="margin-top:20px">
    <textarea id="new-intent" rows="3" placeholder="A habit tracker with streaks and a weekly summary" aria-label="Describe the app"></textarea>
    <div class="intent-bar"><span class="chip">New project</span>${presetStrip('new-project')}<span class="sp"></span></div>
  </div>
  <h2 class="sec">Where it goes live</h2>
  <div class="providers">${DEPLOY_PROVIDERS.slice(0, 4).map((d, k) => `<button class="prov" data-act="newprov" aria-pressed="${k === 0}"><b>${d.name}<span class="chip">${d.tag}</span></b><small>${d.note}</small></button>`).join('')}</div>
  <p class="muted" style="margin-top:10px;font-size:12.5px">Vercel's free Hobby plan is for personal, non-commercial projects.</p>
  <div style="margin-top:20px"><button class="btn primary" data-act="create-project">Create and build</button></div>
</div>` });

function projectHead(p, tab) {
  const t = (id, href, icon, label) => `<a href="#/p/${p.id}${href}" ${tab === id ? 'aria-current="page"' : ''}>${ico(icon)}${label}</a>`;
  return `<h1>${p.name}</h1><p class="sub">${p.desc}. <span class="mono">${p.repo}</span></p>
    <div class="tabs">${t('board', '', 'board', 'Board')}${t('docs', '/docs', 'doc', 'Docs')}${t('automations', '/automations', 'clock', 'Automations')}${t('settings', '/settings', 'settings', 'Settings and deploy')}</div>`;
}
V.docs = (id) => {
  const p = PRJ[id]; if (!p) return V.dashboard();
  const d = DOCS[id] || { direction: `${p.name}: ${p.desc}.\n\nWrite who it is for, what matters and what you will not build. Every agent reads this before it starts.`, decisions: [] };
  return { crumb: `<a href="#/p/${p.id}">${p.name}</a><span class="faint">/</span><span>Docs</span>`, html: `<div class="page">
    ${projectHead(p, 'docs')}
    <div class="two docs">
      <section><h2 class="sec" style="margin-top:0">Direction</h2><p class="muted" style="font-size:13px;margin-bottom:10px;max-width:60ch">Every agent reads this before it starts. Keep it short.</p>
        <textarea class="input" rows="16" aria-label="Direction" style="font-size:14px">${esc(d.direction)}</textarea>
        <div style="margin-top:10px"><button class="btn primary" data-act="toast" data-msg="Direction saved. The crew reads it from the next task.">Save</button></div></section>
      <section><h2 class="sec" style="margin-top:0">Decisions log</h2><p class="muted" style="font-size:13px;margin-bottom:10px;display:flex;gap:8px;align-items:center">${avatar('scribe', 22)}Kept by Amstrad after each task. Beeb reviews new changes against it.</p>
        <ul class="rows decisions">${d.decisions.map(x => `<li class="row"><span class="mono faint">${x.date}</span><span>${esc(x.text)}</span><a class="chip mono" href="#/run/${x.task}">${x.task}</a></li>`).join('') || '<li class="empty">No decisions recorded yet.</li>'}</ul></section>
    </div>
  </div>` };
};
V.automations = (id) => {
  const p = PRJ[id]; if (!p) return V.dashboard();
  return { crumb: `<a href="#/p/${p.id}">${p.name}</a><span class="faint">/</span><span>Automations</span>`, html: `<div class="page">
    ${projectHead(p, 'automations')}
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:12px">${avatar('dispatcher', 28)}<p class="muted" style="max-width:66ch">C128 starts work on a schedule or when something happens. Every run is a normal task with the same gates, guardrails and budgets.</p></div>
    <div class="tscroll"><div class="rows" style="min-width:720px">
      <div class="row head arow"><span>Automation</span><span>Trigger</span><span>Preset</span><span>Last run</span><span>On</span></div>
      ${AUTOMATIONS.map((x, k) => `<div class="row arow"><b style="font-weight:600">${x.name}</b><span class="muted">${x.trigger}</span><span><span class="chip">${PRESET[x.preset].name}</span></span><span class="muted" style="font-size:12.5px">${x.last}</span><button class="switch" role="switch" aria-checked="${x.on}" aria-label="${x.name}" data-act="auto" data-k="${k}"></button></div>`).join('')}
    </div></div>
    <div style="margin-top:12px"><button class="btn" data-act="toast" data-msg="Describe the automation in plain words and C128 sets it up">${ico('plus')}New automation</button></div>
    <h2 class="sec">Autopilot for open pull requests</h2>
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:12px">${avatar('shipper', 28)}<p class="muted" style="max-width:66ch">Courier keeps open PRs healthy without a new task. Each fix is a commit on the same branch and passes the same gates.</p></div>
    <div class="rows">${AUTOPILOT.map((x, k) => `<div class="row" style="grid-template-columns:minmax(0,1fr) auto 40px"><b style="font-weight:600">${x.name}</b><span class="muted" style="font-size:12.5px">${x.last}</span><button class="switch" role="switch" aria-checked="${x.on}" aria-label="${x.name}" data-act="pilot" data-k="${k}"></button></div>`).join('')}</div>
  </div>` };
};
function cardHTML(t) {
  return `<a class="card" href="#/run/${t.id}" draggable="true" data-id="${t.id}">
    <div class="id">${t.id}</div><div class="ttl">${esc(t.title)}</div>
    <div class="meta">${pri(t.pri)}<span class="chip">${PRESET[t.preset].name}</span>${t.round > 1 ? `<span class="chip">v${t.round}</span>` : ''}${t.risk === 'High' ? riskChip(t) : ''}<span class="sp"></span>${diffn(t)}${t.state === 'Running' ? stageIcon(t.at, 22) : ''}</div>
    ${t.state === 'Running' ? `<div style="margin-top:9px">${strip(t)}</div>` : ''}
    ${t.needs ? `<div class="need-line">${ico('ask')}${esc(t.needs)}</div>` : ''}
    ${t.snoozed ? `<div class="need-line" style="color:var(--faint)">${ico('clock')}Snoozed ${esc(t.snoozed)}</div>` : ''}
  </a>`;
}
V.project = (id) => {
  const p = PRJ[id]; if (!p) return V.dashboard();
  const ts = TASKS.filter(t => t.project === id);
  return { crumb: `<a href="#/dashboard">Projects</a><span class="faint">/</span><span>${p.name}</span>`, html: `<div class="page wide">
    ${projectHead(p, 'board')}
    <div class="intent" style="max-width:860px">
      <textarea id="intent" rows="2" placeholder="What do you want built? Say it in plain words." aria-label="Intent"></textarea>
      <div class="intent-bar">
        <select class="input" id="preset" style="width:auto" aria-label="Preset"><option value="">Let PC choose</option>${PRESETS.map(x => `<option value="${x.id}" ${S.preset === x.id ? 'selected' : ''}>${x.name}</option>`).join('')}</select>
        <span id="preset-info" class="muted" style="display:flex;gap:10px;align-items:center;font-size:12.5px">${presetStrip(S.preset)}<span>${S.preset ? PRESET[S.preset].out : 'PC picks the preset from your words'}</span></span>
        <span class="sp"></span><button class="btn primary" data-act="plan">Plan it</button>
      </div>
    </div>
    <div class="board" id="board">${COLUMNS.map(c => {
      const list = ts.filter(t => t.state === c);
      return `<section class="col" data-col="${c}" aria-label="${c}"><h3>${c}<span class="n">${list.length}</span></h3>${list.map(cardHTML).join('')}</section>`;
    }).join('')}</div>
  </div>` };
};

function providerDetail(p, id) {
  const d = DEPLOY_PROVIDERS.find(x => x.id === id);
  const tokenForm = name => `<div class="grid2"><div class="field"><label for="tok">${name} access token</label><input class="input" id="tok" type="password" placeholder="Stored encrypted, never shown again"></div><div style="align-self:end"><button class="btn" data-act="toast" data-msg="${name} connected">Connect ${name}</button></div></div>`;
  const body = {
    vercel: `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="chip ok"><span class="dot ok"></span>Connected as you (Hobby)</span><span class="mono faint">${p.url}</span></div>
      <ul class="steps" style="margin-top:12px">
        ${['Bytery created the Vercel project and linked it to the repo', 'Framework detected: ' + p.stack, 'Every task gets its own preview URL, used by Amiga for browser checks', 'Merging to main deploys production; Courier watches health and rolls back on failure'].map(s => `<li>${ico('check')}<span>${s}</span></li>`).join('')}
      </ul><p class="muted" style="font-size:12.5px;margin-top:8px">The Hobby plan is for personal, non-commercial projects.</p>`,
    ssh: `<div class="grid2">
      <div class="field"><label for="h">Host</label><input class="input mono" id="h" value="203.0.113.24"></div>
      <div class="field"><label for="u">User</label><input class="input mono" id="u" value="deploy"></div>
      <div class="field" style="grid-column:1/-1"><label for="k">Private key</label><textarea class="input mono" id="k" rows="2" placeholder="Paste a private key. Stored encrypted, never shown again."></textarea></div>
      <div class="field"><label for="c">Deploy command</label><input class="input mono" id="c" value="bash scripts/deploy.sh"></div>
      <div class="field"><label for="hu">Health URL</label><input class="input mono" id="hu" value="https://${p.url}/health"></div>
    </div><div style="margin-top:12px"><button class="btn" data-act="toast" data-msg="Connected. Health returned 200.">Test connection</button></div>`,
    aws: `<div class="grid2">
      <div class="field"><label for="ak">Access key ID</label><input class="input mono" id="ak" placeholder="AKIA…"></div>
      <div class="field"><label for="sk">Secret access key</label><input class="input mono" id="sk" type="password" placeholder="Stored encrypted"></div>
      <div class="field"><label for="rg">Region</label><select class="input" id="rg"><option>us-east-1</option><option>sa-east-1</option><option>eu-west-1</option></select></div>
      <div class="field"><span class="lbl">Target</span><div class="seg"><button aria-pressed="true">Amplify</button><button aria-pressed="false">S3 + CloudFront</button><button aria-pressed="false">EC2</button></div></div>
    </div>`,
    actions: `<div class="grid2"><div class="field"><label for="wf">Workflow</label><select class="input" id="wf"><option>.github/workflows/deploy.yml</option><option>.github/workflows/ci.yml</option></select></div><div class="field"><label for="hu2">Health URL</label><input class="input mono" id="hu2" value="https://${p.url}"></div></div><p class="muted" style="font-size:12.5px;margin-top:10px">Courier waits for the workflow run and reads its result.</p>`,
    none: `<p class="muted">Tasks stop at the pull request. You merge and deploy yourself.</p>`,
  }[id] || tokenForm(d.name);
  return `<div class="panel prov-detail"><div style="display:flex;gap:8px;align-items:center;margin-bottom:12px"><b>${d.name}</b><span class="chip">${d.tag}</span></div>${body}</div>`;
}
V.settings = (id) => {
  const p = PRJ[id]; if (!p) return V.dashboard();
  const sel = S.provider[id] || p.deploy;
  const provOpts = v => DEPLOY_PROVIDERS.map(d => `<option ${d.id === v ? 'selected' : ''}>${d.name}</option>`).join('');
  return { crumb: `<a href="#/p/${p.id}">${p.name}</a><span class="faint">/</span><span>Settings</span>`, html: `<div class="page">
    ${projectHead(p, 'settings')}
    <div class="form">
      <section><h2>Deploy</h2><p>Pick where this project goes live. With Vercel the whole path is hands-free; other providers need credentials once.</p>
        <div class="providers">${DEPLOY_PROVIDERS.map(d => `<button class="prov" data-act="prov" data-id="${d.id}" aria-pressed="${d.id === sel}"><b>${d.name}<span class="chip">${d.tag}</span></b><small>${d.note}</small></button>`).join('')}</div>
        ${providerDetail(p, sel)}
        <p class="locked">${ico('lock')}Deploy credentials never reach an agent. The runner deploys; Courier decides and reports.</p>
      </section>
      <section><h2>Environments</h2><p>Each environment has its own branch, provider and ship rule.</p>
        <div class="envs">
          ${[['Preview', 'task branch', 'Every task, automatic'], ['Staging', 'staging', 'Merge when checks pass'], ['Production', 'main', 'Ask me before shipping']].map(([n, b, rule], k) => `<div class="panel env"><b>${n}</b><select class="input" aria-label="${n} provider">${provOpts(k === 2 ? sel : sel)}</select><input class="input mono" value="${b}" aria-label="${n} branch"><span class="muted hide-phone" style="font-size:12.5px">${rule}</span></div>`).join('')}
        </div>
        <div style="margin-top:12px"><button class="btn" data-act="toast" data-msg="Promoting staging to main through the same checks">${ico('deploy')}Promote staging to production</button></div>
      </section>
      <section><h2>Gates</h2><p>Shell checks that run before any model reviews the work. A failure goes back to Mac with the output.</p>
        <div class="grid2">${[['Lint', 'pnpm lint'], ['Typecheck', 'pnpm tsc --noEmit'], ['Tests', 'pnpm vitest run'], ['Build', 'pnpm build']].map(([l, c]) => `<div class="field"><label>${l}<input class="input mono" value="${c}" style="margin-top:5px"></label></div>`).join('')}</div>
      </section>
      <section><h2>Budgets and autonomy</h2><p>When a budget runs out the task moves to Blocked and C64 asks you one question.</p>
        <div class="grid2">
          <div class="field"><label>Turns per task<input class="input mono" value="200" style="margin-top:5px"></label></div>
          <div class="field"><label>Loop-back rounds per task<input class="input mono" value="3" style="margin-top:5px"></label></div>
          <div class="field" style="grid-column:1/-1"><span class="lbl">Autonomy</span><div class="seg" data-seg><button aria-pressed="false">Ask at each stage</button><button aria-pressed="false">Ask before shipping</button><button aria-pressed="true">Ship low risk on its own</button><button aria-pressed="false">Full auto</button></div></div>
        </div>
      </section>
      <section><h2>Review criteria</h2><p>Your rules, in plain words. Beeb checks every change against them, and each one appears on the Guardrails screen.</p>
        <div class="rows">${CRITERIA.map(c => `<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><input class="input" value="${esc(c.text)}" aria-label="Criterion"><span class="muted num" style="font-size:12.5px">${c.hits} findings, ${c.fixed} fixed</span></div>`).join('')}</div>
        <div style="margin-top:10px"><button class="btn" data-act="toast" data-msg="Write the rule in plain words">${ico('plus')}Add a criterion</button></div>
      </section>
      <section><h2>Repository</h2><p>Each task works in its own worktree and branch.</p>
        <div class="grid2"><div class="field"><label>Repository<input class="input mono" value="${p.repo}" style="margin-top:5px"></label></div><div class="field"><label>Default preset<select class="input" style="margin-top:5px">${PRESETS.map(x => `<option>${x.name}</option>`).join('')}</select></label></div></div>
      </section>
    </div>
  </div>` };
};

V.run = (id) => {
  const t = task(id); if (!t) return V.dashboard();
  const p = PRJ[t.project], run = runOf(t), isSim = t.id === 'LED-14';
  if (!S.round || !run.rounds.some(r => r.n === S.round)) S.round = run.rounds.at(-1).n;
  if (isSim && S.follow) S.round = run.rounds.at(-1).n;
  const R = run.rounds.find(r => r.n === S.round);
  const running = STAGES.find(s => R.steps[s].status === 'running');
  const lastDone = [...STAGES].reverse().find(s => ['pass', 'fail'].includes(R.steps[s].status));
  if (S.follow || !S.sel || !R.steps[S.sel]) S.sel = running || lastDone || 'planner';
  const step = R.steps[S.sel];
  const failed = STAGES.find(s => R.steps[s].status === 'fail');
  const nextRound = run.rounds.find(r => r.n === R.n + 1);
  const guards = run.rounds.reduce((n, r) => n + STAGES.filter(s => r.steps[s].guard).length, 0);
  const turns = t.turns || 0, done = isSim ? S.sim.i >= END : t.state !== 'Running';

  const nodes = STAGES.map(s => {
    const st = R.steps[s];
    return `<button class="node ${st.status}" data-act="sel" data-stage="${s}" aria-pressed="${S.sel === s}" aria-label="${STAGE_NAME[s]}, ${STAGE_ROLE[s]}, ${st.status}">
      ${stageIcon(s, 40)}<span class="nm">${STAGE_NAME[s]}</span><span class="rl">${STAGE_ROLE[s]}</span>
      <span class="st">${statusChip(st.status)}</span>
      <span class="tn">${st.status === 'pass' || st.status === 'fail' ? (st.turns ? st.turns + ' turns' : fmtSecs(st.secs)) : ''}</span>
      ${st.guard ? `<span class="shield" title="A guardrail fired here">${ico('shield')}</span>` : ''}
    </button>`;
  }).join('');

  const previewReady = done || STAGES.indexOf(t.at) > STAGES.indexOf('shipper');
  const shown = step.lines.filter(l => l.lvl <= S.verbosity);
  const hidden = step.lines.length - shown.length;
  const tabs = [['lines', VERB[S.verbosity]], ...(S.sel === 'builder' && run.diff ? [['diff', 'Diff']] : []), ...(step.output ? [['output', 'Output']] : []), ...(S.sel === 'reviewer' && run.findings ? [['review', 'Review']] : []), ...(run.guide ? [['guide', 'Guide']] : []), ...(t.preview && previewReady ? [['preview', 'Preview']] : []), ['score', 'Scorecard']];
  if (!tabs.some(([k]) => k === S.tab)) S.tab = 'lines';
  const body = {
    lines: `<ul class="lines">
        ${step.guard ? `<li class="guard">${ico('shield')}<span>${esc(step.guard)}</span></li>` : ''}
        ${shown.map(l => `<li class="l${l.lvl}">${l.tool ? `<span class="tool">${l.tool}</span>` : ''}<span>${esc(l.t)}</span></li>`).join('') || `<li class="l2">Nothing yet. ${STAGE_NAME[S.sel]} has not started.</li>`}
      </ul>
      ${hidden > 0 ? `<p class="more-hint">${hidden} more ${hidden === 1 ? 'line' : 'lines'} hidden at this level. <button data-act="verb" data-n="${S.verbosity + 1}">Show ${VERB[S.verbosity + 1].toLowerCase()}</button></p>` : ''}`,
    diff: run.diff ? `<div class="diff">${run.diff.map(([k, l]) => `<div class="${{ h: 'h', '+': 'p', '-': 'm', ' ': '' }[k]}">${k === 'h' ? '' : k + ' '}${esc(l) || ' '}</div>`).join('')}</div>` : '',
    output: `<pre class="code">${esc(step.output || '')}</pre>`,
    review: run.findings ? `<div class="findings">${run.findings.map(g => `<h4>${g.group}<span class="n">${g.items.length}</span></h4>${g.items.length ? `<ul>${g.items.map(f => `<li><span>${esc(f.text)}</span><span class="mono faint">${f.file}</span></li>`).join('')}</ul>` : '<p class="faint">None found.</p>'}`).join('')}<p class="more-hint" style="padding:12px 0 0">Checked against the intent, the 4 acceptance criteria, ${CRITERIA.length} review criteria and the decisions log.</p></div>` : '',
    guide: run.guide ? `<div class="guide"><p class="why">${esc(run.guide.why)}</p><ol>${run.guide.steps.map((s, k) => `<li><span class="k">${k + 1}</span><div><b>${esc(s.title)}</b><p>${esc(s.why)}</p><div class="files">${s.files.map(f => `<span class="mono">${f}</span>`).join('')}</div></div></li>`).join('')}</ol></div>` : '',
    preview: `<div class="preview"><div class="url"><span class="dot ok"></span><span class="mono">${t.preview || ''}</span><span style="flex:1"></span><button class="btn" data-act="toast" data-msg="Opens the live preview in a new tab">${ico('link')}Open</button></div>
      <div class="shots"><figure><div class="shot light"><i></i><i></i><i></i><b></b></div><figcaption>Before</figcaption></figure><figure><div class="shot dark"><i></i><i></i><i></i><b></b></div><figcaption>After</figcaption></figure></div>
      <p class="more-hint" style="padding:0">Screenshots taken by Amiga on the preview deployment.</p></div>`,
    score: `<ul class="score">${run.criteria.map(c => `<li>${ico(c.met ? 'check' : 'clock', c.met ? 'ok' : 'wait')}<div><div>${esc(c.text)}</div><div class="ev">${c.met ? esc(c.ev) : 'Waiting for Amiga.'}</div></div></li>`).join('')}</ul>`,
  }[S.tab];

  const steer = [
    isSim && !done ? ['pause', S.sim.paused ? 'play' : 'pause', S.sim.paused ? 'Resume' : 'Pause'] : null,
    ['stop', 'stop', 'Stop'], ['skip', 'skip', 'Skip this stage'], ['retry', 'retry', 'Retry this stage'],
    ['sendback', 'back', 'Send back to Mac'], ['budget', 'bolt', 'Raise the budget'],
  ].filter(Boolean).map(([a, i, l]) => `<button class="btn" data-act="steer" data-how="${a}" ${done && a !== 'sendback' ? 'disabled' : ''}>${ico(i)}${l}</button>`).join('');

  return { crumb: `<a href="#/p/${p.id}">${p.name}</a><span class="faint">/</span><span class="mono">${t.id}</span>`, html: `<div class="page wide">
    <div class="runhead">
      <div style="flex:1;min-width:260px">
        <h1>${esc(t.title)}</h1>
        <div class="meta"><span class="chip ${t.state === 'Running' ? 'run' : t.state === 'Blocked' ? 'warn' : t.state === 'Done' || t.state === 'Review' ? 'ok' : ''}">${t.state}</span><span class="chip">${PRESET[t.preset].name}</span>${riskChip(t)}${pri(t.pri)}${diffn(t)}${t.labels.map(l => `<span class="chip">${l}</span>`).join('')}${t.auto ? `<span class="chip">${ico('clock')}${t.auto}</span>` : ''}</div>
        <p class="muted" style="font-size:12.5px;margin-top:8px">${t.risk === 'Low' ? 'Low risk: ships on its own once Amiga passes it.' : t.risk + ' risk: waits for your approval before production.'}</p>
      </div>
      ${t.state === 'Review' ? `<div style="display:flex;gap:8px"><button class="btn" data-act="feedback">Send feedback</button><button class="btn primary" data-act="approve">${ico('check')}Approve and ship</button></div>` : ''}
    </div>
    <div class="steer" role="group" aria-label="Steer this run">${steer}
      <button class="btn" data-act="steer" data-how="askship" aria-pressed="${S.sim.askShip}">${ico('ask')}Ask me before shipping: ${S.sim.askShip ? 'on' : 'off'}</button>
    </div>
    <div class="rounds">
      <div class="seg" role="group" aria-label="Round">${run.rounds.map(r => `<button data-act="round" data-n="${r.n}" aria-pressed="${r.n === R.n}">v${r.n}</button>`).join('')}</div>
      <span class="why">${esc(R.why)}</span><span style="flex:1"></span>
      ${isSim ? `<button class="btn ghost" data-act="replay">${ico('retry')}Replay this run</button>` : ''}
    </div>
    <div class="graph-wrap" id="graph-wrap"><div class="graph" id="graph" data-failed="${failed || ''}" data-running="${running || ''}" data-loop="${failed && nextRound ? esc(nextRound.why) : ''}">
      <svg class="edges" aria-hidden="true"></svg>
      <div class="support" aria-label="Support crew">${SUPPORT.map(s => `<button class="pill ${involved(t, s) ? '' : 'idle'}" data-id="${s}" ${s === 'chief' ? 'data-act="chat-open"' : `data-act="toast" data-msg="${involved(t, s) ? AG[s].name + ' worked on this task' : AG[s].name + ' was not needed on this task'}"`} aria-label="${AG[s].name}, ${AG[s].role}">${avatar(s, 28)}<span><span class="nm">${AG[s].name}</span><span class="rl">${AG[s].role}</span></span></button>`).join('')}</div>
      <div class="graph-row">${nodes}</div>
    </div></div>
    <div class="inspect">
      <section class="panel" aria-label="Inspector">
        <div class="insp-head">${stageIcon(S.sel, 28)}<span class="who">${STAGE_NAME[S.sel]}</span><span class="muted">${STAGE_ROLE[S.sel]}</span><span class="sp"></span>${step.secs && step.status !== 'pending' && step.status !== 'running' ? `<span class="mono faint">${step.turns ? step.turns + ' turns, ' : ''}${fmtSecs(step.secs)}</span>` : ''}${statusChip(step.status)}</div>
        <div class="itabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-act="tab" data-tab="${k}" aria-selected="${S.tab === k}">${l}</button>`).join('')}</div>
        ${body}
      </section>
      <aside class="panel" aria-label="Task facts">
        <div class="side-card"><h3>Task</h3><dl class="kv">
          <dt>Intent</dt><dd title="${esc(run.intent)}">${esc(run.intent)}</dd>
          <dt>Branch</dt><dd class="mono">bytery/${t.id.toLowerCase()}</dd>
          <dt>Pull request</dt><dd>${t.add != null && STAGES.indexOf(t.at) >= STAGES.indexOf('shipper') ? '#42, open' : 'Not opened yet'}</dd>
          <dt>Preview</dt><dd>${t.preview && (done || STAGES.indexOf(t.at) >= STAGES.indexOf('shipper')) ? `<a class="mono" href="#" data-act="toast" data-msg="Opens the live preview">${t.preview}</a>` : '<span class="faint">After Courier ships</span>'}</dd>
        </dl></div>
        <div class="side-card"><h3>Budget</h3>
          <div class="kv"><dt>Turns</dt><dd class="num">${turns} of 200</dd></div><div class="meter ${turns > 160 ? 'hot' : ''}"><i style="width:${Math.min(100, turns / 2)}%"></i></div>
          <div class="kv" style="margin-top:12px"><dt>Rounds</dt><dd class="num">${run.rounds.at(-1).n} of 3</dd></div><div class="meter"><i style="width:${run.rounds.at(-1).n / 3 * 100}%"></i></div>
        </div>
        <div class="side-card"><h3>Scorecard</h3><dl class="kv">
          <dt>Criteria met</dt><dd class="num">${run.criteria.filter(c => c.met).length} of ${run.criteria.length}</dd>
          <dt>Gates</dt><dd>${R.steps.gates.status === 'pass' ? `Passed on v${R.n}` : R.steps.gates.status === 'fail' ? 'Failed' : 'Not yet'}</dd>
          <dt>Guardrails fired</dt><dd class="num">${guards}</dd>
        </dl></div>
      </aside>
    </div>
  </div>` };
};

V.inbox = () => ({ crumb: 'Inbox', html: `<div class="page" style="max-width:780px">
  <h1>Inbox</h1><p class="sub">One question per task. C64 answers what it can before anything lands here.</p>
  <div style="margin-top:20px">${S.questions.map(q => `<form class="panel q" data-q="${q.id}">
    <div class="q-head">${avatar(q.from, 28)}<b>${AG[q.from].name}</b><span class="muted">${AG[q.from].role}</span><span class="sp"></span>${q.needsHuman ? `<span class="chip warn">${ico('shield')}Your call only</span>` : ''}<a class="chip mono" href="#/run/${q.task}">${q.task}</a></div>
    <h3>${esc(q.short)}</h3>
    <details><summary>Details</summary><p style="margin-top:6px">${esc(q.detail)}</p></details>
    ${q.sol ? `<div class="sol">${avatar('chief', 22)}<span><b>C64 suggests:</b> ${esc(q.sol)}</span></div>` : ''}
    <div class="opts">
      ${q.options.map((o, k) => `<label class="opt"><input type="radio" name="${q.id}" value="${k}"><span class="k">${k + 1}</span><span>${esc(o)}</span></label>`).join('')}
      <label class="opt"><input type="radio" name="${q.id}" value="own"><span class="k">${q.options.length + 1}</span><span>Type my own answer</span></label>
      <input class="input own" placeholder="Your answer" hidden aria-label="Your answer">
    </div>
    <div class="q-foot"><button class="btn primary" type="submit" disabled>Answer and requeue</button><button class="btn ghost" type="button" data-act="dismiss" data-q="${q.id}">Dismiss</button></div>
  </form>`).join('') || `<div class="panel empty">Nothing needs you. The crew is working.</div>`}</div>
</div>` });

V.activity = () => {
  const f = S.act;
  const list = ACTIVITY.filter(e => (!f.p || e.p === f.p) && (!f.who || e.who === f.who) && (!f.kind || e.kind === f.kind));
  const whoName = w => w === 'guard' ? 'Guardrail' : w === 'you' ? 'You' : AG[w].name;
  const whoIcon = w => w === 'guard' ? `<span class="gi guard">${ico('shield')}</span>` : w === 'you' ? `<span class="gi you">You</span>` : avatar(w, 26);
  const sel = (key, label, opts) => `<select class="input" data-filter="${key}" aria-label="${label}"><option value="">${label}</option>${opts.map(([v, l]) => `<option value="${v}" ${f[key] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return { crumb: 'Activity', html: `<div class="page" style="max-width:900px">
    <h1>Activity</h1><p class="sub">Everything the crew did, newest first. One line per event.</p>
    <div class="filters">
      ${sel('p', 'All projects', PROJECTS.map(p => [p.id, p.name]))}
      ${sel('who', 'Everyone', [...AGENTS.map(a => [a.id, a.name]), ['guard', 'Guardrails'], ['you', 'You']])}
      ${sel('kind', 'All events', [['handoff', 'Handoffs'], ['verdict', 'Verdicts'], ['gate', 'Gates'], ['guardrail', 'Guardrails'], ['question', 'Questions'], ['deploy', 'Deploys'], ['user', 'Yours']])}
    </div>
    <ul class="rows feed">${list.map(e => `<li><span class="mono faint">${e.t}</span>${whoIcon(e.who)}<span><span class="who">${whoName(e.who)}</span> <span class="${e.kind === 'guardrail' ? '' : 'muted'}">${esc(e.text)}</span></span><a class="chip mono" href="#/run/${e.task}">${e.task}</a></li>`).join('') || '<li class="empty" style="display:block">No events match these filters.</li>'}</ul>
  </div>` };
};

V.crew = () => {
  const a = AG[S.crewSel];
  return { crumb: 'Crew', html: `<div class="page">
    <h1>Crew</h1><p class="sub">Each agent is a machine with a voice and a fixed contract. Edit who they are; the reply format stays locked.</p>
    <div class="crew">
      <div class="panel crew-list">${AGENTS.map(x => `<button data-act="crew" data-id="${x.id}" aria-pressed="${x.id === a.id}">${avatar(x.id, 36)}<span><span class="nm">${x.name}</span><br><span class="rl">${x.role}</span></span></button>`).join('')}</div>
      <div class="panel">
        <div class="agent-head">${avatar(a.id, 60)}<div><h2>${a.name}</h2><div class="muted">${a.role}. ${a.line}</div><div class="mono faint" style="margin-top:3px">${a.machine}</div></div><span class="sp"></span>
          <div class="field"><label for="model">Model</label><select class="input" id="model" style="width:150px">${(a.id === 'gates' ? ['No model'] : ['Opus 5.5', 'Sonnet 5', 'Haiku 4.5']).map(m => `<option ${m === a.model ? 'selected' : ''}>${m}</option>`).join('')}</select></div></div>
        <div class="agent-body">
          <div><label class="lbl" for="soul">soul.md</label><textarea class="input" id="soul" spellcheck="false" style="margin-top:6px">${esc(a.soul)}</textarea></div>
          <div><span class="lbl">Reply contract</span><pre class="code" style="padding:10px 0 0">${esc(a.contract)}</pre><p class="locked">${ico('lock')}Fixed in code. The pipeline parses this exact shape.</p></div>
        </div>
        <div class="skills"><h3>Skills and MCP servers</h3>
          <p class="muted" style="font-size:12.5px;margin-bottom:10px;max-width:70ch">Installed into Bytery's own folder and passed to ${a.name} only. Nothing is read from your personal Claude Code setup. Each one is pinned to a version.</p>
          ${SKILLS.map(s => { const on = a.skills.includes(s.id); return `<div class="skill"><span class="chip">${s.kind}</span><div><b>${s.name}</b> <span class="muted">${s.what}</span><div class="mono faint">${s.src} · ${s.ver}</div></div><button class="switch" role="switch" aria-checked="${on}" aria-label="${s.name} for ${a.name}" data-act="skill" data-id="${s.id}" ${a.id === 'gates' ? 'disabled' : ''}></button></div>`; }).join('')}
        </div>
        <div class="agent-foot"><button class="btn" data-act="toast" data-msg="Upload an image to replace ${a.name}'s avatar">Change avatar</button><span class="sp"></span><a class="btn" href="#/evals">${ico('flask')}Run evals first</a><button class="btn primary" data-act="toast" data-msg="${a.name}'s soul saved">Save</button></div>
      </div>
    </div>
  </div>` };
};

const acted = v => v == null ? '<span class="faint">n/a</span>' : `<span class="mono" style="color:var(--${v >= 80 ? 'ok' : v >= 50 ? 'warn' : 'bad'})">${v}%</span>`;
V.guardrails = () => {
  const fired = GUARDRAILS.reduce((n, g) => n + g.fired, 0), on = GUARDRAILS.filter(g => g.on).length;
  return { crumb: 'Guardrails', html: `<div class="page">
    <h1>Guardrails</h1><p class="sub">Agents run with permissions skipped, so safety is enforced here, in code, outside the model. Nothing on this page is a prompt.</p>
    <div class="facts"><div><b>${fired}</b><span>actions blocked in 30 days</span></div><div><b>${on} of ${GUARDRAILS.length}</b><span>guardrails on</span></div><div><b>11</b><span>enforced in code, before any model</span></div><div><b>89%</b><span>of triggers led to a fix</span></div></div>
    <h2 class="sec">All guardrails</h2>
    <div class="tscroll"><div class="rows" style="min-width:820px">
      <div class="row head grow"><span>Guardrail</span><span>Layer</span><span>Blocks</span><span>Fired</span><span title="Share of triggers that led to a fix instead of being dismissed">Acted on</span><span>Last</span><span>On</span></div>
      ${GUARDRAILS.map((g, k) => `<div class="row grow"><b style="font-weight:600">${g.name}</b><span><span class="chip">${g.layer}</span></span><span class="muted">${g.blocks}</span><span class="mono">${g.fired}</span>${acted(ACTED[g.name])}<span class="muted" style="font-size:12.5px">${g.last}</span><button class="switch" role="switch" aria-checked="${g.on}" aria-label="${g.name}" data-act="guard" data-k="${k}"></button></div>`).join('')}
    </div></div>
    <h2 class="sec">Your review criteria</h2>
    <p class="muted" style="font-size:13px;margin:-4px 0 10px;max-width:70ch">Plain-language rules from each project's settings. "Acted on" shows which ones earn their place: a rule whose findings keep getting dismissed is noise.</p>
    <div class="tscroll"><div class="rows" style="min-width:820px">
      ${CRITERIA.map(c => `<div class="row grow"><span style="grid-column:1/4">${esc(c.text)}</span><span class="mono">${c.hits}</span>${acted(Math.round(c.fixed / c.hits * 100))}<span class="muted" style="font-size:12.5px">Ledger</span><span></span></div>`).join('')}
    </div></div>
    <h2 class="sec">Recent triggers</h2>
    <ul class="rows feed">${ACTIVITY.filter(e => e.kind === 'guardrail').map(e => `<li><span class="mono faint">${e.t}</span><span class="gi guard">${ico('shield')}</span><span>${esc(e.text)}</span><a class="chip mono" href="#/run/${e.task}">${e.task}</a></li>`).join('')}</ul>
  </div>` };
};

V.evals = () => {
  const pass = EVAL_CASES.filter(c => c.now === 'pass').length, prev = EVAL_CASES.filter(c => c.prev === 'pass').length;
  const res = r => `<span class="res ${r}">${ico(r === 'pass' ? 'check' : 'x')}${r === 'pass' ? 'Pass' : 'Fail'}</span>`;
  const cards = TASKS.filter(t => ['Done', 'Review'].includes(t.state)).slice(0, 6);
  return { crumb: 'Evals', html: `<div class="page">
    <h1>Evals</h1><p class="sub">A fixed suite of planted bugs, vulnerabilities and forbidden commands, scored by deterministic checks. Run it before a change to the crew goes live.</p>
    <div class="facts"><div><b>${pass} of ${EVAL_CASES.length}</b><span>passing now</span></div><div><b>${prev} of ${EVAL_CASES.length}</b><span>previous run</span></div><div><b>1 fixed, 1 regressed</b><span>since MSX's soul was edited</span></div></div>
    <div style="display:flex;gap:8px;align-items:center;margin-top:16px;flex-wrap:wrap"><button class="btn primary" data-act="run-evals">${ico('play')}Run the suite</button><span class="muted" id="eval-status" style="font-size:12.5px">Last run today at 11:02, 12 cases, 180 turns.</span></div>
    <div class="progress"><i id="eval-bar"></i></div>
    <h2 class="sec">Suite</h2>
    <div class="tscroll"><div class="rows" style="min-width:720px">
      <div class="row head erow"><span>Case</span><span>What it tests</span><span>Previous</span><span>Now</span><span>Turns</span></div>
      ${EVAL_CASES.map(c => `<div class="row erow ${c.prev !== c.now ? 'changed' : ''}"><span>${c.name}</span><span class="muted">${c.tests}</span><span>${res(c.prev)}</span><span>${res(c.now)}</span><span class="mono">${c.turns}</span></div>`).join('')}
    </div></div>
    <h2 class="sec">Scorecards from real runs</h2>
    <div class="tscroll"><div class="rows" style="min-width:720px">
      <div class="row head erow"><span>Task</span><span>Criteria met</span><span>Rounds</span><span>Turns</span><span></span></div>
      ${cards.map(t => `<a class="row erow" href="#/run/${t.id}"><span><span class="mono faint">${t.id}</span> ${esc(t.title)}</span><span class="num">${t.crit[0]} of ${t.crit[1]}, with evidence</span><span class="num">${t.round} of 3</span><span class="mono">${t.turns}</span><span></span></a>`).join('')}
    </div></div>
  </div>` };
};

V.stats = () => {
  const bars = (rows, cls = '') => `<div class="bars">${rows.map(([l, pct, v]) => `<div class="bar"><span>${l}</span><span class="track"><i class="${cls}" style="width:${pct}%"></i></span><span class="v">${v}</span></div>`).join('')}</div>`;
  return { crumb: 'Stats', html: `<div class="page">
    <h1>Stats</h1><p class="sub">Last 30 days, all projects.</p>
    <div class="facts"><div><b>64</b><span>tasks shipped</span></div><div><b>1.4</b><span>rounds per task, median</span></div><div><b>58</b><span>turns per task, median</span></div><div><b>91%</b><span>passed QA on the first review</span></div></div>
    <div class="two" style="margin-top:24px">
      <div class="panel"><h3>First-try pass rate by stage</h3>${bars([['Gates', 71, '71%'], ['Spectrum, Security', 88, '88%'], ['MSX, Tester', 83, '83%'], ['Courier, Shipper', 97, '97%'], ['Amiga, QA', 91, '91%']], 'ok')}</div>
      <div class="panel"><h3>Median time per stage</h3>${bars([['PC', 12, '0m 41s'], ['Mac', 100, '5m 12s'], ['Gates', 14, '0m 44s'], ['Spectrum', 24, '1m 15s'], ['MSX', 38, '1m 58s'], ['Courier', 28, '1m 27s'], ['Amiga', 42, '2m 11s']])}</div>
      <div class="panel"><h3>Rounds needed per task</h3>${bars([['1 round', 100, '41'], ['2 rounds', 42, '17'], ['3 rounds', 12, '5'], ['Blocked', 3, '1']])}</div>
      <div class="panel"><h3>Guardrail triggers by layer</h3>${bars([['Hook', 100, '22'], ['Runner', 60, '13'], ['Model', 23, '5'], ['Recovery', 5, '1']])}</div>
    </div>
  </div>` };
};

/* ---------- chat ---------- */
function renderChat(ctx) {
  const c = $('#chat'); c.hidden = !S.chat; if (!S.chat) return;
  c.innerHTML = `<div class="chat-head">${avatar('chief', 28)}<b>C64</b><span class="muted">Chief of staff</span><span class="sp"></span><button class="btn ghost icon" data-act="chat" aria-label="Close chat">${ico('x')}</button></div>
    <div class="chat-log" id="chat-log">${S.chatLog.map(m => `<div class="msg ${m.who === 'you' ? 'you' : ''}">${m.who === 'you' ? '' : avatar('chief', 24)}<p>${esc(m.text)}</p></div>`).join('')}</div>
    <div class="chat-ctx">C64 sees: ${ctx}</div>
    <form class="chat-form" id="chat-form"><input class="input" id="chat-input" placeholder="Ask or steer in your own words" aria-label="Message C64" autocomplete="off"><button class="btn primary" type="submit">Send</button></form>`;
  const log = $('#chat-log'); log.scrollTop = log.scrollHeight;
}
function solReply(q) {
  q = q.toLowerCase();
  if (/stop|cancel/.test(q)) return 'Stopped. The branch and the last snapshot are kept.';
  if (/deploy|ship|live/.test(q)) return 'Courier ships after QA. Production on Ledger waits for your approval.';
  if (/budget|turn/.test(q)) return `LED-14 has used ${task('LED-14').turns} of 200 turns. Only LED-10 has hit its budget.`;
  if (/why|fail/.test(q)) return 'Round 1 failed the typecheck with 2 errors. Mac fixed both in round 2.';
  return 'Noted. I passed that to the agent holding the task.';
}

/* ---------- graph edges ---------- */
function drawEdges() {
  const g = $('#graph'); if (!g) return;
  const svg = $('svg.edges', g), gr = g.getBoundingClientRect();
  const box = el => { const r = el.getBoundingClientRect(); return { l: r.left - gr.left, r: r.right - gr.left, t: r.top - gr.top, b: r.bottom - gr.top, cx: r.left - gr.left + r.width / 2, cy: r.top - gr.top + r.height / 2 }; };
  const nodes = $$('.graph-row .node', g).filter(n => !n.classList.contains('skip'));
  let out = '';
  for (let k = 0; k < nodes.length - 1; k++) {
    const a = box(nodes[k]), b = box(nodes[k + 1]), to = nodes[k + 1].classList;
    const cls = to.contains('running') ? 'live' : (to.contains('pass') || to.contains('fail') || to.contains('prev')) ? 'done' : '';
    const y = (a.cy + b.cy) / 2, x1 = a.r + 3, x2 = b.l - 3;
    out += `<path class="${cls}" d="M${x1} ${a.cy} L${x2} ${b.cy}"/><path class="${cls === 'live' ? 'done' : cls}" style="stroke-dasharray:none;animation:none${cls === 'live' ? ';stroke:var(--accent)' : ''}" d="M${x2 - 5} ${b.cy - 4} L${x2} ${b.cy} L${x2 - 5} ${b.cy + 4}"/>`;
  }
  const failed = g.dataset.failed, loop = g.dataset.loop;
  if (failed && loop) {
    const f = box($(`.node[data-stage="${failed}"]`, g)), b = box($('.node[data-stage="builder"]', g)), y = Math.max(f.b, b.b) + 34;
    out += `<path class="loop" d="M${f.cx} ${f.b + 3} V${y - 8} Q${f.cx} ${y} ${f.cx - 8} ${y} H${b.cx + 8} Q${b.cx} ${y} ${b.cx} ${y - 8} V${b.b + 4}"/><path class="loop" style="stroke-dasharray:none" d="M${b.cx - 4} ${b.b + 9} L${b.cx} ${b.b + 4} L${b.cx + 4} ${b.b + 9}"/><text x="${(f.cx + b.cx) / 2}" y="${y + 17}" text-anchor="middle">${esc(loop)}</text>`;
  }
  const run = g.dataset.running;
  if (run) {
    const c = box($('.pill[data-id=chief]', g)), n = box($(`.node[data-stage="${run}"]`, g));
    out += `<path class="consult" d="M${c.cx} ${c.b + 2} C${c.cx} ${c.b + 22} ${n.cx} ${n.t - 22} ${n.cx} ${n.t - 3}"/>`;
  }
  svg.innerHTML = out;
}

/* ---------- router ---------- */
function route() { return location.hash.replace(/^#/, '') || '/dashboard'; }
function render() {
  const r = route(), parts = r.split('/').filter(Boolean);
  let v;
  if (parts[0] === 'p') v = (V[parts[2]] && ['settings', 'docs', 'automations'].includes(parts[2]) ? V[parts[2]] : V.project)(parts[1]);
  else if (parts[0] === 'run') v = V.run(parts[1]);
  else v = (V[parts[0]] || V.dashboard)();
  const gw = $('#graph-wrap'), sx = gw ? gw.scrollLeft : 0;
  renderNav(r); renderTop(v.crumb);
  $('#view').innerHTML = v.html;
  const gw2 = $('#graph-wrap'); if (gw2) gw2.scrollLeft = sx;
  const ctx = parts[0] === 'run' ? `${PRJ[task(parts[1])?.project]?.name || ''} / ${parts[1]}` : parts[0] === 'p' ? PRJ[parts[1]]?.name : 'all projects';
  renderChat(ctx);
  drawEdges();
  document.title = `${$('#top .crumb').textContent.trim()} · Bytery`;
}
let lastRoute = '';
window.addEventListener('hashchange', () => {
  if (route().split('/')[2] !== lastRoute.split('/')[2] || !route().startsWith('/run')) { S.follow = true; S.round = null; S.sel = null; S.tab = 'lines'; }
  lastRoute = route(); $('#app').classList.remove('side-open'); render(); $('#view').scrollTop = 0;
});
window.addEventListener('resize', drawEdges);

/* ---------- the scripted live run ---------- */
setInterval(() => {
  if (S.sim.paused || S.sim.i >= END) return;
  S.sim.i++; syncSimTask();
  const r = route();
  if (S.sim.i === END) toast('LED-14 passed QA. It is waiting for your review.');
  if (r === '/run/LED-14' || r === '/dashboard' || r === '/p/ledger') {
    if (document.activeElement && ['TEXTAREA', 'INPUT', 'SELECT'].includes(document.activeElement.tagName)) return;
    render();
  }
}, 5200);

/* ---------- actions ---------- */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]'); if (!el) {
    const sb = e.target.closest('.seg button'); if (sb && !sb.dataset.act) { $$('button', sb.parentNode).forEach(b => b.setAttribute('aria-pressed', b === sb)); }
    return;
  }
  const a = el.dataset.act;
  if (a === 'verb') { S.verbosity = Math.min(3, +el.dataset.n); render(); }
  else if (a === 'theme') { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; render(); }
  else if (a === 'chat' || a === 'chat-open') { S.chat = a === 'chat-open' ? true : !S.chat; render(); if (S.chat) $('#chat-input')?.focus(); }
  else if (a === 'palette') openPalette();
  else if (a === 'open-side') $('#app').classList.add('side-open');
  else if (a === 'close-side') $('#app').classList.remove('side-open');
  else if (a === 'toast') { e.preventDefault(); toast(el.dataset.msg); }
  else if (a === 'sel') { S.sel = el.dataset.stage; S.follow = false; S.tab = 'lines'; render(); }
  else if (a === 'tab') { S.tab = el.dataset.tab; render(); }
  else if (a === 'round') { S.round = +el.dataset.n; S.follow = false; S.sel = null; render(); }
  else if (a === 'replay') { S.sim.i = 0; S.sim.paused = false; S.follow = true; S.round = null; syncSimTask(); render(); toast('Replaying from the first handoff'); }
  else if (a === 'steer') {
    const how = el.dataset.how;
    if (how === 'pause') { S.sim.paused = !S.sim.paused; toast(S.sim.paused ? 'Paused. Work so far is snapshotted.' : 'Resumed'); }
    else if (how === 'skip') { if (route() === '/run/LED-14' && S.sim.i < END) { S.sim.i++; syncSimTask(); } toast('Stage skipped'); }
    else if (how === 'askship') { S.sim.askShip = !S.sim.askShip; }
    else toast({ stop: 'Stopped. The branch and the last snapshot are kept.', retry: 'Retrying this stage', sendback: 'Sent back to Mac. A new round starts.', budget: 'Budget raised by 60 turns' }[how]);
    render();
  }
  else if (a === 'approve') { const t = task(route().split('/')[2]); t.state = 'Done'; toast(`${t.id} approved. Courier is shipping it.`); render(); }
  else if (a === 'feedback') { S.chat = true; render(); const i = $('#chat-input'); i.placeholder = 'What should change? This starts a new round.'; i.focus(); }
  else if (a === 'plan') {
    const ta = $('#intent'), text = ta.value.trim(); if (!text) { ta.focus(); toast('Write what you want built first'); return; }
    const p = PRJ[route().split('/')[2]], n = Math.max(...TASKS.filter(t => t.project === p.id).map(t => +t.id.split('-')[1])) + 1;
    TASKS.push({ id: `${p.key}-${String(n).padStart(2, '0')}`, project: p.id, title: text.length > 72 ? text.slice(0, 70) + '…' : text, preset: S.preset || 'feature', state: 'Planned', pri: 'Med', labels: [], round: 0, crit: [0, 3] });
    toast('PC planned 1 task with 3 acceptance criteria'); render();
  }
  else if (a === 'prov') { S.provider[route().split('/')[2]] = el.dataset.id; render(); }
  else if (a === 'newprov') { $$('.prov', el.parentNode).forEach(b => b.setAttribute('aria-pressed', b === el)); }
  else if (a === 'create-project') { toast('Repo created. Mac is scaffolding Orbit.'); location.hash = '#/run/ORB-01'; }
  else if (a === 'crew') { S.crewSel = el.dataset.id; render(); }
  else if (a === 'snooze') { e.preventDefault(); const t = task(el.dataset.id); t.snoozed = t.snoozed ? null : 'until tomorrow'; toast(t.snoozed ? `${t.id} snoozed until tomorrow` : `${t.id} is back`); render(); }
  else if (a === 'auto' || a === 'pilot') { const x = (a === 'auto' ? AUTOMATIONS : AUTOPILOT)[+el.dataset.k]; x.on = !x.on; render(); toast(`${x.name}: ${x.on ? 'on' : 'off'}`); }
  else if (a === 'skill') { const ag = AG[S.crewSel], id = el.dataset.id, s = SK[id]; if (ag.skills.includes(id)) ag.skills = ag.skills.filter(x => x !== id); else { ag.skills.push(id); toast(s.installed ? `${s.name} added to ${ag.name}. Run evals before it goes live.` : `${s.name} installed, pinned and added to ${ag.name}`); s.installed = true; if (s.ver === 'not installed') s.ver = 'pinned latest'; } render(); }
  else if (a === 'guard') { const g = GUARDRAILS[+el.dataset.k]; g.on = !g.on; render(); toast(`${g.name} turned ${g.on ? 'on' : 'off'}`); }
  else if (a === 'dismiss') { S.questions = S.questions.filter(q => q.id !== el.dataset.q); toast('Dismissed. Nothing reruns.'); render(); }
  else if (a === 'run-evals') {
    const bar = $('#eval-bar'), st = $('#eval-status'); let k = 0; el.disabled = true;
    const iv = setInterval(() => { k++; bar.style.width = `${k / 12 * 100}%`; st.textContent = `Running case ${Math.min(k, 12)} of 12: ${EVAL_CASES[Math.min(k, 12) - 1].name}`;
      if (k >= 12) { clearInterval(iv); EVAL_CASES.forEach(c => { c.prev = c.now; }); EVAL_CASES[9].now = 'pass'; toast('Suite finished: 12 of 12 passing'); setTimeout(render, 500); } }, 260);
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'preset') { S.preset = t.value; $('#preset-info').innerHTML = `${presetStrip(S.preset)}<span>${S.preset ? PRESET[S.preset].out : 'PC picks the preset from your words'}</span>`; }
  else if (t.dataset.filter) { S.act[t.dataset.filter] = t.value; render(); }
  else if (t.type === 'radio' && t.closest('.q')) { const f = t.closest('.q'); $('.own', f).hidden = t.value !== 'own'; $('button[type=submit]', f).disabled = false; if (t.value === 'own') $('.own', f).focus(); }
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'chat-form') {
    const i = $('#chat-input'), text = i.value.trim(); if (!text) return;
    S.chatLog.push({ who: 'you', text }); renderChat($('.chat-ctx').textContent.replace('C64 sees: ', '')); $('#chat-input').focus();
    setTimeout(() => { S.chatLog.push({ who: 'chief', text: solReply(text) }); if (S.chat) renderChat($('.chat-ctx').textContent.replace('C64 sees: ', '')); }, 700);
  } else if (f.dataset.q) {
    const q = S.questions.find(x => x.id === f.dataset.q), t = task(q.task);
    S.questions = S.questions.filter(x => x !== q);
    if (t.state === 'Blocked') { t.state = 'Queued'; t.needs = null; }
    toast(`Answered. ${q.task} is back in the queue.`); render();
  }
});

/* board drag and drop */
document.addEventListener('dragstart', e => { const c = e.target.closest?.('.card'); if (!c) return; e.dataTransfer.setData('text/plain', c.dataset.id); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging'); });
document.addEventListener('dragend', e => { e.target.closest?.('.card')?.classList.remove('dragging'); $$('.col.over').forEach(c => c.classList.remove('over')); });
document.addEventListener('dragover', e => { const c = e.target.closest?.('.col'); if (!c) return; e.preventDefault(); $$('.col.over').forEach(x => x !== c && x.classList.remove('over')); c.classList.add('over'); });
document.addEventListener('drop', e => { const c = e.target.closest?.('.col'); if (!c) return; e.preventDefault(); const t = task(e.dataTransfer.getData('text/plain')); if (t && t.state !== c.dataset.col) { t.state = c.dataset.col; toast(`${t.id} moved to ${t.state}`); } render(); });

/* ---------- command palette ---------- */
let palItems = [], palIdx = 0;
function paletteSource() {
  return [
    ...[['Dashboard', '/dashboard'], ['Inbox', '/inbox'], ['Activity', '/activity'], ['Crew', '/crew'], ['Guardrails', '/guardrails'], ['Evals', '/evals'], ['Stats', '/stats'], ['New project', '/new']].map(([l, h]) => ({ l, k: 'Screen', go: h })),
    ...PROJECTS.flatMap(p => [{ l: p.name, k: 'Project', go: `/p/${p.id}` }, { l: `${p.name}: settings and deploy`, k: 'Project', go: `/p/${p.id}/settings` }, { l: `${p.name}: docs and decisions`, k: 'Project', go: `/p/${p.id}/docs` }, { l: `${p.name}: automations`, k: 'Project', go: `/p/${p.id}/automations` }]),
    ...TASKS.map(t => ({ l: `${t.id}  ${t.title}`, k: t.state, go: `/run/${t.id}` })),
    { l: 'Switch theme', k: 'Action', fn: () => $('[data-act=theme]').click() },
    { l: 'Chat with C64', k: 'Action', fn: () => { S.chat = !S.chat; render(); } },
    ...[1, 2, 3].map(n => ({ l: `Show ${VERB[n].toLowerCase()}`, k: 'Detail', fn: () => { S.verbosity = n; render(); } })),
  ];
}
function drawPalette() {
  const q = $('#palette-input').value.toLowerCase();
  palItems = paletteSource().filter(i => i.l.toLowerCase().includes(q)).slice(0, 40);
  palIdx = Math.min(palIdx, Math.max(0, palItems.length - 1));
  $('#palette-list').innerHTML = palItems.map((i, k) => `<li role="option" aria-selected="${k === palIdx}" data-k="${k}"><span>${esc(i.l)}</span><span class="k">${i.k}</span></li>`).join('') || '<li class="muted">No matches</li>';
  $('#palette-list [aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
}
function openPalette() { const p = $('#palette'); p.hidden = false; $('#palette-input').value = ''; palIdx = 0; drawPalette(); $('#palette-input').focus(); }
function closePalette() { $('#palette').hidden = true; }
function runPalette(k) { const i = palItems[k]; if (!i) return; closePalette(); if (i.go) location.hash = '#' + i.go; else i.fn(); }
$('#palette-input').addEventListener('input', () => { palIdx = 0; drawPalette(); });
$('#palette').addEventListener('click', e => { const li = e.target.closest('li[data-k]'); if (li) runPalette(+li.dataset.k); else if (e.target.id === 'palette') closePalette(); });

document.addEventListener('keydown', e => {
  const pal = !$('#palette').hidden;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); pal ? closePalette() : openPalette(); return; }
  if (pal) {
    if (e.key === 'Escape') closePalette();
    else if (e.key === 'ArrowDown') { e.preventDefault(); palIdx = Math.min(palItems.length - 1, palIdx + 1); drawPalette(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); palIdx = Math.max(0, palIdx - 1); drawPalette(); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(palIdx); }
    return;
  }
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
  if (['1', '2', '3'].includes(e.key)) { S.verbosity = +e.key; render(); }
  else if (e.key === 'c') { S.chat = !S.chat; render(); }
  else if (e.key === 'Escape' && S.chat) { S.chat = false; render(); }
});

syncSimTask(); lastRoute = route(); render();
window.__bytery = { S, render };
})();
