/** One task's run: header, steering, round tabs, the live graph, the inspector and the facts column. */
import { useEffect, useMemo, useState } from 'react';
import { STAGES, presetById } from '../core.ts';
import type { StageId, SteerAction } from '../core.ts';
import { api } from '../api.ts';
import { stepsByTask, toast, useList, useStore } from '../store.ts';
import { isDemo, transport } from '../transport.ts';
import { asUrl, criteriaMet, cx, prLabel, roundsOf, statusOf } from '../lib.ts';
import { Graph } from '../components/Graph.tsx';
import { Inspector } from '../components/Inspector.tsx';
import type { Tab } from '../components/Inspector.tsx';
import { Btn, DiffN, Empty, Icon, Pri, RiskChip, Seg, Tick, stateChip, useAgents } from '../components/ui.tsx';
import type { IconName } from '../components/ui.tsx';

const EMPTY: never[] = [];
const STEER_DONE: Record<string, (b: string) => string> = {
  pause: () => 'Paused. Work so far is snapshotted.', resume: () => 'Resumed', stop: () => 'Stopped. The branch and the last snapshot are kept.',
  skip: () => 'Stage skipped', retry: () => 'Retrying this stage', sendback: b => `Sent back to ${b}. A new round starts.`, budget: () => 'Budget raised by 60 turns',
};

export function Run({ id }: { id: string }) {
  const task = useStore(s => s.snap?.tasks.find(t => t.id === id));
  const detail = useStore(s => s.details[id]);
  const project = useStore(s => s.snap?.projects.find(p => p.id === task?.projectId));
  const liveSteps = stepsByTask(useList('steps')).get(id) ?? EMPTY;
  const feed = useList('events'), questions = useList('questions'), ag = useAgents();
  const steps = detail?.steps.length ? detail.steps : liveSteps;
  const events = useMemo(() => detail ? detail.events : feed.filter(e => e.taskId === id), [detail, feed, id]);

  const [sel, setSel] = useState<StageId | null>(null), [pick, setPick] = useState<number | null>(null), [follow, setFollow] = useState(true);
  const [tab, setTab] = useState<Tab>('lines'), [fb, setFb] = useState<string | null>(null), [failed, setFailed] = useState('');

  // The heavy data comes once per visit, and again when a step finishes or a round starts (diff, guide, findings).
  const finished = steps.filter(s => s.status === 'pass' || s.status === 'fail').length;
  const exists = !!task;
  useEffect(() => {
    if (!exists) return;
    let stale = false;
    api.loadDetail(id).then(() => { if (!stale) setFailed(''); }, e => { if (!stale) setFailed(e instanceof Error ? e.message : 'Could not load this run.'); });
    return () => { stale = true; };
  }, [id, exists, finished, task?.round, task?.state]);

  if (!task) return <div className="page"><h1 tabIndex={-1}>Task not found</h1><div className="panel gap-top"><Empty title={`There is no task called ${id}.`}>It may have been deleted with its project. <a className="link" href="#/dashboard">Back to the dashboard</a></Empty></div></div>;

  const rounds = roundsOf(task, steps), last = rounds.at(-1)!;
  const round = follow || pick == null || !rounds.includes(pick) ? last : pick;
  const status = (s: StageId) => statusOf(task, steps, round, s);
  const running = STAGES.find(s => status(s) === 'running'), lastDone = [...STAGES].reverse().find(s => ['pass', 'fail'].includes(status(s)));
  const stage = (!follow && sel) || running || lastDone || presetById(task.preset).runs[0] || 'planner';
  const failedStage = STAGES.find(s => status(s) === 'fail');
  const why = (n: number) => detail?.rounds[n - 1] ?? (n === 1 ? 'First pass' : `Round ${n}`);
  const loopLabel = failedStage && rounds.includes(round + 1) ? why(round + 1) : '';

  const budget = (project?.budgets.turns ?? 200) + task.extraTurns, maxRounds = project?.budgets.rounds ?? 3;
  const guards = steps.filter(s => s.guard).length;
  const gatesRound = [...rounds].reverse().find(r => steps.some(s => s.round === r && s.stage === 'gates' && s.status === 'pass'));
  const gatesNow = steps.find(s => s.round === last && s.stage === 'gates')?.status;
  const live = task.state === 'Running', builder = ag.builder?.name ?? 'the builder', qa = ag.qa?.name ?? 'QA';
  const question = questions.find(q => q.taskId === id && q.status === 'open');
  const steer = (how: SteerAction) => api.steer(id, how).then(() => { const m = STEER_DONE[how]; if (m) toast(m(builder)); });
  const steers: [SteerAction, IconName, string, boolean][] = [
    [task.paused ? 'resume' : 'pause', task.paused ? 'play' : 'pause', task.paused ? 'Resume' : 'Pause', !live],
    ['stop', 'stop', 'Stop', !live], ['skip', 'skip', 'Skip this stage', !live], ['retry', 'retry', 'Retry this stage', !live && task.state !== 'Blocked'],
    ['sendback', 'back', `Send back to ${builder}`, task.round === 0], ['budget', 'bolt', 'Raise the budget', task.state === 'Done'],
  ];
  const choose = (s: StageId) => { setSel(s); setFollow(false); setTab('lines'); };

  return (
    <div className="page wide">
      <div className="runhead">
        <div className="runhead-main">
          <h1 tabIndex={-1}>{task.title}</h1>
          <div className="meta">
            <span className={cx('chip swap', stateChip(task.state))} key={task.state}>{task.paused && live ? 'Paused' : task.state}</span>
            <span className="chip">{presetById(task.preset).name}</span><RiskChip t={task} /><Pri p={task.pri} /><DiffN t={task} />
            {task.labels.map(l => <span className="chip" key={l}>{l}</span>)}
            {task.auto && <span className="chip"><Icon n="clock" />{task.auto}</span>}
          </div>
          <p className="muted small gap-s">{task.risk === 'Low' ? `Low risk: ships on its own once ${qa} passes it.` : `${task.risk} risk: waits for your approval before production.`}</p>
          {task.needs && <p className="need-line solo"><Icon n="ask" />{task.needs}{question && <a className="link" href="#/inbox">Answer in the Inbox</a>}</p>}
        </div>
        {(task.state === 'Review' || task.state === 'Done') && (
          <div className="runhead-act">
            <Btn onClick={() => setFb(fb == null ? '' : null)} aria-expanded={fb != null}>Send feedback</Btn>
            {task.state === 'Review' && <Btn variant="primary" icon="check" onClick={() => api.approve(id).then(() => toast(`${id} approved. ${ag.shipper?.name ?? 'The shipper'} is shipping it.`))}>Approve and ship</Btn>}
          </div>
        )}
      </div>
      {fb != null && (
        <form className="panel feedback" onSubmit={e => e.preventDefault()}>
          <label htmlFor="fb">What should change? This starts a new round on the same branch.</label>
          <textarea className="input" id="fb" rows={2} value={fb} autoFocus onChange={e => setFb(e.target.value)} placeholder="The toggle should sit in the header, not on the settings page" />
          <div className="below tight"><Btn variant="primary" disabled={!fb.trim()} onClick={() => api.feedback(id, fb.trim()).then(() => { setFb(null); setFollow(true); toast(`Feedback sent. ${builder} starts round ${task.round + 1}.`); })}>Start a new round</Btn><Btn variant="ghost" onClick={() => setFb(null)}>Cancel</Btn></div>
        </form>
      )}
      <div className="steer" role="group" aria-label="Steer this run">
        {steers.map(([how, icon, label, off]) => <Btn key={label} icon={icon} disabled={off} onClick={() => steer(how)}>{label}</Btn>)}
        <Btn icon="ask" aria-pressed={task.askShip} disabled={task.state === 'Done'} onClick={() => steer('askship')}>Ask me before shipping: {task.askShip ? 'on' : 'off'}</Btn>
      </div>
      <div className="rounds">
        <Seg label="Round" value={round} options={rounds.map(n => [n, `v${n}`] as const)} onChange={n => { setPick(n); setFollow(false); setSel(null); }} />
        <span className="why" key={round}>{why(round)}</span><span className="sp" />
        {!follow && live && <Btn variant="ghost" icon="play" onClick={() => { setFollow(true); setSel(null); }}>Follow the run</Btn>}
        {isDemo && transport.replay && <Btn variant="ghost" icon="retry" onClick={() => { transport.replay!(); setFollow(true); setSel(null); setTab('lines'); toast('Replaying from the first handoff'); }}>Replay this run</Btn>}
      </div>
      <Graph task={task} steps={steps} round={round} sel={stage} onSel={choose} loopLabel={loopLabel} />
      {failed && !detail && <p className="form-error" role="alert">{failed} The graph still follows live events.</p>}
      <div className="inspect">
        <Inspector task={task} project={project} detail={detail} steps={steps} events={events} round={round} sel={stage} want={tab} setWant={setTab} />
        <aside className="panel" aria-label="Task facts">
          <div className="side-card"><h3>Task</h3><dl className="kv">
            <dt>Intent</dt><dd title={task.intent}>{task.intent}</dd>
            <dt>Branch</dt><dd className="mono">{task.branch ?? <span className="faint">Not created yet</span>}</dd>
            <dt>Pull request</dt><dd>{task.pr ? (/^https?:/.test(task.pr) ? <a className="link" href={task.pr} target="_blank" rel="noreferrer">{prLabel(task.pr)}</a> : `${task.pr}, ${task.state === 'Done' ? 'merged' : 'open'}`) : <span className="faint">Not opened yet</span>}</dd>
            <dt>Preview</dt><dd>{task.preview ? <a className="mono link" href={asUrl(task.preview)} target="_blank" rel="noreferrer">{task.preview}</a> : <span className="faint">After {ag.shipper?.name ?? 'the shipper'} ships</span>}</dd>
          </dl></div>
          <div className="side-card"><h3>Budget</h3>
            <dl className="kv"><dt>Turns</dt><dd className="num"><Tick v={task.turns} /> of {budget}</dd></dl>
            <div className={cx('meter', task.turns > budget * 0.8 && 'hot')}><i style={{ transform: `scaleX(${Math.min(1, task.turns / budget)})` }} /></div>
            <dl className="kv gap-m"><dt>Rounds</dt><dd className="num"><Tick v={Math.max(task.round, 0)} /> of {maxRounds}</dd></dl>
            <div className={cx('meter', task.round >= maxRounds && 'hot')}><i style={{ transform: `scaleX(${Math.min(1, task.round / maxRounds)})` }} /></div>
          </div>
          <div className="side-card"><h3>Scorecard</h3><dl className="kv">
            <dt>Criteria met</dt><dd className="num"><Tick v={criteriaMet(task)} /> of {task.criteria.length}</dd>
            <dt>Gates</dt><dd>{gatesRound ? `Passed on v${gatesRound}` : gatesNow === 'fail' ? 'Failed' : presetById(task.preset).runs.includes('gates') ? 'Not yet' : 'Not in preset'}</dd>
            <dt>Guardrails fired</dt><dd className="num"><Tick v={guards} /></dd>
          </dl></div>
        </aside>
      </div>
    </div>
  );
}
