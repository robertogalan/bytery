/** The small pieces every view shares: icons, avatars, buttons, switches, segmented controls, chips. */
import { useEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { STAGES, presetById } from '../core.ts';
import type { Agent, Step, Task } from '../core.ts';
import { errText } from '../api.ts';
import { toast, useList } from '../store.ts';
import { agentMap, asset, cx, statusOf, stripClass } from '../lib.ts';
import type { NodeStatus } from '../lib.ts';
import { useSlider } from './hooks.ts';

/* ---------- icons: one stroke weight, authored for the mockup ---------- */
const ICON = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
  inbox: 'M4 13l2.5-8h11L20 13v6H4zM4 13h5l1 2.5h4l1-2.5h5',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  crew: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18.5 15c1.7.8 2.7 2.5 3 5',
  shield: 'M12 3l7 3v5.5c0 4.3-2.9 7.6-7 9.5-4.1-1.9-7-5.2-7-9.5V6z',
  flask: 'M9 3h6M10 3v6l-5 9.5A1.5 1.5 0 0 0 6.3 21h11.4a1.5 1.5 0 0 0 1.3-2.5L14 9V3M7.5 15h9',
  stats: 'M5 20V10M12 20V4M19 20v-7',
  chat: 'M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4.5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 5l12 7-12 7z',
  stop: 'M6 6h12v12H6z',
  skip: 'M5 5l9 7-9 7zM18 5v14',
  retry: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5',
  back: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v4',
  ask: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 1.8M12 17v.1',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  gate: 'M4 7l1.5 1.5L8 6M4 13l1.5 1.5L8 12M4 19l1.5 1.5L8 18M11 7h9M11 13h9M11 19h9',
  deploy: 'M7 18a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5M12 20v-8M9 14.5l3-3 3 3',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.5v5M8 14.5v5',
  board: 'M4 5h4.5v14H4zM9.8 5h4.5v9H9.8zM15.5 5H20v11h-4.5z',
  link: 'M10 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4M14 4h6v6M20 4l-9 9',
  menu: 'M4 7h16M4 12h16M4 17h16',
  bolt: 'M13 3L5 13.5h6L10 21l8-10.5h-6z',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z',
  branch: 'M7 6.5v11M7 6.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM7 20.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17 9.5c0 3-3 3.5-10 4',
  doc: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5.5M13.5 11v5.5',
  plug: 'M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4',
} as const;
export type IconName = keyof typeof ICON;
export const Icon = ({ n, className }: { n: IconName; className?: string }) => (
  <svg className={cx('ico', className)} viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[n]} /></svg>
);

/* ---------- avatars: the machine's picture over a drawn keyboard in the agent's colour ---------- */
const KEYS = (
  <svg viewBox="0 0 40 40" aria-hidden="true">
    <rect x="6" y="15" width="28" height="13" rx="2.5" fill="rgba(255,255,255,.88)" />
    <g fill="rgba(0,0,0,.5)">
      <rect x="9" y="18" width="3" height="2.5" rx=".6" /><rect x="13.5" y="18" width="3" height="2.5" rx=".6" /><rect x="18" y="18" width="3" height="2.5" rx=".6" />
      <rect x="22.5" y="18" width="3" height="2.5" rx=".6" /><rect x="27" y="18" width="4" height="2.5" rx=".6" /><rect x="9" y="22.5" width="4" height="2.5" rx=".6" />
      <rect x="14.5" y="22.5" width="11" height="2.5" rx=".6" /><rect x="27" y="22.5" width="4" height="2.5" rx=".6" />
    </g>
  </svg>
);
const broken = new Set<string>();
export function useAgents(): Record<string, Agent> { return agentMap(useList('agents')); }
export function Avatar({ id, size = 28 }: { id: string; size?: number }) {
  const a = useAgents()[id];
  const [bad, setBad] = useState(broken.has(id));
  const [ready, setReady] = useState(false);
  return (
    <span className="av" style={{ width: size, height: size, background: `hsl(${a?.hue ?? 220} 40% 36%)` }} role="img" aria-label={a ? `${a.name}, ${a.machine}` : id} title={a ? `${a.name}: ${a.machine}` : id}>
      {KEYS}
      {!bad && <img src={asset(`avatars/${id}.webp`)} alt="" className={ready ? 'on' : ''} ref={el => { if (el?.complete && el.naturalWidth) setReady(true); }} onLoad={() => setReady(true)} onError={() => { broken.add(id); setBad(true); }} />}
    </span>
  );
}

/* ---------- buttons ---------- */
type BtnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & {
  variant?: 'primary' | 'ghost' | 'danger';
  icon?: IconName;
  iconOnly?: boolean;
  /** Return a promise and the button shows a spinner until it settles, then a tick, or a shake on error. */
  onClick?: (e: MouseEvent<HTMLButtonElement>) => unknown;
};
export function Btn({ variant, icon, iconOnly, onClick, children, className, disabled, type = 'button', ...rest }: BtnProps) {
  const [phase, setPhase] = useState<'idle' | 'busy' | 'ok' | 'err'>('idle');
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flash = (p: 'ok' | 'err') => { setPhase(p); timer.current = window.setTimeout(() => setPhase('idle'), p === 'ok' ? 900 : 500); };
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    const r = onClick?.(e);
    if (r instanceof Promise) {
      setPhase('busy');
      r.then(() => flash('ok'), err => { toast(errText(err), 'error'); flash('err'); });
    }
  };
  return (
    <button type={type} className={cx('btn', variant, iconOnly && 'icon', phase !== 'idle' && phase, className)} disabled={disabled || phase === 'busy'} aria-busy={phase === 'busy' || undefined} onClick={onClick ? click : undefined} {...rest}>
      {phase === 'busy' ? <span className="spin" aria-hidden="true" /> : phase === 'ok' ? <Icon n="check" className="pop" /> : icon ? <Icon n={icon} /> : null}
      {children}
    </button>
  );
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" className="switch" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />;
}

export function Seg<T extends string | number>({ value, options, onChange, label, className }: { value: T; options: readonly (readonly [T, ReactNode, string?])[]; onChange: (v: T) => void; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useSlider(ref, value);
  return (
    <div className={cx('seg', className)} role="group" aria-label={label} ref={ref}>
      {options.map(([v, l, title]) => <button type="button" key={String(v)} aria-pressed={v === value} title={title} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

/** A number that ticks when it changes. */
export const Tick = ({ v }: { v: ReactNode }) => <span className="tick" key={String(v)}>{v}</span>;

/* ---------- chips and strips ---------- */
export function StatusChip({ st }: { st: NodeStatus }) {
  switch (st) {
    case 'pass': return <span className="chip ok swap" key="pass"><Icon n="check" />Passed</span>;
    case 'fail': return <span className="chip bad swap" key="fail"><Icon n="x" />Failed</span>;
    case 'running': return <span className="chip run swap" key="running">Working</span>;
    case 'skip': return <span className="chip" key="skip">Not in preset</span>;
    case 'prev': return <span className="chip ok" key="prev">Done in v1</span>;
    default: return <span className="chip" key="pending">Waiting</span>;
  }
}
export const RiskChip = ({ t }: { t: Task }) => <span className={cx('chip', t.risk === 'High' ? 'bad' : t.risk === 'Medium' && 'warn')}>{t.risk} risk</span>;
export const DiffN = ({ t }: { t: Task }) => t.add == null ? null : <span className="diffn"><span className="a">+<Tick v={t.add} /></span> <span className="d">-<Tick v={t.del ?? 0} /></span></span>;
export const Pri = ({ p }: { p: Task['pri'] }) => <span className={`pri ${p}`} title={`${p === 'Med' ? 'Medium' : p} priority`} role="img" aria-label={`${p === 'Med' ? 'Medium' : p} priority`}><i /><i /><i /></span>;
export function PresetStrip({ id }: { id: string }) {
  const runs = id ? presetById(id).runs : STAGES;
  return <span className="preset-strip" title="Stages this preset runs">{STAGES.map(s => <i key={s} className={runs.includes(s) ? 'on' : ''} />)}</span>;
}
/** The eight-segment mini pipeline: where a task is right now. */
export function Strip({ task, steps }: { task: Task; steps: Step[] }) {
  const round = Math.max(1, task.round);
  return <span className="strip" title="Pipeline position">{STAGES.map(s => <i key={s} className={stripClass(statusOf(task, steps, round, s))} />)}</span>;
}
export const stateChip = (s: Task['state']) => s === 'Running' ? 'run' : s === 'Blocked' ? 'warn' : s === 'Done' || s === 'Review' ? 'ok' : '';

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><b>{title}</b>{children && <p>{children}</p>}</div>;
}
