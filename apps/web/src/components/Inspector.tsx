/** What one stage did in one round: its lines at the chosen level, plus diff, output, review, guide, preview and scorecard. */
import { useMemo, useRef } from 'react';
import type { ByteryEvent, Project, StageId, Step, Task, TaskDetail } from '../core.ts';
import { set, useStore } from '../store.ts';
import { VERB, asUrl, cx, fmtSecs, roleOf, statusOf } from '../lib.ts';
import { useFresh, useSlider, useWindow } from './hooks.ts';
import { Avatar, Icon, StatusChip, useAgents } from './ui.tsx';

export type Tab = 'lines' | 'diff' | 'output' | 'review' | 'guide' | 'preview' | 'score';

function Diff({ text }: { text: string }) {
  const all = useMemo(() => text.split('\n'), [text]);
  const { shown, hidden, more } = useWindow(all, 'start', 600);
  return (
    <div className="diff">
      {shown.map((l, k) => {
        const file = l.match(/^diff --git a\/(.+) b\//);
        if (file) return <div className="h" key={k}>{file[1]}</div>;
        if (/^(---|\+\+\+|index |new file|deleted file|similarity|rename )/.test(l)) return null;
        if (l.startsWith('@@')) return l.length > 2 ? <div className="hunk" key={k}>{l}</div> : null;
        return <div key={k} className={l[0] === '+' ? 'p' : l[0] === '-' ? 'm' : undefined}>{l[0] === '+' || l[0] === '-' ? `${l[0]} ${l.slice(1)}` : `  ${l.slice(1)}`}{l.length < 2 ? ' ' : ''}</div>;
      })}
      {hidden > 0 && <p className="more-hint"><button type="button" onClick={more}>Show 600 more lines</button> ({hidden} hidden)</p>}
    </div>
  );
}

export function Inspector({ task, project, detail, steps, events, round, sel, want, setWant }: { want: Tab; setWant: (t: Tab) => void; task: Task; project: Project | undefined; detail: TaskDetail | undefined; steps: Step[]; events: ByteryEvent[]; round: number; sel: StageId }) {
  const ag = useAgents(), a = ag[sel];
  const verbosity = useStore(s => s.verbosity);
  const step = steps.find(s => s.round === round && s.stage === sel);
  const st = statusOf(task, steps, round, sel);

  const mine = useMemo(() => events.filter(e => e.round === round && e.stage === sel), [events, round, sel]);
  const level = useMemo(() => mine.filter(e => e.lvl <= verbosity), [mine, verbosity]);
  const { shown, hidden: earlier, more } = useWindow(level, 'end');
  const hiddenByLevel = mine.length - level.length;
  const fresh = useFresh(shown.map(e => String(e.id)));

  const tabs: [Tab, string][] = [['lines', VERB[verbosity]]];
  if (sel === 'builder' && detail?.diff) tabs.push(['diff', 'Diff']);
  if (step?.output) tabs.push(['output', 'Output']);
  if (sel === 'reviewer' && detail?.findings) tabs.push(['review', 'Review']);
  if (detail?.guide) tabs.push(['guide', 'Guide']);
  if (task.preview) tabs.push(['preview', 'Preview']);
  tabs.push(['score', 'Scorecard']);
  const tab = tabs.some(([k]) => k === want) ? want : 'lines';
  const tabsRef = useRef<HTMLDivElement>(null);
  useSlider(tabsRef, tab + tabs.length + verbosity);

  const qa = ag.qa?.name ?? 'QA';
  return (
    <section className="panel" aria-label="Inspector">
      <div className="insp-head">
        <Avatar id={sel} size={28} /><span className="who">{a?.name ?? sel}</span><span className="muted">{roleOf(a, sel)}</span><span className="sp" />
        {step && (st === 'pass' || st === 'fail') && <span className="mono faint">{step.turns ? `${step.turns} turns, ` : ''}{fmtSecs(step.secs)}</span>}
        <StatusChip st={st} />
      </div>
      <div className="itabs" role="tablist" ref={tabsRef}>
        {tabs.map(([k, l]) => <button type="button" role="tab" key={k} aria-selected={tab === k} onClick={() => setWant(k)}>{l}</button>)}
      </div>
      <div className="tabpane" key={tab} role="tabpanel">
        {tab === 'lines' && <>
          {earlier > 0 && <p className="more-hint top"><button type="button" onClick={more}>Show 300 earlier lines</button> ({earlier} hidden)</p>}
          <ul className="lines">
            {step?.guard && !shown.some(e => e.kind === 'guardrail') && <li className="guard"><Icon n="shield" /><span>{step.guard}</span></li>}
            {shown.map(e => (
              <li key={e.id} className={cx(e.kind === 'guardrail' ? 'guard' : `l${e.lvl}`, fresh(String(e.id)) && 'enter')}>
                {e.kind === 'guardrail' ? <Icon n="shield" /> : e.tool ? <span className="tool">{e.tool}</span> : null}<span>{e.text}</span>
              </li>
            ))}
            {!shown.length && !step?.guard && <li className="l2">{st === 'running' ? 'Working on it.' : st === 'skip' ? `${a?.name ?? sel} is not part of this preset.` : st === 'prev' ? `${a?.name ?? sel} finished in round 1. Nothing to redo.` : hiddenByLevel ? 'Nothing at this level.' : `Nothing yet. ${a?.name ?? sel} has not started.`}</li>}
          </ul>
          {hiddenByLevel > 0 && verbosity < 3 && <p className="more-hint">{hiddenByLevel} more {hiddenByLevel === 1 ? 'line' : 'lines'} hidden at this level. <button type="button" onClick={() => set({ verbosity: (verbosity + 1) as 2 | 3 })}>Show {VERB[verbosity + 1]!.toLowerCase()}</button></p>}
        </>}
        {tab === 'diff' && detail?.diff && <Diff text={detail.diff} />}
        {tab === 'output' && <pre className="code">{step?.output}</pre>}
        {tab === 'review' && detail?.findings && (
          <div className="findings">
            {detail.findings.map(g => (
              <div key={g.group}>
                <h4>{g.group}<span className="n">{g.items.length}</span></h4>
                {g.items.length ? <ul>{g.items.map((f, k) => <li key={k}><span>{f.text}</span><span className="mono faint">{f.file}</span></li>)}</ul> : <p className="faint">None found.</p>}
              </div>
            ))}
            <p className="more-hint flush">Checked against the intent, the {task.criteria.length} acceptance criteria, {project?.criteria.length ?? 0} review criteria and the decisions log.</p>
          </div>
        )}
        {tab === 'guide' && detail?.guide && (
          <div className="guide">
            <p className="why">{detail.guide.why}</p>
            <ol>{detail.guide.steps.map((s, k) => <li key={k}><span className="k">{k + 1}</span><div><b>{s.title}</b><p>{s.why}</p><div className="files">{s.files.map(f => <span className="mono" key={f}>{f}</span>)}</div></div></li>)}</ol>
          </div>
        )}
        {tab === 'preview' && task.preview && (
          <div className="preview">
            <div className="url"><span className="dot ok" /><span className="mono">{task.preview}</span><span className="sp" /><a className="btn" href={asUrl(task.preview)} target="_blank" rel="noreferrer"><Icon n="link" />Open preview</a></div>
            {detail?.shots.length ? <>
              <div className="shots">{detail.shots.map(s => <figure key={s.url}><img src={s.url} alt={`${s.label} screenshot`} loading="lazy" /><figcaption>{s.label}</figcaption></figure>)}</div>
              <p className="more-hint flush">Screenshots taken by {qa} on the preview deployment.</p>
            </> : <p className="more-hint flush">{qa} adds before and after screenshots once it has checked the preview.</p>}
          </div>
        )}
        {tab === 'score' && (
          <ul className="score">
            {task.criteria.map((c, k) => (
              <li key={k}>
                <Icon n={c.met ? 'check' : c.met === false ? 'x' : 'clock'} className={c.met ? 'ok' : c.met === false ? 'bad' : 'wait'} />
                <div><div>{c.text}</div><div className="ev">{c.met ? c.evidence : c.met === false ? c.evidence || 'Not met.' : `Waiting for ${qa}.`}</div></div>
              </li>
            ))}
            {!task.criteria.length && <li className="none">No acceptance criteria on this task.</li>}
          </ul>
        )}
      </div>
    </section>
  );
}
