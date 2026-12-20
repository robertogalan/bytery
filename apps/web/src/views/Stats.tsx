/** Every number here is computed from what the server sent. Nothing is estimated; empty data says so. */
import { STAGES } from '../core.ts';
import type { GuardLayer } from '../core.ts';
import { useList } from '../store.ts';
import { agentMap, fmtSecs, median } from '../lib.ts';
import { Empty } from '../components/ui.tsx';

type Row = [label: string, pct: number, value: string];
function Bars({ title, rows, tone, empty }: { title: string; rows: Row[]; tone?: 'ok'; empty: string }) {
  return (
    <div className="panel">
      <h3>{title}</h3>
      {rows.length
        ? <div className="bars">{rows.map(([l, pct, v]) => <div className="bar" key={l}><span>{l}</span><span className="track"><i className={tone} style={{ transform: `scaleX(${Math.max(0.01, pct / 100)})` }} /></span><span className="v">{v}</span></div>)}</div>
        : <Empty title={empty} />}
    </div>
  );
}

export function Stats() {
  const tasks = useList('tasks'), steps = useList('steps'), guardrails = useList('guardrails'), projects = useList('projects');
  const ag = agentMap(useList('agents'));
  const started = tasks.filter(t => t.round > 0), shipped = tasks.filter(t => t.state === 'Done').length;
  const mRounds = median(started.map(t => t.round)), mTurns = median(started.filter(t => t.turns > 0).map(t => t.turns));
  const done = steps.filter(s => s.status === 'pass' || s.status === 'fail');
  const first = done.filter(s => s.round === 1);
  const rate = (st: string) => { const l = first.filter(s => s.stage === st); return l.length ? Math.round(l.filter(s => s.status === 'pass').length / l.length * 100) : null; };
  const qa = rate('qa');
  const name = (s: string) => ag[s] ? `${ag[s]!.name}, ${s === 'gates' ? 'Gates' : ag[s]!.role}` : s;

  const passRows: Row[] = STAGES.flatMap(s => { const r = rate(s); return r == null ? [] : [[name(s), r, `${r}%`] as Row]; });
  const times = STAGES.flatMap(s => { const m = median(done.filter(x => x.stage === s && x.secs > 0).map(x => x.secs)); return m == null ? [] : [[ag[s]?.name ?? s, m] as const]; });
  const maxTime = Math.max(1, ...times.map(t => t[1]));
  const timeRows: Row[] = times.map(([l, m]) => [l, m / maxTime * 100, fmtSecs(m)]);
  const buckets: [string, number][] = [['1 round', started.filter(t => t.round === 1).length], ['2 rounds', started.filter(t => t.round === 2).length], ['3 or more', started.filter(t => t.round >= 3).length], ['Blocked', tasks.filter(t => t.state === 'Blocked').length]];
  const maxB = Math.max(1, ...buckets.map(b => b[1]));
  const roundRows: Row[] = started.length ? buckets.map(([l, n]) => [l, n / maxB * 100, String(n)]) : [];
  const layers: GuardLayer[] = ['Hook', 'Runner', 'Model', 'Recovery'];
  const byLayer = layers.map(l => [l, guardrails.filter(g => g.layer === l).reduce((n, g) => n + g.fired, 0)] as const);
  const maxL = Math.max(1, ...byLayer.map(b => b[1]));
  const layerRows: Row[] = byLayer.some(b => b[1]) ? byLayer.map(([l, n]) => [l, n / maxL * 100, String(n)]) : [];

  return (
    <div className="page">
      <h1 tabIndex={-1}>Stats</h1>
      <p className="sub">Computed from what this server holds right now: {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'} and {done.length} finished {done.length === 1 ? 'step' : 'steps'} across {projects.length} {projects.length === 1 ? 'project' : 'projects'}.</p>
      <div className="facts">
        <div><b>{shipped}</b><span>tasks shipped</span></div>
        <div><b>{mRounds ?? 'n/a'}</b><span>rounds per task, median</span></div>
        <div><b>{mTurns ?? 'n/a'}</b><span>turns per task, median</span></div>
        <div><b>{qa == null ? 'n/a' : `${qa}%`}</b><span>passed QA on the first round</span></div>
      </div>
      <div className="two gap-top">
        <Bars title="First-try pass rate by stage" rows={passRows} tone="ok" empty="No stage has finished a first round yet." />
        <Bars title="Median time per stage" rows={timeRows} empty="No stage has finished yet." />
        <Bars title="Rounds needed per task" rows={roundRows} empty="No task has started a round yet." />
        <Bars title="Guardrail triggers by layer" rows={layerRows} empty="No guardrail has fired." />
      </div>
    </div>
  );
}
