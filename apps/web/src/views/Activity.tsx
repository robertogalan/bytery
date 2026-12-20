import { memo, useMemo, useState } from 'react';
import type { ByteryEvent, EventKind, Who } from '../core.ts';
import { useList, useStore } from '../store.ts';
import { VERB, count, cx, feedTime, rendered, whoName } from '../lib.ts';
import { useFresh, useWindow } from '../components/hooks.ts';
import { Avatar, Empty, Icon, PageHead, useAgents } from '../components/ui.tsx';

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

export const Activity = memo(function Activity() {
  rendered('Activity');
  const events = useList('events'), projects = useList('projects'), agents = useList('agents');
  const verbosity = useStore(s => s.verbosity);
  const [f, setF] = useState({ p: '', who: '', kind: '' });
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
  const filtered = f.p || f.who || f.kind;
  const sel = (key: keyof typeof f, label: string, opts: [string, string][]) => (
    <select className="input" aria-label={label} value={f[key]} onChange={e => setF({ ...f, [key]: e.target.value })}>
      <option value="">{label}</option>{opts.map(([v, l]) => <option value={v} key={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="page mid">
      <PageHead title="Activity">Everything the crew did, newest first. The level in the top bar sets how much each agent shows; pick a kind to see only that.</PageHead>
      <div className="filters" role="group" aria-label="Filters">
        {sel('p', 'All projects', projects.map(p => [p.id, p.name]))}
        {sel('who', 'Everyone', [...agents.map(a => [a.id, a.role] as [string, string]), ['guard', 'Guardrails'], ['you', 'You']])}
        {sel('kind', `Every kind, ${VERB[verbosity].toLowerCase()}`, KINDS)}
        {filtered && <button type="button" className="link" onClick={() => setF({ p: '', who: '', kind: '' })}>Clear filters</button>}
      </div>
      {shown.length ? (
        <ul className="rows feed" aria-label="Events">{shown.map(e => <FeedRow key={e.id} e={e} fresh={fresh(String(e.id))} />)}</ul>
      ) : <Empty panel title={events.length ? 'No events match these filters.' : 'Nothing has happened yet.'}>{events.length ? 'Clear a filter or raise the level to see more.' : 'Every handoff, verdict, guardrail trigger and deploy is logged here.'}</Empty>}
      {hidden > 0 && <p className="more-hint flush center"><button type="button" onClick={more}>Show {count(Math.min(300, hidden), 'older event')}</button> ({hidden} more)</p>}
    </div>
  );
});
