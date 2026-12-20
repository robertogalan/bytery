/** The pipeline as a live graph: eight line nodes, the support crew above, edges drawn from measured positions. */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { STAGES, SUPPORT } from '../core.ts';
import type { AgentId, StageId, Step, Task } from '../core.ts';
import { asking, count, cx, fmtSecs, reducedMotion, rendered, roleOf, statusOf } from '../lib.ts';
import { Avatar, Icon, StatusChip, Tick, arrows, useAgents } from './ui.tsx';

interface Geo {
  edges: { d: string; arrow: string; cls: string }[];
  loop: { d: string; arrow: string; x: number; y: number } | null;
  consult: string | null;
  /** Where the handoff dot travels: from the machine that finished to the one that starts. x1, y1, x2, y2. */
  travel: number[] | null;
  /** The way back to the Builder when a round restarts: the dashed path, and the dot's x1, y1, x2, y2 and the y it runs along. */
  back: { d: string; at: number[] } | null;
}
interface Box { l: number; r: number; t: number; b: number; cx: number; cy: number }
interface Props {
  task: Task; steps: Step[]; round: number; sel: AgentId; onSel: (s: AgentId) => void;
  /** Why the next round started, shown on the loop-back edge. Empty when this round did not loop back. */
  loopLabel: string;
  /** Where the previous round stopped, so a restart can show the work going back to the Builder. */
  cameFrom: StageId | null;
  /** True while the screen follows the run. Handoffs only animate then, not when you browse old rounds. */
  live: boolean;
}

export const Graph = memo(function Graph({ task, steps, round, sel, onSel, loopLabel, cameFrom, live }: Props) {
  rendered('Graph');
  const ag = useAgents();
  const wrap = useRef<HTMLDivElement>(null), graph = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geo | null>(null);
  const status = STAGES.map(s => statusOf(task, steps, round, s));
  const running = STAGES.find((_, k) => status[k] === 'running') ?? null;
  const failed = STAGES.find((_, k) => status[k] === 'fail') ?? null;
  const key = status.join() + loopLabel;

  // Measure after layout, redraw on resize. Reads are batched in one frame; offsets ignore transforms.
  useLayoutEffect(() => {
    const g = graph.current!;
    let raf = 0;
    const box = (el: HTMLElement): Box => {
      let x = 0, y = 0;
      for (let n: HTMLElement | null = el; n && n !== g; n = n.offsetParent as HTMLElement | null) { x += n.offsetLeft; y += n.offsetTop; }
      return { l: x, r: x + el.offsetWidth, t: y, b: y + el.offsetHeight, cx: x + el.offsetWidth / 2, cy: y + el.offsetHeight / 2 };
    };
    const loopPath = (f: Box, b: Box) => {
      const y = Math.max(f.b, b.b) + 34;
      return { y, d: `M${f.cx} ${f.b + 3} V${y - 8} Q${f.cx} ${y} ${f.cx - 8} ${y} H${b.cx + 8} Q${b.cx} ${y} ${b.cx} ${y - 8} V${b.b + 4}` };
    };
    const measure = () => {
      const nodes = [...g.querySelectorAll<HTMLElement>('.node')], boxes = new Map(nodes.map(n => [n.dataset.stage!, box(n)]));
      const line = nodes.filter(n => !n.classList.contains('skip'));
      const out: Geo = { edges: [], loop: null, consult: null, travel: null, back: null };
      // Edges run at the height of the machines, so a handoff reads as one machine passing work to the next.
      const y = (n: HTMLElement) => box(n.querySelector<HTMLElement>('.av') ?? n).cy;
      for (let k = 0; k < line.length - 1; k++) {
        const a = boxes.get(line[k]!.dataset.stage!)!, b = boxes.get(line[k + 1]!.dataset.stage!)!, to = line[k + 1]!.classList;
        const cls = to.contains('running') ? 'live' : to.contains('pass') || to.contains('fail') || to.contains('prev') ? 'done' : '';
        const x1 = a.r + 3, x2 = b.l - 3, ya = y(line[k]!), yb = y(line[k + 1]!);
        out.edges.push({ d: `M${x1} ${ya} L${x2} ${yb}`, cls, arrow: `M${x2 - 5} ${yb - 4} L${x2} ${yb} L${x2 - 5} ${yb + 4}` });
        if (cls === 'live') out.travel = [a.cx, ya, b.cx, yb];
      }
      const b = boxes.get('builder'), f = failed && boxes.get(failed), c = cameFrom && boxes.get(cameFrom);
      if (f && b && loopLabel) {
        const p = loopPath(f, b);
        out.loop = { d: p.d, arrow: `M${b.cx - 4} ${b.b + 9} L${b.cx} ${b.b + 4} L${b.cx + 4} ${b.b + 9}`, x: (f.cx + b.cx) / 2, y: p.y + 17 };
      }
      if (c && b && c !== b) { const p = loopPath(c, b); out.back = { d: p.d, at: [c.cx, c.b, b.cx, b.b, p.y] }; }
      const chief = g.querySelector<HTMLElement>('.pill[data-id=chief]'), n = running && boxes.get(running);
      if (chief && n) { const cb = box(chief); out.consult = `M${cb.cx} ${cb.b + 2} C${cb.cx} ${cb.b + 22} ${n.cx} ${n.t - 22} ${n.cx} ${n.t - 3}`; }
      setGeo(out);
    };
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); };
    measure();
    const ro = new ResizeObserver(schedule);
    ro.observe(g);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [key, running, failed, cameFrom, loopLabel]);

  // A handoff plays when the working stage changes while you watch, never on the first paint or when browsing rounds.
  const seen = useRef({ round, running });
  const [hop, setHop] = useState<{ k: string; back: boolean } | null>(null);
  useEffect(() => {
    const p = seen.current;
    seen.current = { round, running };
    if (live && running && (p.round !== round || p.running !== running)) setHop({ k: `${round}:${running}`, back: round > p.round });
  }, [round, running, live]);

  // On a phone the graph scrolls sideways: keep the working node in view.
  useEffect(() => {
    const w = wrap.current, n = running && graph.current?.querySelector<HTMLElement>(`.node[data-stage=${running}]`);
    if (!w || !n || w.scrollWidth <= w.clientWidth) return;
    w.scrollTo({ left: n.offsetLeft + n.offsetWidth / 2 - w.clientWidth / 2, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [running, round]);

  // The dot moves on transform only: its start, end and (for the way back) the lane it runs along are CSS variables.
  const at = hop && geo ? (hop.back ? geo.back?.at : geo.travel) : null;
  const dot = at && Object.fromEntries(['--x1', '--y1', '--x2', '--y2', '--y'].map((k, i) => [k, `${at[i] ?? 0}px`]));
  return (
    <div className="graph-wrap" ref={wrap}>
      <div className="graph" ref={graph} role="group" aria-label={`Pipeline, round ${round}`}>
        <svg className="edges" aria-hidden="true">
          {geo?.edges.map((e, k) => <g key={k}><path className={e.cls} d={e.d} /><path className={cx('arrow', e.cls)} d={e.arrow} /></g>)}
          {geo?.loop && <g className="loopback"><path className="loop" d={geo.loop.d} /><path className="loop arrow" d={geo.loop.arrow} /><text x={geo.loop.x} y={geo.loop.y} textAnchor="middle">{loopLabel}</text></g>}
          {hop?.back && geo?.back && <path className="loop ghost" key={hop.k} d={geo.back.d} />}
          {geo?.consult && <path className="consult" d={geo.consult} />}
        </svg>
        <div className="support" role="group" aria-label="Support crew">
          {SUPPORT.map(s => {
            const a = ag[s], on = s === 'chief' || task.support.includes(s);
            return (
              <button type="button" key={s} className={cx('pill', !on && 'idle')} data-id={s} aria-pressed={sel === s} aria-label={`${a?.role ?? s}, ${a?.name ?? ''}${on ? '' : ', not needed on this task'}`} onClick={() => onSel(s)}>
                <Avatar id={s} size={28} /><span><span className="nm">{a?.role ?? s}</span><span className="rl">{a?.name}</span></span>
              </button>
            );
          })}
        </div>
        <div className="graph-row" role="group" aria-label="Stages" onKeyDown={e => arrows(e, '.node')}>
          {STAGES.map((s, k) => {
            const st = status[k]!, step = steps.find(x => x.round === round && x.stage === s), a = ag[s];
            const done = st === 'pass' || st === 'fail', asks = asking(task, s, st);
            return (
              <button type="button" key={s} className={cx('node', st, asks && 'asks')} data-stage={s} aria-pressed={sel === s} aria-label={`${roleOf(a, s)}, ${a?.name ?? s}, ${st === 'prev' ? 'done in round 1' : st === 'skip' ? 'not in this preset' : asks ? 'waiting for your answer' : st}`} onClick={() => onSel(s)}>
                <Avatar id={s} size={40} />
                <span className="nm">{roleOf(a, s)}</span><span className="rl">{a?.name}</span>
                <span className="st">{asks ? <span className="chip warn">Asked you</span> : <StatusChip st={st} />}</span>
                <span className="tn">{step && done ? <Tick v={step.turns ? count(step.turns, 'turn') : fmtSecs(step.secs)} /> : ''}</span>
                {step?.guard && <span className="shield" title="A guardrail fired here"><Icon n="shield" /></span>}
              </button>
            );
          })}
        </div>
        {dot && <i className={cx('handoff', hop!.back && 'back')} key={hop!.k} style={dot} aria-hidden="true" />}
      </div>
    </div>
  );
});
