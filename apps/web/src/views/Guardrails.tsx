import { useMemo } from 'react';
import { api } from '../api.ts';
import { toast, useList } from '../store.ts';
import { when } from '../lib.ts';
import { Empty, Switch, Tick } from '../components/ui.tsx';
import { FeedRow } from './Activity.tsx';

/** Share of triggers that led to a fix instead of a dismissal. */
function Acted({ fired, acted }: { fired: number; acted: number }) {
  if (!fired) return <span className="faint">n/a</span>;
  const v = Math.round(acted / fired * 100);
  return <span className={`mono ${v >= 80 ? 'ok-text' : v >= 50 ? 'warn-text' : 'bad-text'}`}>{v}%</span>;
}

export function Guardrails() {
  const guardrails = useList('guardrails'), projects = useList('projects'), events = useList('events');
  const fired = guardrails.reduce((n, g) => n + g.fired, 0), acted = guardrails.reduce((n, g) => n + g.acted, 0);
  const inCode = guardrails.filter(g => g.layer === 'Hook' || g.layer === 'Runner').length;
  const criteria = projects.flatMap(p => p.criteria.map(c => ({ ...c, project: p.name })));
  const triggers = useMemo(() => events.filter(e => e.kind === 'guardrail').slice(-30).reverse(), [events]);
  return (
    <div className="page">
      <h1 tabIndex={-1}>Guardrails</h1>
      <p className="sub">Agents run with permissions skipped, so safety is enforced here, in code, outside the model. Nothing on this page is a prompt.</p>
      <div className="facts">
        <div><b><Tick v={fired} /></b><span>actions blocked so far</span></div>
        <div><b><Tick v={guardrails.filter(g => g.on).length} /> of {guardrails.length}</b><span>guardrails on</span></div>
        <div><b>{inCode}</b><span>enforced in code, before any model</span></div>
        <div><b>{fired ? `${Math.round(acted / fired * 100)}%` : 'n/a'}</b><span>of triggers led to a fix</span></div>
      </div>
      <h2 className="sec">All guardrails</h2>
      {guardrails.length ? (
        <div className="tscroll"><div className="rows w820">
          <div className="row head grow"><span>Guardrail</span><span>Layer</span><span>Blocks</span><span>Fired</span><span title="Share of triggers that led to a fix instead of being dismissed">Acted on</span><span>Last</span><span>On</span></div>
          {guardrails.map(g => (
            <div className="row grow" key={g.id}>
              <b>{g.name}</b><span><span className="chip">{g.layer}</span></span><span className="muted">{g.blocks}</span>
              <span className="mono"><Tick v={g.fired} /></span><Acted fired={g.fired} acted={g.acted} /><span className="muted small">{when(g.lastTs)}</span>
              <Switch on={g.on} label={g.name} onChange={on => void api.setGuardrail(g.id, on).then(ok => ok && toast(`${g.name} turned ${on ? 'on' : 'off'}`))} />
            </div>
          ))}
        </div></div>
      ) : <div className="panel"><Empty title="The server sent no guardrails.">That should never happen. Check the server log before running anything.</Empty></div>}

      <h2 className="sec">Your review criteria</h2>
      <p className="note wide">Plain-language rules from each project's settings. "Acted on" shows which ones earn their place: a rule whose findings keep getting dismissed is noise.</p>
      {criteria.length ? (
        <div className="tscroll"><div className="rows w820">
          {criteria.map(c => (
            <div className="row grow" key={c.project + c.id}><span className="span3">{c.text}</span><span className="mono">{c.hits}</span><Acted fired={c.hits} acted={c.fixed} /><span className="muted small">{c.project}</span><span /></div>
          ))}
        </div></div>
      ) : <div className="panel"><Empty title="No review criteria yet.">Add rules like "money math uses integer cents" in a project's settings.</Empty></div>}

      <h2 className="sec">Recent triggers</h2>
      {triggers.length
        ? <ul className="rows feed">{triggers.map(e => <FeedRow key={e.id} e={e} />)}</ul>
        : <div className="panel"><Empty title="Nothing has been blocked recently.">A trigger shows up here, on the graph node where it happened and in the Activity feed.</Empty></div>}
    </div>
  );
}
