/** One task's run: header and the action its state allows, steering, round tabs, the live graph, the inspector and the facts column. */
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { STAGES, presetById } from '../core.ts';
import type { AgentId, Project, StageId, SteerAction, Step, Task } from '../core.ts';
import { api, errText } from '../api.ts';
import { derive, toast, useStepsOf, useStore } from '../store.ts';
import { isDemo, transport } from '../transport.ts';
import { asUrl, count, criteriaMet, cx, isLocalRepo, isSupport, nameOf, prLabel, rendered, roleOf, roundsOf, statusOf } from '../lib.ts';
import { useReturnFocus } from '../components/hooks.ts';
import { Graph } from '../components/Graph.tsx';
import { Inspector } from '../components/Inspector.tsx';
import type { Tab } from '../components/Inspector.tsx';
import { Btn, DiffN, Empty, Icon, Menu, PageHead, Pri, RiskChip, Seg, Tick, stateChip, useAgents } from '../components/ui.tsx';
import type { IconName } from '../components/ui.tsx';

const EMPTY: never[] = [];
const STEER_DONE: Partial<Record<SteerAction, (b: string, turns: number) => string>> = {
  pause: () => 'Paused. Work so far is snapshotted.', resume: () => 'Resumed', stop: () => 'Stopped. The branch and the last snapshot are kept.',
  skip: () => 'Stage skipped', retry: () => 'Retrying this stage', sendback: b => `Sent back to ${b}. A new round starts.`, budget: (_, n) => n > 0 ? `Budget raised by ${count(n, 'turn')}` : 'Budget raised',
};

const Facts = memo(function Facts({ task, project, steps, rounds }: { task: Task; project: Project | undefined; steps: Step[]; rounds: number[] }) {
  rendered('Facts');
  const shipper = nameOf(useAgents(), 'shipper', 'the shipper');
  const budget = (project?.budgets.turns ?? 200) + task.extraTurns, maxRounds = project?.budgets.rounds ?? 100;
  const guards = steps.filter(s => s.guard).length;
  const gatesRound = [...rounds].reverse().find(r => steps.some(s => s.round === r && s.stage === 'gates' && s.status === 'pass'));
  const gatesNow = steps.find(s => s.round === rounds.at(-1) && s.stage === 'gates')?.status;
  const faint = (text: string) => <span className="faint">{text}</span>;
  return (
    <aside className="panel" aria-label="Task facts">
      <div className="side-card"><h3>Task</h3><dl className="kv">
        <dt>Intent</dt><dd title={task.intent}>{task.intent}</dd>
        <dt>Branch</dt><dd className="mono c">{task.branch ?? faint('Not created yet')}</dd>
        <dt>Pull request</dt><dd>{task.pr ? (/^https?:/.test(task.pr) ? <a className="link" href={task.pr} target="_blank" rel="noreferrer">{prLabel(task.pr)}</a> : `${task.pr}, ${task.state === 'Done' ? 'merged' : 'open'}`)
          : faint(isLocalRepo(project?.repo ?? '') ? 'None (local repository)' : 'Not opened yet')}</dd>
        <dt>Preview</dt><dd>{task.preview ? <a className="mono link" href={asUrl(task.preview)} target="_blank" rel="noreferrer">{task.preview}</a>
          : faint(project?.deploy.provider === 'none' ? 'None (no deploy provider)' : task.state === 'Done' ? 'None' : `After ${shipper} ships`)}</dd>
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
  );
});

export const Run = memo(function Run({ id }: { id: string }) {
  rendered('Run');
  const task = useStore(s => s.snap?.tasks.find(t => t.id === id));
  const detail = useStore(s => s.details[id]);
  const project = useStore(s => s.snap?.projects.find(p => p.id === task?.projectId));
  const question = useStore(s => s.snap?.questions.find(q => q.status === 'open' && (q.taskId === id || (!!task?.needs && q.short === task.needs))));   // a task can wait on a question another task asked
  const liveSteps = useStepsOf(id), ag = useAgents();
  // Until the stored transcript arrives, show what the live feed already holds for this task.
  const feed = useStore(s => s.details[id] ? EMPTY : derive(`events:${id}`, s.snap?.events ?? EMPTY, l => l.filter(e => e.taskId === id)));
  const steps = detail?.steps.length ? detail.steps : liveSteps;
  const events = detail ? detail.events : feed;

  const [sel, setSel] = useState<AgentId | null>(null), [pick, setPick] = useState<number | null>(null), [follow, setFollow] = useState(true);
  const [tab, setTab] = useState<Tab>('lines'), [fb, setFb] = useState<string | null>(null), [failed, setFailed] = useState(''), [tries, setTries] = useState(0);
  useReturnFocus(fb != null, '.feedback');

  // The heavy data comes once per visit, and again when a step finishes or a round starts (diff, guide, findings).
  const finished = steps.filter(s => s.status === 'pass' || s.status === 'fail').length;
  const exists = !!task;
  useEffect(() => {
    if (!exists) return;
    let stale = false;
    api.loadDetail(id).then(() => { if (!stale) setFailed(''); }, e => { if (!stale) setFailed(errText(e)); });
    return () => { stale = true; };
  }, [id, exists, finished, task?.round, task?.state, tries]);

  const choose = useCallback((s: AgentId) => { setSel(s); setFollow(false); setTab('lines'); }, []);
  const rounds = useMemo(() => task ? roundsOf(task, steps) : [1], [task, steps]);
  if (!task) return <div className="page"><PageHead title="Task not found" /><div className="gap-top"><Empty panel title={`There is no task called ${id}.`}>It may have been deleted with its project. <a className="link" href="#/dashboard">Back to the dashboard</a></Empty></div></div>;

  const last = rounds.at(-1)!;
  const round = follow || pick == null || !rounds.includes(pick) ? last : pick;
  const status = (s: StageId, r = round) => statusOf(task, steps, r, s);
  const running = STAGES.find(s => status(s) === 'running'), lastDone = [...STAGES].reverse().find(s => ['pass', 'fail'].includes(status(s)));
  const shown: AgentId = (!follow && sel) || running || lastDone || presetById(task.preset).runs[0] || 'planner';
  const failedStage = STAGES.find(s => status(s) === 'fail');
  const why = (n: number) => detail?.rounds[n - 1] ?? (n === 1 ? 'First pass' : `Round ${n}`);
  const loopLabel = failedStage && rounds.includes(round + 1) ? why(round + 1) : '';
  const cameFrom = round > 1 ? STAGES.find(s => status(s, round - 1) === 'fail') ?? [...STAGES].reverse().find(s => status(s, round - 1) === 'pass') ?? null : null;

  const live = task.state === 'Running', builder = nameOf(ag, 'builder', 'the builder'), qa = nameOf(ag, 'qa', 'QA');
  const steer = (how: SteerAction) => api.steer(id, how).then(t => { const m = STEER_DONE[how]; if (m) toast(m(builder, t.extraTurns - task.extraTurns)); });
  const steerBtn = (how: SteerAction, icon: IconName, label: string) => <Btn key={how} icon={icon} onClick={() => steer(how)}>{label}</Btn>;
  const move = (state: 'Queued' | 'Planned', said: string) => api.patchTask(id, { state }).then(() => toast(said));
  const state = task.paused && live ? 'Paused' : task.state;
  const spoken = `${id} is ${state.toLowerCase()}, round ${Math.max(1, task.round)}.${running && !isSupport(running) ? ` ${nameOf(ag, running, running)}, ${roleOf(ag[running], running)}, is working.` : ''}`;

  return (
    <div className="page wide">
      <div className="runhead">
        <div className="runhead-main">
          <h1 tabIndex={-1}>{task.title}</h1>
          <p className="sr" role="status">{spoken}</p>
          <div className="meta">
            <span className={cx('chip swap', stateChip(task.state))} key={state}>{state}</span>
            <span className="chip">{presetById(task.preset).name}</span><RiskChip t={task} /><Pri p={task.pri} /><DiffN t={task} />
            {task.labels.map(l => <span className="chip" key={l}>{l}</span>)}
            {task.auto && <span className="chip"><Icon n="clock" />{task.auto}</span>}
          </div>
          {/* Always one line, so the head keeps its height when the state changes. */}
          <p className="muted small gap-s">{task.state === 'Done' ? 'Done. Feedback starts another round on the same branch.' : task.state === 'Review' ? 'Waiting for you: approve it to ship, or send feedback for another round.' : task.risk === 'Low' ? `Low risk: ships on its own once ${qa} passes it.` : `${task.risk} risk: waits for your approval before production.`}</p>
          {task.needs && <p className="need-line solo"><Icon n="ask" />{task.needs}</p>}
        </div>
        <div className="runhead-act">
          {(task.state === 'Review' || task.state === 'Done') && <Btn onClick={() => setFb(fb == null ? '' : null)} aria-expanded={fb != null}>Send feedback</Btn>}
          {task.state === 'Review' && <Btn variant="primary" icon="check" onClick={() => api.approve(id).then(() => toast(`${id} approved. ${nameOf(ag, 'shipper', 'The shipper')} is shipping it.`))}>Approve and ship</Btn>}
          {task.state === 'Blocked' && <>{steerBtn('retry', 'retry', 'Retry this stage')}{steerBtn('budget', 'bolt', 'Raise the budget')}</>}
          {task.state === 'Blocked' && question && <a className="btn primary" href="#/dashboard"><Icon n="bell" />Answer the question</a>}
          {(task.state === 'Inbox' || task.state === 'Planned') && <Btn variant="primary" icon="play" onClick={() => move('Queued', `${id} is in the queue`)}>Queue it</Btn>}
          {task.state === 'Queued' && <Btn icon="x" onClick={() => move('Planned', `${id} is out of the queue`)}>Remove from the queue</Btn>}
          {task.state !== 'Running' && <Btn variant="ghost" onClick={async () => { if (!confirm(`Delete ${id}? Its run and its history are removed. The branch stays in the repository.`)) return; await api.deleteTask(id); toast(`${id} deleted`); location.hash = `#/p/${task.projectId}`; }}>Delete</Btn>}
        </div>
      </div>
      {fb != null && (
        <form className="panel feedback" onSubmit={e => e.preventDefault()}>
          <label htmlFor="fb">What should change? This starts a new round on the same branch.</label>
          <textarea className="input" id="fb" rows={2} value={fb} autoFocus onChange={e => setFb(e.target.value)} placeholder="The toggle should sit in the header, not on the settings page" />
          <div className="below tight"><Btn variant="primary" type="submit" disabled={!fb.trim()} onClick={() => api.feedback(id, fb.trim()).then(() => { setFb(null); setFollow(true); toast(`Feedback sent. ${builder} starts round ${task.round + 1}.`); })}>Start a new round</Btn><Btn variant="ghost" onClick={() => setFb(null)}>Cancel</Btn></div>
        </form>
      )}
      <div className="rounds">
        <Seg label="Round" value={round} options={rounds.map(n => [n, `v${n}`] as const)} onChange={n => { setPick(n); setFollow(false); setSel(null); }} />
        <span className="why" key={round}>{why(round)}</span><span className="sp" />
        {/* Steering sits in this row, which is always here, so the graph does not jump when a run starts or ends. */}
        {live && (
          <div className="steer" role="group" aria-label="Steer this run">
            {steerBtn(task.paused ? 'resume' : 'pause', task.paused ? 'play' : 'pause', task.paused ? 'Resume' : 'Pause')}
            {steerBtn('stop', 'stop', 'Stop')}{steerBtn('skip', 'skip', 'Skip this stage')}
            <Menu icon="more" text="More" label="More ways to steer" items={([['retry', 'Retry this stage'], ['sendback', `Send back to ${builder}`], ['budget', 'Raise the budget'], ['askship', `Ask me before shipping: turn ${task.askShip ? 'off' : 'on'}`]] as const)
              .map(([how, label]) => ({ label, onPick: () => void steer(how).then(() => how === 'askship' && toast(`Ask before shipping: ${task.askShip ? 'off' : 'on'}`), e => toast(errText(e), 'error')) }))} />
          </div>
        )}
        {!follow && live && <Btn variant="ghost" icon="play" onClick={() => { setFollow(true); setSel(null); }}>Follow the run</Btn>}
        {isDemo && transport.replay && <Btn variant="ghost" icon="retry" onClick={() => { transport.replay!(); setFollow(true); setSel(null); setTab('lines'); toast('Replaying from the first handoff'); }}>Replay this run</Btn>}
      </div>
      <Graph task={task} steps={steps} round={round} sel={shown} onSel={choose} loopLabel={loopLabel} cameFrom={cameFrom} live={follow && live} />
      {failed && !detail && <p className="form-error" role="alert">{failed} The graph still follows live events. <button type="button" className="link" onClick={() => setTries(n => n + 1)}>Try again</button></p>}
      <div className="inspect">
        <Inspector task={task} project={project} detail={detail} steps={steps} events={events} round={round} sel={shown} want={tab} setWant={setTab} loading={!detail && !failed} />
        <Facts task={task} project={project} steps={steps} rounds={rounds} />
      </div>
    </div>
  );
});
