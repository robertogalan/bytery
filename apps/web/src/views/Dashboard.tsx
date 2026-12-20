import { memo, useRef } from 'react';
import type { Project, Question, Task } from '../core.ts';
import { api } from '../api.ts';
import { toast, useList, useOpenQuestions, useTasksOf } from '../store.ts';
import { asset, count, cx, isToday, rendered, snoozeText, tomorrowNine } from '../lib.ts';
import { providerName, useProviders } from '../providers.tsx';
import { useFlip, useFresh } from '../components/hooks.ts';
import { Avatar, Btn, DiffN, Icon, PageHead, Strip, Tick, useAgents } from '../components/ui.tsx';

const HEALTH = { ok: ['ok', 'Healthy'], pending: ['warn', 'Deploying'], failed: ['bad', 'Failing'], unknown: ['', 'No deploy yet'] } as const;

function FirstRun() {
  return (
    <div className="page">
      <PageHead title="Dashboard">Nothing here yet. Bytery needs one project to work on.</PageHead>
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

/** One task in a bucket. Memoised, so a message about another task leaves this row alone. */
const TaskRow = memo(function TaskRow({ t, tone, label, fresh }: { t: Task; tone: string; label: string; fresh: boolean }) {
  rendered('TaskRow');
  const snooze = () => {
    const on = !t.snoozed, until = tomorrowNine();
    return api.snooze(t.id, on ? until : null).then(ok => { if (ok) toast(on ? `${t.id} snoozed ${snoozeText(until)}` : `${t.id} is back`); });
  };
  return (
    <div className={cx('row srow', fresh && 'enter')} data-flip={t.id}>
      {t.at && t.state === 'Running' ? <Avatar id={t.at} size={24} /> : <span />}
      <a href={`#/run/${t.id}`} className="t"><span className="mono faint">{t.id}</span> {t.title}</a>
      <span className={cx('chip', tone)}>{label}</span>
      <span className="hide-phone">{t.state === 'Running' ? <Strip task={t} /> : <DiffN t={t} />}</span>
      {/* Finished work has nothing to put off. */}
      {t.state !== 'Done' || t.snoozed
        ? <Btn variant="ghost" iconOnly icon={t.snoozed ? 'play' : 'clock'} aria-label={`${t.snoozed ? 'Wake' : 'Snooze'} ${t.id}`} title={t.snoozed ? 'Wake it now' : 'Snooze until tomorrow 09:00'} onClick={snooze} />
        : <span />}
    </div>
  );
});

const ProjectRow = memo(function ProjectRow({ p }: { p: Project }) {
  rendered('ProjectRow');
  const ts = useTasksOf(p.id), names = useProviders().list, run = ts.find(t => t.state === 'Running');
  const n = (s: Task['state']) => ts.filter(t => t.state === s).length;
  const [tone, label] = HEALTH[p.health] ?? HEALTH.unknown;
  return (
    <a className="row prow" href={`#/p/${p.id}`}>
      <div><div className="pname">{p.name}</div><div className="pdesc">{p.desc}</div></div>
      <div className="c-run">{run ? <><div className="runline">{run.at && <Avatar id={run.at} size={24} />}<span className="t">{run.title}</span></div><div className="strip-row"><Strip task={run} /></div></> : <span className="faint">Idle</span>}</div>
      <div className="hide-phone muted num">{n('Queued')} queued, {n('Review')} in review{n('Blocked') ? <>, <span className="warn-text">{n('Blocked')} blocked</span></> : null}</div>
      <div><span className={cx('chip', tone)}>{tone && <span className={`dot ${tone}`} />}{label}</span></div>
      <div className="hide-phone"><div>{providerName(names, p.deploy.provider)}</div><div className="mono faint clip">{p.url}</div></div>
    </a>
  );
});

export const Dashboard = memo(function Dashboard() {
  rendered('Dashboard');
  const projects = useList('projects'), tasks = useList('tasks'), questions = useOpenQuestions(), ag = useAgents();
  const ref = useRef<HTMLDivElement>(null);
  useFlip(ref);

  const awake = tasks.filter(t => !t.snoozed);
  const running = awake.filter(t => t.state === 'Running');
  type Item = { k: string; t: Task; tone: string; label: string } | { k: string; q: Question };
  const row = (t: Task, tone: string, label: string): Item => ({ k: t.id, t, tone, label });
  const buckets: [string, Item[]][] = [
    ['Needs you', [...questions.map(q => ({ k: q.id, q })), ...awake.filter(t => t.state === 'Review').map(t => row(t, 'ok', 'Review')), ...awake.filter(t => t.state === 'Blocked' && !questions.some(q => q.taskId === t.id)).map(t => row(t, 'warn', 'Blocked'))]],
    ['Working', running.map(t => row(t, 'run', (t.at && ag[t.at]?.name) || 'Running'))],
    ['Snoozed', tasks.filter(t => t.snoozed).map(t => row(t, '', snoozeText(t.snoozed!)))],
    ['Done today', awake.filter(t => t.state === 'Done' && isToday(t.updatedAt)).map(t => row(t, 'ok', 'Shipped'))],
  ];
  const fresh = useFresh(buckets.flatMap(([n, items]) => items.map(i => `${n}:${i.k}`)));

  if (!projects.length) return <FirstRun />;
  const needs = buckets[0]![1].length;
  return (
    <div className="page" ref={ref}>
      <PageHead title="Dashboard"><Tick v={running.length} /> {running.length === 1 ? 'task' : 'tasks'} running across {count(projects.length, 'project')}. {needs ? <><Tick v={needs} /> {needs === 1 ? 'needs' : 'need'} you.</> : 'Nothing needs you.'}</PageHead>
      {buckets.filter(b => b[1].length).map(([name, items]) => (
        <section key={name} data-flip={`h:${name}`}>
          <h2 className="sec">{name} <span className="faint num"><Tick v={items.length} /></span></h2>
          <div className="rows">
            {items.map(i => 'q' in i ? (
              <a className={cx('row srow', fresh(`${name}:${i.k}`) && 'enter')} href="#/inbox" key={i.k} data-flip={i.k}>
                <Avatar id={i.q.from} size={24} /><span className="t">{i.q.short}</span><span className="chip mono">{i.q.taskId}</span><span className="chip warn hide-phone">Question</span><span />
              </a>
            ) : <TaskRow key={i.k} t={i.t} tone={i.tone} label={i.label} fresh={fresh(`${name}:${i.k}`)} />)}
          </div>
        </section>
      ))}
      <section data-flip="h:projects">
        <h2 className="sec">Projects</h2>
        <div className="rows">
          <div className="row head prow hide-phone"><span>Project</span><span>Running now</span><span>Queue</span><span>Health</span><span>Deploy</span></div>
          {projects.map(p => <ProjectRow key={p.id} p={p} />)}
        </div>
        <div className="below"><a className="btn primary" href="#/new"><Icon n="plus" />New project</a></div>
      </section>
    </div>
  );
});
