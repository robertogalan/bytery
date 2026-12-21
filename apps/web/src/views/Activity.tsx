import { memo, useMemo, useState } from 'react';
import type { ByteryEvent, EventKind, Who } from '../core.ts';
import { api } from '../api.ts';
import { useRoute } from '../router.ts';
import { toast, useList, useStore } from '../store.ts';
import { VERB, count, cx, feedTime, nameOf, rendered, shortDate, whoName } from '../lib.ts';
import { useFresh, useWindow } from '../components/hooks.ts';
import { Avatar, Btn, Empty, Icon, PageHead, useAgents } from '../components/ui.tsx';

const KINDS: [EventKind, string][] = [['handoff', 'Handoffs'], ['verdict', 'Verdicts'], ['gate', 'Gates'], ['guardrail', 'Guardrails'], ['question', 'Questions'], ['deploy', 'Deploys'], ['user', 'Yours'], ['line', 'Agent lines'], ['tool', 'Tool calls'], ['system', 'System']];

function WhoIcon({ who }: { who: Who }) {
  if (who === 'guard') return <span className="gi guard"><Icon n="shield" /></span>;
  if (who === 'you') return <span className="gi you">You</span>;
  if (who === 'system') return <span className="gi"><Icon n="bolt" /></span>;
  return <Avatar id={who} size={26} />;
}

/** One event. Memoised: a new event adds a row and leaves the others alone. */
export const FeedRow = memo(function FeedRow({ e, fresh }: { e: ByteryEvent; fresh?: boolean }) {
  rendered('FeedRow');
  const ag = useAgents();
  return (
    <li className={cx(fresh && 'enter')}>
      <span className="mono faint">{feedTime(e.ts)}</span><WhoIcon who={e.who} />
      <span><span className="who">{whoName(e.who, ag)}</span> <span className={e.kind === 'guardrail' ? undefined : 'muted'}>{e.text}</span></span>
      {e.taskId ? <a className="chip mono" href={`#/run/${e.taskId}`}>{e.taskId}</a> : <span />}
    </li>
  );
});

export const Activity = memo(function Activity({ project }: { project?: string }) {
  rendered('Activity');
  const events = useList('events'), projects = useList('projects'), agents = useList('agents');
  const verbosity = useStore(s => s.verbosity);
  // /activity/decisions/<project> opens on that project's decisions log.
  const route = useRoute(), ag = useAgents(), decisions = useList('decisions');
  const [f, setF] = useState(() => route.parts[1] === 'decisions' ? { p: route.parts[2] ?? '', who: '', kind: 'decision' } : { p: project ?? '', who: '', kind: '' });
  const [text, setText] = useState('');
  const log = f.kind === 'decision';
  const decided = useMemo(() => decisions.filter(d => !f.p || d.projectId === f.p).sort((a, b) => b.ts - a.ts), [decisions, f.p]);
  const list = useMemo(() => {
    const out: ByteryEvent[] = [];
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if ((!f.p || e.projectId === f.p) && (!f.who || e.who === f.who) && (f.kind ? e.kind === f.kind : e.lvl <= verbosity)) out.push(e);
    }
    return out;
  }, [events, f, verbosity]);
  const { shown, hidden, more } = useWindow(list, 'start');
  const fresh = useFresh(shown.map(e => String(e.id)));
  const filtered = (!project && f.p) || f.who || f.kind;
  const sel = (key: keyof typeof f, label: string, opts: [string, string][]) => (
    <select className="input" aria-label={label} value={f[key]} onChange={e => setF({ ...f, [key]: e.target.value })}>
      <option value="">{label}</option>{opts.map(([v, l]) => <option value={v} key={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="page mid">
      <PageHead title={project ? `${projects.find(p => p.id === project)?.name ?? ''}: activity` : 'Activity'}>Everything the crew did, newest first. The level in the top bar sets how much each agent shows; pick a kind to see only that.</PageHead>
      <div className="filters" role="group" aria-label="Filters">
        {!project && sel('p', 'All projects', projects.map(p => [p.id, p.name]))}
        {sel('who', 'Everyone', [...agents.map(a => [a.id, a.role] as [string, string]), ['guard', 'Guardrails'], ['you', 'You']])}
        {sel('kind', `Every kind, ${VERB[verbosity].toLowerCase()}`, [...KINDS, ['decision', 'Decisions log']])}
        {filtered && <button type="button" className="link" onClick={() => setF({ p: project ?? '', who: '', kind: '' })}>Clear filters</button>}
      </div>
      {log ? <>
        <p className="note with-av"><Avatar id="scribe" size={22} />Kept by {nameOf(ag, 'scribe', 'the scribe')} after each task. Every agent reads it, and {nameOf(ag, 'reviewer', 'the reviewer')} reviews new changes against it. Retire a decision that no longer holds.</p>
        {decided.length ? (
          <ul className="rows decisions">
            {decided.map(d => <li className="row" key={d.id}><span className="mono faint">{shortDate(d.ts)}</span><span>{d.text}</span>{d.taskId ? <a className="chip mono" href={`#/run/${d.taskId}`}>{d.taskId}</a> : <span className="chip">You</span>}<Btn variant="ghost" iconOnly icon="x" aria-label={`Retire this decision: ${d.text.slice(0, 60)}`} title="Retire: the crew stops following it" onClick={() => api.removeDecision(d.id).then(() => toast('Decision retired. The crew no longer follows it.'))} /></li>)}
          </ul>
        ) : <Empty panel title="No decisions recorded yet.">They appear here after the first task ships.</Empty>}
        {f.p ? (
          <form className="add-row" onSubmit={e => e.preventDefault()}>
            <input className="input" value={text} onChange={e => setText(e.target.value)} placeholder="Record a decision yourself" aria-label="New decision" />
            <Btn icon="plus" type="submit" disabled={!text.trim()} onClick={() => api.addDecision(f.p, text.trim()).then(() => setText(''))}>Add</Btn>
          </form>
        ) : <p className="hint">Pick a project to record a decision yourself.</p>}
      </> : shown.length ? (
        <ul className="rows feed" aria-label="Events">{shown.map(e => <FeedRow key={e.id} e={e} fresh={fresh(String(e.id))} />)}</ul>
      ) : <Empty panel title={events.length ? 'No events match these filters.' : 'Nothing has happened yet.'}>{events.length ? 'Clear a filter or raise the level to see more.' : 'Every handoff, verdict, guardrail trigger and deploy is logged here.'}</Empty>}
      {!log && hidden > 0 && <p className="more-hint flush center"><button type="button" onClick={more}>Show {count(Math.min(300, hidden), 'older event')}</button> ({hidden} more)</p>}
    </div>
  );
});
