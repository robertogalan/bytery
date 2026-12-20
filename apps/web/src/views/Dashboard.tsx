import { useRef } from 'react';
import type { Task } from '../core.ts';
import { api } from '../api.ts';
import { stepsByTask, toast, useList } from '../store.ts';
import { cx, isToday } from '../lib.ts';
import { providerName } from '../providers.ts';
import { asset } from '../lib.ts';
import { useFlip, useFresh } from '../components/hooks.ts';
import { Avatar, Btn, DiffN, Icon, Strip, Tick, useAgents } from '../components/ui.tsx';

const HEALTH = { ok: ['ok', 'Healthy'], pending: ['warn', 'Deploying'], failed: ['bad', 'Failing'], unknown: ['', 'No deploy yet'] } as const;

function FirstRun() {
  return (
    <div className="page">
      <h1 tabIndex={-1}>Dashboard</h1>
      <p className="sub">Nothing here yet. Bytery needs one project to work on.</p>
      <div className="firstrun panel">
        <img src={asset('logo.webp')} width="56" height="56" alt="" />
        <div>
          <h2>Start with one project</h2>
          <p>Describe an app in plain words, or point Bytery at a repository you already have. The crew plans it, builds it in its own worktree, runs your checks and opens a pull request.</p>
          <ol>
            <li>Write what you want built.</li>
            <li>Watch each machine take its turn on the pipeline.</li>
            <li>Review the result and ship it.</li>
          </ol>
          <a className="btn primary" href="#/new"><Icon n="plus" />Create your first project</a>
        </div>
      </div>
    </div>
  );
}

export function Dashboard() {
  const projects = useList('projects'), tasks = useList('tasks'), allQuestions = useList('questions');
  const byTask = stepsByTask(useList('steps')), ag = useAgents();
  const ref = useRef<HTMLDivElement>(null);
  useFlip(ref);

  const questions = allQuestions.filter(q => q.status === 'open');
  const awake = tasks.filter(t => !t.snoozed);
  const running = tasks.filter(t => t.state === 'Running');
  const row = (t: Task, chip: [string, string]) => ({ k: t.id, t, chip });
  const buckets: [string, ({ k: string; t: Task; chip: [string, string] } | { k: string; q: (typeof questions)[number] })[]][] = [
    ['Needs you', [...questions.map(q => ({ k: q.id, q })), ...awake.filter(t => t.state === 'Review').map(t => row(t, ['ok', 'Review'])), ...awake.filter(t => t.state === 'Blocked' && !questions.some(q => q.taskId === t.id)).map(t => row(t, ['warn', 'Blocked']))]],
    ['Working', awake.filter(t => t.state === 'Running').map(t => row(t, ['run', (t.at && ag[t.at]?.name) || 'Running']))],
    ['Snoozed', tasks.filter(t => t.snoozed).map(t => row(t, ['', t.snoozed!]))],
    ['Done today', awake.filter(t => t.state === 'Done' && isToday(t.updatedAt)).map(t => row(t, ['ok', 'Shipped']))],
  ];
  const fresh = useFresh(buckets.flatMap(([n, items]) => items.map(i => `${n}:${i.k}`)));

  if (!projects.length) return <FirstRun />;
  const needs = buckets[0]![1].length;
  return (
    <div className="page" ref={ref}>
      <h1 tabIndex={-1}>Dashboard</h1>
      <p className="sub"><Tick v={running.length} /> {running.length === 1 ? 'task' : 'tasks'} running across {projects.length} {projects.length === 1 ? 'project' : 'projects'}. {needs ? <><Tick v={needs} /> {needs === 1 ? 'needs' : 'need'} you.</> : 'Nothing needs you.'}</p>
      {buckets.filter(b => b[1].length).map(([name, items]) => (
        <section key={name} data-flip={`h:${name}`}>
          <h2 className="sec">{name} <span className="faint num"><Tick v={items.length} /></span></h2>
          <div className="rows">
            {items.map(i => 'q' in i ? (
              <a className={cx('row srow', fresh(`${name}:${i.k}`) && 'enter')} href="#/inbox" key={i.k} data-flip={i.k}>
                <Avatar id={i.q.from} size={24} /><span className="t">{i.q.short}</span><span className="chip mono">{i.q.taskId}</span><span className="chip warn hide-phone">Question</span><span />
              </a>
            ) : (
              <div className={cx('row srow', fresh(`${name}:${i.k}`) && 'enter')} key={i.k} data-flip={i.k}>
                {i.t.at && i.t.state === 'Running' ? <Avatar id={i.t.at} size={24} /> : <span />}
                <a href={`#/run/${i.t.id}`} className="t"><span className="mono faint">{i.t.id}</span> {i.t.title}</a>
                <span className={cx('chip', i.chip[0])}>{i.chip[1]}</span>
                <span className="hide-phone">{i.t.state === 'Running' ? <Strip task={i.t} steps={byTask.get(i.t.id) ?? []} /> : <DiffN t={i.t} />}</span>
                <Btn variant="ghost" iconOnly icon={i.t.snoozed ? 'play' : 'clock'} aria-label={`${i.t.snoozed ? 'Wake' : 'Snooze'} ${i.t.id}`} title={i.t.snoozed ? 'Wake' : 'Snooze until tomorrow'}
                  onClick={() => { const on = !i.t.snoozed; void api.snooze(i.t.id, on ? 'until tomorrow' : null).then(ok => ok && toast(on ? `${i.t.id} snoozed until tomorrow` : `${i.t.id} is back`)); }} />
              </div>
            ))}
          </div>
        </section>
      ))}
      <section data-flip="h:projects">
        <h2 className="sec">Projects</h2>
        <div className="rows">
          <div className="row head prow hide-phone"><span>Project</span><span>Running now</span><span>Queue</span><span>Health</span><span>Deploy</span></div>
          {projects.map(p => {
            const ts = tasks.filter(t => t.projectId === p.id), run = ts.find(t => t.state === 'Running');
            const n = (s: Task['state']) => ts.filter(t => t.state === s).length;
            const [tone, label] = HEALTH[p.health] ?? HEALTH.unknown;
            return (
              <a className="row prow" href={`#/p/${p.id}`} key={p.id}>
                <div><div className="pname">{p.name}</div><div className="pdesc">{p.desc}</div></div>
                <div className="c-run">{run ? <><div className="runline">{run.at && <Avatar id={run.at} size={24} />}<span className="t">{run.title}</span></div><div className="strip-row"><Strip task={run} steps={byTask.get(run.id) ?? []} /></div></> : <span className="faint">Idle</span>}</div>
                <div className="hide-phone muted num">{n('Queued')} queued, {n('Review')} in review{n('Blocked') ? <>, <span className="warn-text">{n('Blocked')} blocked</span></> : null}</div>
                <div><span className={cx('chip', tone)}>{tone && <span className={`dot ${tone}`} />}{label}</span></div>
                <div className="hide-phone"><div>{providerName(p.deploy.provider)}</div><div className="mono faint clip">{p.url}</div></div>
              </a>
            );
          })}
        </div>
        <div className="below"><a className="btn primary" href="#/new"><Icon n="plus" />New project</a></div>
      </section>
    </div>
  );
}
