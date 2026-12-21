/** The small pieces every view shares: icons, avatars, buttons, switches, segmented controls, chips. */
import { useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, InputHTMLAttributes, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { STAGES, presetById } from '../core.ts';
import type { Agent, StageId, Task } from '../core.ts';
import { errText } from '../api.ts';
import { toast, useList, useStepsOf } from '../store.ts';
import { agentMap, asset, cx, roleOf, statusOf, stripClass } from '../lib.ts';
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
  gear: 'M12 15.2a3.2 3.2 0 100-6.4 3.2 3.2 0 000 6.4zM10.2 3h3.6l.5 2.6 1.9 1.1 2.5-.9 1.8 3.1-2 1.7v2.2l2 1.7-1.8 3.1-2.5-.9-1.9 1.1-.5 2.6h-3.6l-.5-2.6-1.9-1.1-2.5.9-1.8-3.1 2-1.7v-2.2l-2-1.7 1.8-3.1 2.5.9 1.9-1.1z',
  fold: 'M4 5h16v14H4zM9.5 5v14',
  open: 'M14 5h5v5M19 5l-8 8M11 6H5v13h13v-6',
  bell: 'M6 16V11a6 6 0 0112 0v5l1.5 2h-15zM10 20.5h4',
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
  move: 'M8 7l-4 5 4 5M16 7l4 5-4 5M4 12h16',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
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
/** `bare` leaves the label and tooltip to the parent, for avatars that sit inside something already named. */
export function Avatar({ id, size = 28, bare }: { id: string; size?: number; bare?: boolean }) {
  const a = useAgents()[id];
  const [bad, setBad] = useState(broken.has(id));
  const [ready, setReady] = useState(false);
  return (
    <span className="av" style={{ width: size, height: size, background: `hsl(${a?.hue ?? 220} 40% 36%)` }} {...(bare ? { 'aria-hidden': true } : { role: 'img', 'aria-label': a ? `${a.role}, ${a.machine}` : id, title: a ? `${a.role}: ${a.machine}` : id })}>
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

/** Arrow keys move between the items of a radio group, a tab list or a menu. With `pick` they also choose the item they land on. */
export function arrows(e: KeyboardEvent<HTMLElement>, sel: string, pick = true) {
  const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(sel)], i = items.indexOf(document.activeElement as HTMLElement);
  if (!d || i < 0) return;
  e.preventDefault();
  const next = items[(i + d + items.length) % items.length]!;
  next.focus();
  if (pick) next.click();
}
/** Keeps Tab inside `box` while a dialog or the chat has the focus. */
export function trapTab(e: KeyboardEvent<HTMLElement>, box: HTMLElement | null = e.currentTarget) {
  if (e.key !== 'Tab' || !box) return;
  const items = [...box.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex="0"]')].filter(x => x.offsetParent !== null);
  const first = items[0], last = items.at(-1);
  if (!first || !last) { e.preventDefault(); return; }
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/** One choice out of a few: a radio group with a sliding highlight. */
export function Seg<T extends string | number>({ value, options, onChange, label, className }: { value: T; options: readonly (readonly [T, ReactNode, string?])[]; onChange: (v: T) => void; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useSlider(ref, value);
  return (
    <div className={cx('seg', className)} role="radiogroup" aria-label={label} ref={ref} onKeyDown={e => arrows(e, '[role=radio]')}>
      {options.map(([v, l, title]) => <button type="button" role="radio" key={String(v)} aria-checked={v === value} tabIndex={v === value ? 0 : -1} title={title} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

/** A small menu in the top layer, so no scrolling parent clips it. Arrow keys move, Esc closes and hands the focus back. */
export function Menu({ label, icon, text, items, className }: { label: string; icon: IconName; text?: string; className?: string; items: { label: string; onPick: () => void }[] }) {
  const id = useId(), pop = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  const opened = () => {
    const p = pop.current, r = btn.current?.getBoundingClientRect();
    if (!p || !r || !p.matches(':popover-open')) return;
    p.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - p.offsetHeight - 8))}px`;
    p.style.left = `${Math.max(8, Math.min(r.left, innerWidth - p.offsetWidth - 8))}px`;
    p.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  };
  return <>
    <button ref={btn} type="button" className={cx('btn', !text && 'ghost icon', className)} aria-label={label} title={text ? undefined : label} aria-haspopup="menu" popoverTarget={id}><Icon n={icon} />{text}</button>
    <div ref={pop} id={id} popover="auto" role="menu" aria-label={label} className="menu" onToggle={opened} onKeyDown={e => arrows(e, '[role=menuitem]', false)}>
      {items.map(i => <button type="button" role="menuitem" key={i.label} onClick={() => { pop.current?.hidePopover(); i.onPick(); }}>{i.label}</button>)}
    </div>
  </>;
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
export const RiskChip = ({ t }: { t: Task }) => <span className={cx('chip', t.risk === 'High' ? 'bad' : t.risk === 'Medium' && 'warn')} data-tip={t.riskWhy ?? 'A first guess from the words of the task. It is rated again from the code once the Builder has written it.'} tabIndex={0}>{t.risk} risk</span>;
export const DiffN = ({ t }: { t: Task }) => t.add == null ? null : <span className="diffn"><span className="a">+<Tick v={t.add} /></span> <span className="d">-<Tick v={t.del ?? 0} /></span></span>;
export const Pri = ({ p }: { p: Task['pri'] }) => <span className={`pri ${p}`} title={`${p === 'Med' ? 'Medium' : p} priority`} role="img" aria-label={`${p === 'Med' ? 'Medium' : p} priority`}><i /><i /><i /></span>;
const DOES: Record<StageId, string> = {
  planner: 'Turns what you wrote into tasks with a clear finish line.', builder: 'Writes the code.', gates: 'Runs the project\'s own checks.', security: 'Looks for unsafe code.',
  tester: 'Runs the tests and writes the missing ones.', reviewer: 'Reads the change against what you asked for.', shipper: 'Opens the pull request and deploys.', qa: 'Checks the result against every finish line.',
};
const DOT_WORD: Record<string, string> = { done: 'Done.', now: 'Working now.', fail: 'Failed.', skip: 'Not needed here.', on: '', '': 'Waiting.' };
/** The pipeline as eight small round avatars. Each one says who it is, what it does and where it stands. */
function Dots({ label, cls }: { label: string; cls: (s: StageId) => string }) {
  const ag = useAgents();
  return (
    <span className="strip" role="group" aria-label={label}>
      {STAGES.map(s => {
        const c = cls(s), tip = `${roleOf(ag[s], s)} (${ag[s]?.name ?? s}). ${DOES[s]} ${DOT_WORD[c] ?? ''}`.trim();
        return <span key={s} className={cx('dot', c)} data-tip={tip} role="img" aria-label={tip}><Avatar id={s} size={16} bare /></span>;
      })}
    </span>
  );
}
export function PresetStrip({ id }: { id: string }) {
  const runs = id ? presetById(id).runs : STAGES;
  return <Dots label="Stages this kind of work runs" cls={s => (runs.includes(s) ? 'on' : 'skip')} />;
}
/** Where a task is right now. It reads its own steps, so only this strip renders when one changes. */
export function Strip({ task }: { task: Task }) {
  const steps = useStepsOf(task.id), round = Math.max(1, task.round);
  return <Dots label="Pipeline position" cls={s => stripClass(statusOf(task, steps, round, s))} />;
}

/** One tooltip for anything with data-tip. It is fixed to the viewport, so a scrolling column or a card never clips it. */
export function Tips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    const show = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]');
      if (!el) { setTip(null); return; }
      const r = el.getBoundingClientRect();
      setTip({ text: el.getAttribute('data-tip')!, x: Math.min(Math.max(r.left + r.width / 2, 140), innerWidth - 140), y: r.top < 70 ? r.bottom + 8 : r.top - 8, below: r.top < 70 });
    };
    const hide = () => setTip(null);
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('pointerdown', hide);
    return () => { document.removeEventListener('pointerover', show); document.removeEventListener('focusin', show); document.removeEventListener('scroll', hide, true); document.removeEventListener('pointerdown', hide); };
  }, []);
  return tip && <div className={cx('tip', tip.below && 'below')} role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>;
}
export const stateChip = (s: Task['state']) => s === 'Running' ? 'run' : s === 'Blocked' ? 'warn' : s === 'Done' || s === 'Review' ? 'ok' : '';

/* ---------- page furniture: one of each, used by every view ---------- */
/** A project's picture: its uploaded logo, or a coloured circle with its initial. */
export function ProjectMark({ p, size = 22 }: { p: { name: string; logo?: string }; size?: number }) {
  let hue = 0;
  for (const ch of p.name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return p.logo
    ? <img className="pmark" src={p.logo} alt="" width={size} height={size} />
    : <span className="pmark" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.46), background: `hsl(${hue} 42% 38%)` }}>{(p.name[0] ?? '?').toUpperCase()}</span>;
}
export const PageHead = ({ title, children }: { title: string; children?: ReactNode }) => <><h1 tabIndex={-1}>{title}</h1>{children && <p className="sub">{children}</p>}</>;

export function Empty({ title, children, panel }: { title: string; children?: ReactNode; panel?: boolean }) {
  return <div className={cx('empty', panel && 'panel')}><b>{title}</b>{children && <p>{children}</p>}</div>;
}
/** Placeholder bars while something loads. Screen readers hear the label once. */
export const Skeleton = ({ label, rows = 3 }: { label: string; rows?: number }) => (
  <div className="skel" role="status"><span className="sr">{label}</span>{Array.from({ length: rows }, (_, k) => <i key={k} />)}</div>
);
/** A grid of rows that scrolls sideways on a narrow screen instead of squeezing. */
export const Table = ({ cols, head, min = 720, children }: { cols: string; head?: ReactNode[]; min?: 720 | 820; children: ReactNode }) => (
  <div className="tscroll"><div className={`rows w${min}`}>{head && <div className={`row head ${cols}`}>{head.map((h, k) => <span key={k}>{h}</span>)}</div>}{children}</div></div>
);
export function Field({ label, id, hint, className, children }: { label: string; id: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return <div className={cx('field', className)}><label htmlFor={id}>{label}</label>{children}{hint && <span className="hint">{hint}</span>}</div>;
}
type TextProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'id'> & { label: string; id: string; mono?: boolean; hint?: ReactNode; onChange: (v: string) => void };
export const TextField = ({ label, id, mono, hint, onChange, ...rest }: TextProps) => (
  <Field label={label} id={id} hint={hint}><input className={cx('input', mono && 'mono')} id={id} onChange={e => onChange(e.target.value)} {...rest} /></Field>
);

/** The bytery.com wordmark, drawn on a 23 by 4 grid. `mark` draws only the "b". Color comes from CSS (.logo). */
export const Logo = ({ h, mark, className }: { h: number; mark?: boolean; className?: string }) => (
  <svg className={`logo ${className ?? ''}`} viewBox={mark ? '0 0 3 4' : '0 0 23 4'} height={h} width={h * (mark ? 3 : 23) / 4} shapeRendering="crispEdges" aria-hidden="true">
    <path d={mark ? 'M0 0h1v1h-1zM0 1h3v1h-3zM0 2h1v1h-1zM2 2h1v1h-1zM0 3h3v1h-3z' : 'M0 0h1v1h-1zM4 0h1v1h-1zM6 0h1v1h-1zM8 0h3v1h-3zM12 0h3v1h-3zM17 0h2v1h-2zM20 0h1v1h-1zM22 0h1v1h-1zM0 1h3v1h-3zM4 1h3v1h-3zM9 1h1v1h-1zM12 1h1v1h-1zM14 1h1v1h-1zM16 1h1v1h-1zM20 1h3v1h-3zM0 2h1v1h-1zM2 2h1v1h-1zM5 2h1v1h-1zM9 2h1v1h-1zM12 2h1v1h-1zM16 2h1v1h-1zM21 2h1v1h-1zM0 3h3v1h-3zM5 3h1v1h-1zM9 3h1v1h-1zM12 3h3v1h-3zM16 3h1v1h-1zM21 3h1v1h-1z'} />
  </svg>
);
