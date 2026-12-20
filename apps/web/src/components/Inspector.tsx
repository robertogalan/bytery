/** What one agent did on a task: a stage's lines for one round, or a support agent's lines for the whole task, plus diff, output, review, guide, preview and scorecard. */
import { memo, useMemo, useRef } from 'react';
import type { AgentId, ByteryEvent, Project, Step, Task, TaskDetail } from '../core.ts';
import { set, useStore } from '../store.ts';
import { VERB, asUrl, count, cx, fmtSecs, isSupport, rendered, roleOf, statusOf } from '../lib.ts';
import { useFresh, useSlider, useWindow } from './hooks.ts';
import { Avatar, Btn, Icon, Skeleton, StatusChip, arrows, useAgents } from './ui.tsx';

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
      {hidden > 0 && <p className="more-hint"><button type="button" onClick={more}>Show {count(Math.min(600, hidden), 'more line')}</button> ({hidden} hidden)</p>}
    </div>
  );
}

interface Props {
  task: Task; project: Project | undefined; detail: TaskDetail | undefined; steps: Step[]; events: ByteryEvent[]; round: number;
  /** A line stage, or a support agent. */
  sel: AgentId;
  want: Tab; setWant: (t: Tab) => void;
  /** True until the task's stored transcript has arrived. */
  loading: boolean;
}

export const Inspector = memo(function Inspector({ task, project, detail, steps, events, round, sel, want, setWant, loading }: Props) {
  rendered('Inspector');
  const ag = useAgents(), a = ag[sel], name = a?.role ?? sel;
  const verbosity = useStore(s => s.verbosity);
  const support = isSupport(sel), worked = sel === 'chief' || (task.support as string[]).includes(sel);
  const stage = support ? undefined : sel as Step['stage'];
  const step = stage && steps.find(s => s.round === round && s.stage === stage);
  const st = stage ? statusOf(task, steps, round, stage) : null;

  // A stage shows its own round. A support agent shows everything it wrote on the task, and is left out of the stage it helped.
  const mine = useMemo(() => events.filter(e => support ? e.who === sel : e.round === round && e.stage === sel && !isSupport(e.who)), [events, round, sel, support]);
  const level = useMemo(() => mine.filter(e => e.lvl <= verbosity), [mine, verbosity]);
  const { shown, hidden: earlier, more } = useWindow(level, 'end');
  const hiddenByLevel = mine.length - level.length;
  const fresh = useFresh(shown.map(e => String(e.id)));

  const tabs: [Tab, string][] = [['lines', VERB[verbosity]]];
  if (sel === 'builder' && detail?.diff) tabs.push(['diff', 'Diff']);
  if (step?.output) tabs.push(['output', 'Output']);
  if (sel === 'reviewer' && detail?.findings) tabs.push(['review', 'Review']);
  if (!support) {
    if (detail?.guide) tabs.push(['guide', 'Guide']);
    if (task.preview) tabs.push(['preview', 'Preview']);
    tabs.push(['score', 'Scorecard']);
  }
  const tab = tabs.some(([k]) => k === want) ? want : 'lines';
  const tabsRef = useRef<HTMLDivElement>(null);
  useSlider(tabsRef, tab + tabs.length + verbosity);

  const qa = ag.qa?.role ?? 'QA';
  const nothing = loading ? '' : support ? (worked ? `${name} has written nothing on this task yet.` : `${name} was not needed on this task.`)
    : st === 'running' ? 'Working on it.' : st === 'skip' ? `${name} is not part of this preset.` : st === 'prev' ? `${name} finished in round 1. Nothing to redo.` : hiddenByLevel ? 'Nothing at this level.' : task.needs && task.at === sel && (task.state === 'Inbox' || task.state === 'Blocked') ? `${name} asked you a question and waits for the answer.` : `Nothing yet. ${name} has not started.`;
  return (
    <section className="panel" aria-label={`Inspector: ${name}`}>
      <div className="insp-head">
        <Avatar id={sel} size={28} /><span className="who">{name}</span><span className="muted">{a?.name}</span><span className="sp" />
        {step && (st === 'pass' || st === 'fail') && <span className="mono faint">{step.turns ? `${count(step.turns, 'turn')}, ` : ''}{fmtSecs(step.secs)}</span>}
        {sel === 'chief' && <Btn icon="chat" onClick={() => set({ chat: true })}>Open the chat</Btn>}
        {st ? <StatusChip st={st} /> : <span className={cx('chip', worked && 'ok')}>{worked ? 'Worked on this task' : 'Not needed'}</span>}
      </div>
      <div className="itabs" role="tablist" aria-label="What to show" ref={tabsRef} onKeyDown={e => arrows(e, '[role=tab]')}>
        {tabs.map(([k, l]) => <button type="button" role="tab" id={`tab-${k}`} key={k} aria-selected={tab === k} aria-controls="insp-pane" tabIndex={tab === k ? 0 : -1} onClick={() => setWant(k)}>{l}</button>)}
      </div>
      <div className="tabpane" key={tab + sel} role="tabpanel" id="insp-pane" aria-labelledby={`tab-${tab}`} tabIndex={0}>
        {tab === 'lines' && <>
          {earlier > 0 && <p className="more-hint top"><button type="button" onClick={more}>Show {count(Math.min(300, earlier), 'earlier line')}</button> ({earlier} hidden)</p>}
          {loading && !shown.length ? <Skeleton label="Loading the transcript" /> : (
            <ul className="lines">
              {step?.guard && !shown.some(e => e.kind === 'guardrail') && <li className="guard"><Icon n="shield" /><span>{step.guard}</span></li>}
              {shown.map(e => (
                <li key={e.id} className={cx(e.kind === 'guardrail' ? 'guard' : `l${e.lvl}`, fresh(String(e.id)) && 'enter')}>
                  {e.kind === 'guardrail' ? <Icon n="shield" /> : e.tool ? <span className="tool">{e.tool}</span> : support && e.round ? <span className="tool">v{e.round}</span> : null}<span>{e.text}</span>
                </li>
              ))}
              {!shown.length && !step?.guard && <li className="l2">{nothing}</li>}
            </ul>
          )}
          {hiddenByLevel > 0 && verbosity < 3 && <p className="more-hint">{count(hiddenByLevel, 'more line')} hidden at this level. <button type="button" onClick={() => set({ verbosity: (verbosity + 1) as 2 | 3 })}>Show {VERB[verbosity + 1]!.toLowerCase()}</button></p>}
        </>}
        {tab === 'diff' && detail?.diff && <Diff text={detail.diff} />}
        {tab === 'output' && <pre className="code">{step?.output}</pre>}
        {tab === 'review' && detail?.findings && (
          <div className="findings">
            {detail.findings.map(g => (
              <div key={g.group}>
                <h4>{g.group}<span className="n">{g.items.length}</span></h4>
                {g.items.length ? <ul>{g.items.map((f, k) => <li key={k}><span>{f.text}</span><span className="mono c faint">{f.file}</span></li>)}</ul> : <p className="faint">None found.</p>}
              </div>
            ))}
            <p className="more-hint flush">Checked against the intent, {count(task.criteria.length, 'acceptance criterion', 'acceptance criteria')}, {count(project?.criteria.length ?? 0, 'review criterion', 'review criteria')} and the decisions log.</p>
          </div>
        )}
        {tab === 'guide' && detail?.guide && (
          <div className="guide">
            <p className="why">{detail.guide.why}</p>
            <ol>{detail.guide.steps.map((s, k) => <li key={k}><span className="k">{k + 1}</span><div><b>{s.title}</b><p>{s.why}</p><div className="files">{s.files.map(f => <span className="mono c" key={f}>{f}</span>)}</div></div></li>)}</ol>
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
});
