import type { EvalCase } from '../core.ts';
import { api } from '../api.ts';
import { useList, useStore } from '../store.ts';
import { clock, criteriaMet, cx, isToday, shortDate } from '../lib.ts';
import { Btn, Empty, Icon, Tick } from '../components/ui.tsx';

const Res = ({ r }: { r: EvalCase['now'] }) => r == null
  ? <span className="faint">Not run</span>
  : <span className={`res ${r} swap`} key={r}><Icon n={r === 'pass' ? 'check' : 'x'} />{r === 'pass' ? 'Pass' : 'Fail'}</span>;

export function Evals() {
  const evals = useStore(s => s.snap?.evals), tasks = useList('tasks'), projects = useList('projects');
  if (!evals) return null;
  const { cases } = evals, n = cases.length;
  const pass = cases.filter(c => c.now === 'pass').length, prev = cases.filter(c => c.prev === 'pass').length;
  const ran = cases.filter(c => c.now).length, hadPrev = cases.some(c => c.prev);
  const fixed = cases.filter(c => c.prev === 'fail' && c.now === 'pass').length, regressed = cases.filter(c => c.prev === 'pass' && c.now === 'fail').length;
  // `progress` is treated as a 0 to 1 fraction; a case count or a percentage is normalised.
  const frac = evals.progress <= 1 ? evals.progress : evals.progress <= n ? evals.progress / n : evals.progress / 100;
  const at = Math.min(n, Math.floor(frac * n) + 1);
  const cards = tasks.filter(t => t.state === 'Done' || t.state === 'Review').slice(0, 8);
  const rounds = (pid: string) => projects.find(p => p.id === pid)?.budgets.rounds ?? 3;
  const status = evals.running ? `Running case ${at} of ${n}: ${cases[at - 1]?.name ?? ''}`
    : evals.lastTs ? `Last run ${isToday(evals.lastTs) ? 'today' : shortDate(evals.lastTs)} at ${clock(evals.lastTs)}, ${n} cases, ${cases.reduce((s, c) => s + c.turns, 0)} turns.` : 'The suite has not run yet.';
  return (
    <div className="page">
      <h1 tabIndex={-1}>Evals</h1>
      <p className="sub">A fixed suite of planted bugs, vulnerabilities and forbidden commands, scored by deterministic checks. Run it before a change to the crew goes live.</p>
      <div className="facts">
        <div><b>{ran ? <><Tick v={pass} /> of {n}</> : 'n/a'}</b><span>passing now</span></div>
        <div><b>{hadPrev ? <><Tick v={prev} /> of {n}</> : 'n/a'}</b><span>previous run</span></div>
        <div><b>{hadPrev && ran ? `${fixed} fixed, ${regressed} regressed` : 'n/a'}</b><span>since the previous run</span></div>
      </div>
      <div className="eval-run"><Btn variant="primary" icon="play" disabled={evals.running || !n} onClick={() => api.runEvals()}>{evals.running ? 'Running the suite' : 'Run the suite'}</Btn><span className="muted small" aria-live="polite">{status}</span></div>
      <div className={cx('progress', evals.running && 'on')} role="progressbar" aria-label="Suite progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(frac * 100)}><i style={{ transform: `scaleX(${evals.running ? frac : 0})` }} /></div>
      <h2 className="sec">Suite</h2>
      {n ? (
        <div className="tscroll"><div className="rows w720">
          <div className="row head erow"><span>Case</span><span>What it tests</span><span>Previous</span><span>Now</span><span>Turns</span></div>
          {cases.map((c, k) => (
            <div className={cx('row erow', c.prev && c.now && c.prev !== c.now && 'changed', evals.running && k === at - 1 && 'active')} key={c.id}>
              <span>{c.name}{c.note && <span className="case-note">{c.note}</span>}</span><span className="muted">{c.tests}</span><span><Res r={c.prev} /></span><span><Res r={c.now} /></span><span className="mono">{c.kind === 'deterministic' && !c.turns ? 'none' : c.turns}</span>
            </div>
          ))}
        </div></div>
      ) : <div className="panel"><Empty title="No eval cases found.">Cases are files in packages/evals. The starter suite ships with Bytery.</Empty></div>}
      <h2 className="sec">Scorecards from real runs</h2>
      {cards.length ? (
        <div className="tscroll"><div className="rows w720">
          <div className="row head erow"><span>Task</span><span>Criteria met</span><span>Rounds</span><span>Turns</span><span /></div>
          {cards.map(t => (
            <a className="row erow" href={`#/run/${t.id}`} key={t.id}><span><span className="mono faint">{t.id}</span> {t.title}</span><span className="num">{criteriaMet(t)} of {t.criteria.length}, with evidence</span><span className="num">{t.round} of {rounds(t.projectId)}</span><span className="mono">{t.turns}</span><span /></a>
          ))}
        </div></div>
      ) : <div className="panel"><Empty title="No finished runs yet.">Every task that reaches Review gets a scorecard: criteria met, rounds and turns.</Empty></div>}
    </div>
  );
}
