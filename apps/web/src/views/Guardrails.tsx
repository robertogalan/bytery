import { memo } from 'react';
import { api } from '../api.ts';
import { derive, toast, useList, useStore } from '../store.ts';
import { rendered, when } from '../lib.ts';
import { Empty, PageHead, Switch, Table, Tick } from '../components/ui.tsx';
import { FeedRow } from './Activity.tsx';

const EMPTY: never[] = [];

/** Share of triggers that led to a fix instead of a dismissal. */
function Acted({ fired, acted }: { fired: number; acted: number }) {
  if (!fired) return <span className="faint">n/a</span>;
  const v = Math.round(acted / fired * 100);
  return <span className={`mono ${v >= 80 ? 'ok-text' : v >= 50 ? 'warn-text' : 'bad-text'}`}>{v}%</span>;
}

export default memo(function Guardrails() {
  rendered('Guardrails');
  const guardrails = useList('guardrails'), projects = useList('projects');
  // Only guardrail events: an ordinary agent line does not repaint this screen.
  const triggers = useStore(s => derive('events:guardrail', s.snap?.events ?? EMPTY, l => l.filter(e => e.kind === 'guardrail').slice(-30).reverse()));
  const fired = guardrails.reduce((n, g) => n + g.fired, 0), acted = guardrails.reduce((n, g) => n + g.acted, 0);
  const inCode = guardrails.filter(g => g.layer === 'Hook' || g.layer === 'Runner').length;
  const criteria = projects.flatMap(p => p.criteria.map(c => ({ ...c, project: p.name })));
  return (
    <div className="page">
      <PageHead title="Guardrails">Agents run with permissions skipped, so safety is enforced here, in code, outside the model. Nothing on this page is a prompt.</PageHead>
      <div className="facts">
        <div><b><Tick v={fired} /></b><span>{fired === 1 ? 'action' : 'actions'} blocked so far</span></div>
        <div><b><Tick v={guardrails.filter(g => g.on).length} /> of {guardrails.length}</b><span>guardrails on</span></div>
        <div><b>{inCode}</b><span>enforced in code, before any model</span></div>
        <div><b>{fired ? `${Math.round(acted / fired * 100)}%` : 'n/a'}</b><span>of triggers led to a fix</span></div>
      </div>
      <h2 className="sec">All guardrails</h2>
      {guardrails.length ? (
        <Table min={820} cols="grow" head={['Guardrail', 'Layer', 'Blocks', 'Fired', <span title="Share of triggers that led to a fix instead of being dismissed">Acted on</span>, 'Last', 'On']}>
          {guardrails.map(g => (
            <div className="row grow" key={g.id}>
              <b>{g.name}</b><span><span className="chip">{g.layer}</span></span><span className="muted">{g.blocks}</span>
              <span className="mono"><Tick v={g.fired} /></span><Acted fired={g.fired} acted={g.acted} /><span className="muted small">{when(g.lastTs)}</span>
              <Switch on={g.on} label={g.name} onChange={on => void api.setGuardrail(g.id, on).then(ok => ok && toast(`${g.name} turned ${on ? 'on' : 'off'}`))} />
            </div>
          ))}
        </Table>
      ) : <Empty panel title="The server sent no guardrails.">That should never happen. Check the server log before running anything.</Empty>}

      <h2 className="sec">Your review criteria</h2>
      <p className="note wide">Plain-language rules from each project's settings. "Acted on" shows which ones earn their place: a rule whose findings keep getting dismissed is noise.</p>
      {criteria.length ? (
        <Table min={820} cols="grow">
          {criteria.map(c => (
            <div className="row grow" key={c.project + c.id}><span className="span3">{c.text}</span><span className="mono">{c.hits}</span><Acted fired={c.hits} acted={c.fixed} /><span className="muted small">{c.project}</span><span /></div>
          ))}
        </Table>
      ) : <Empty panel title="No review criteria yet.">Add rules like "money math uses integer cents" in a project's settings.</Empty>}

      <h2 className="sec">Recent triggers</h2>
      {triggers.length
        ? <ul className="rows feed" aria-label="Recent triggers">{triggers.map(e => <FeedRow key={e.id} e={e} />)}</ul>
        : <Empty panel title="Nothing has been blocked recently.">A trigger shows up here, on the graph node where it happened and in the Activity feed.</Empty>}
    </div>
  );
});
