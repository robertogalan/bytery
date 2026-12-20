/** The pipeline as a live graph: eight line nodes, the support crew above, edges drawn from measured positions. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { STAGES, SUPPORT } from '../core.ts';
import type { StageId, Step, Task } from '../core.ts';
import { set, toast } from '../store.ts';
import { cx, fmtSecs, roleOf, statusOf } from '../lib.ts';
import { Avatar, Icon, StatusChip, Tick, useAgents } from './ui.tsx';

interface Geo {
  edges: { d: string; arrow: string; cls: string }[];
  loop: { d: string; arrow: string; x: number; y: number } | null;
  consult: string | null;
  /** The arc the handoff dot travels: from the previous node into the running one. */
  travel: string | null;
}
interface Box { l: number; r: number; t: number; b: number; cx: number; cy: number }

export function Graph({ task, steps, round, sel, onSel, loopLabel }: { task: Task; steps: Step[]; round: number; sel: StageId; onSel: (s: StageId) => void; loopLabel: string }) {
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
    const measure = () => {
      const nodes = [...g.querySelectorAll<HTMLElement>('.node')], boxes = new Map(nodes.map(n => [n.dataset.stage!, box(n)]));
      const live = nodes.filter(n => !n.classList.contains('skip'));
      const out: Geo = { edges: [], loop: null, consult: null, travel: null };
      for (let k = 0; k < live.length - 1; k++) {
        const a = boxes.get(live[k]!.dataset.stage!)!, b = boxes.get(live[k + 1]!.dataset.stage!)!, to = live[k + 1]!.classList;
        const cls = to.contains('running') ? 'live' : to.contains('pass') || to.contains('fail') || to.contains('prev') ? 'done' : '';
        const x1 = a.r + 3, x2 = b.l - 3, d = `M${x1} ${a.cy} L${x2} ${b.cy}`;
        out.edges.push({ d, cls, arrow: `M${x2 - 5} ${b.cy - 4} L${x2} ${b.cy} L${x2 - 5} ${b.cy + 4}` });
        // The handoff hops over the gap, from the node that finished to the one that starts.
        if (cls === 'live') out.travel = `M${a.cx} ${a.t - 3} C${a.cx} ${a.t - 28} ${b.cx} ${b.t - 28} ${b.cx} ${b.t - 4}`;
      }
      const f = failed && boxes.get(failed), b = boxes.get('builder');
      if (f && b && loopLabel) {
        const y = Math.max(f.b, b.b) + 34;
        out.loop = { d: `M${f.cx} ${f.b + 3} V${y - 8} Q${f.cx} ${y} ${f.cx - 8} ${y} H${b.cx + 8} Q${b.cx} ${y} ${b.cx} ${y - 8} V${b.b + 4}`, arrow: `M${b.cx - 4} ${b.b + 9} L${b.cx} ${b.b + 4} L${b.cx + 4} ${b.b + 9}`, x: (f.cx + b.cx) / 2, y: y + 17 };
      }
      const chief = g.querySelector<HTMLElement>('.pill[data-id=chief]'), n = running && boxes.get(running);
      if (chief && n) { const c = box(chief); out.consult = `M${c.cx} ${c.b + 2} C${c.cx} ${c.b + 22} ${n.cx} ${n.t - 22} ${n.cx} ${n.t - 3}`; }
      setGeo(out);
    };
    const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); };
    measure();
    const ro = new ResizeObserver(schedule);
    ro.observe(g);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [key, running, failed, loopLabel]);

  // On a phone the graph scrolls sideways: keep the working node in view.
  useEffect(() => {
    const w = wrap.current, n = running && graph.current?.querySelector<HTMLElement>(`.node[data-stage=${running}]`);
    if (!w || !n || w.scrollWidth <= w.clientWidth) return;
    w.scrollTo({ left: n.offsetLeft + n.offsetWidth / 2 - w.clientWidth / 2, behavior: 'smooth' });
  }, [running, round]);

  return (
    <div className="graph-wrap" ref={wrap}>
      <div className="graph" ref={graph}>
        <svg className="edges" aria-hidden="true">
          {geo?.edges.map((e, k) => <g key={k}><path className={e.cls} d={e.d} /><path className={cx('arrow', e.cls)} d={e.arrow} /></g>)}
          {geo?.loop && <g className="loopback"><path className="loop" d={geo.loop.d} /><path className="loop arrow" d={geo.loop.arrow} /><text x={geo.loop.x} y={geo.loop.y} textAnchor="middle">{loopLabel}</text></g>}
          {geo?.consult && <path className="consult" d={geo.consult} />}
        </svg>
        {geo?.travel && <i className="handoff" key={`${round}:${running}`} style={{ offsetPath: `path("${geo.travel}")` }} aria-hidden="true" />}
        <div className="support" aria-label="Support crew">
          {SUPPORT.map(s => {
            const a = ag[s], on = s === 'chief' || task.support.includes(s);
            return (
              <button type="button" key={s} className={cx('pill', !on && 'idle')} data-id={s} aria-label={`${a?.name ?? s}, ${a?.role ?? ''}`}
                onClick={() => s === 'chief' ? set({ chat: true }) : toast(`${a?.name ?? s} ${on ? 'worked on this task' : 'was not needed on this task'}`)}>
                <Avatar id={s} size={28} /><span><span className="nm">{a?.name ?? s}</span><span className="rl">{a?.role}</span></span>
              </button>
            );
          })}
        </div>
        <div className="graph-row">
          {STAGES.map((s, k) => {
            const st = status[k]!, step = steps.find(x => x.round === round && x.stage === s), a = ag[s];
            const done = st === 'pass' || st === 'fail';
            return (
              <button type="button" key={s} className={cx('node', st)} data-stage={s} aria-pressed={sel === s} aria-label={`${a?.name ?? s}, ${roleOf(a, s)}, ${st === 'prev' ? 'done in round 1' : st}`} onClick={() => onSel(s)}>
                <Avatar id={s} size={40} />
                <span className="nm">{a?.name ?? s}</span><span className="rl">{roleOf(a, s)}</span>
                <span className="st"><StatusChip st={st} /></span>
                <span className="tn">{step && done ? <Tick v={step.turns ? `${step.turns} turns` : fmtSecs(step.secs)} /> : ''}</span>
                {step?.guard && <span className="shield" title="A guardrail fired here"><Icon n="shield" /></span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
