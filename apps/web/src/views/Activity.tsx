import { useMemo, useState } from 'react';
import type { ByteryEvent, EventKind, Who } from '../core.ts';
import { useList } from '../store.ts';
import { cx, feedTime, whoName } from '../lib.ts';
import { useFresh, useWindow } from '../components/hooks.ts';
import { Avatar, Empty, Icon, useAgents } from '../components/ui.tsx';

const KINDS: [EventKind, string][] = [['handoff', 'Handoffs'], ['verdict', 'Verdicts'], ['gate', 'Gates'], ['guardrail', 'Guardrails'], ['question', 'Questions'], ['deploy', 'Deploys'], ['user', 'Yours'], ['line', 'Agent lines'], ['tool', 'Tool calls'], ['system', 'System']];

export function WhoIcon({ who }: { who: Who }) {
  if (who === 'guard') return <span className="gi guard"><Icon n="shield" /></span>;
  if (who === 'you') return <span className="gi you">You</span>;
  if (who === 'system') return <span className="gi"><Icon n="bolt" /></span>;
  return <Avatar id={who} size={26} />;
}

export function FeedRow({ e, fresh }: { e: ByteryEvent; fresh?: boolean }) {
  const ag = useAgents();
  return (
    <li className={cx(fresh && 'enter')}>
      <span className="mono faint">{feedTime(e.ts)}</span><WhoIcon who={e.who} />
      <span><span className="who">{whoName(e.who, ag)}</span> <span className={e.kind === 'guardrail' ? undefined : 'muted'}>{e.text}</span></span>
      {e.taskId ? <a className="chip mono" href={`#/run/${e.taskId}`}>{e.taskId}</a> : <span />}
    </li>
  );
}

export function Activity() {
  const events = useList('events'), projects = useList('projects'), agents = useList('agents');
  const [f, setF] = useState({ p: '', who: '', kind: '' });
  const list = useMemo(() => {
    const out: ByteryEvent[] = [];
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if ((!f.p || e.projectId === f.p) && (!f.who || e.who === f.who) && (f.kind ? e.kind === f.kind : e.lvl === 1)) out.push(e);
    }
    return out;
  }, [events, f]);
  const { shown, hidden, more } = useWindow(list, 'start');
  const fresh = useFresh(shown.map(e => String(e.id)));
  const sel = (key: keyof typeof f, label: string, opts: [string, string][]) => (
    <select className="input" aria-label={label} value={f[key]} onChange={e => setF({ ...f, [key]: e.target.value })}>
      <option value="">{label}</option>{opts.map(([v, l]) => <option value={v} key={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="page mid">
      <h1 tabIndex={-1}>Activity</h1>
      <p className="sub">Everything the crew did, newest first. One line per event. Pick a kind to see tool calls and agent lines too.</p>
      <div className="filters">
        {sel('p', 'All projects', projects.map(p => [p.id, p.name]))}
        {sel('who', 'Everyone', [...agents.map(a => [a.id, a.name] as [string, string]), ['guard', 'Guardrails'], ['you', 'You']])}
        {sel('kind', 'Headline events', KINDS)}
      </div>
      {shown.length ? (
        <ul className="rows feed">{shown.map(e => <FeedRow key={e.id} e={e} fresh={fresh(String(e.id))} />)}</ul>
      ) : (
        <div className="panel"><Empty title={events.length ? 'No events match these filters.' : 'Nothing has happened yet.'}>{events.length ? 'Clear a filter to see more.' : 'Every handoff, verdict, guardrail trigger and deploy is logged here.'}</Empty></div>
      )}
      {hidden > 0 && <p className="more-hint flush center"><button type="button" onClick={more}>Show 300 older events</button> ({hidden} more)</p>}
    </div>
  );
}
