/** A project: the board with the intent box, the docs, and the automations. Settings live in Settings.tsx. */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { COLUMNS, PRESETS, presetById } from '../core.ts';
import type { Automation, Column, Project, Task } from '../core.ts';
import { api } from '../api.ts';
import { toast, useList, useTasksOf } from '../store.ts';
import { count, cx, nameOf, rendered, shortDate, snoozeText, triggerText, when } from '../lib.ts';
import { useFlip, useFresh, usePresence, useReturnFocus, useSlider } from '../components/hooks.ts';
import { Avatar, Btn, DiffN, Empty, Field, Icon, Menu, PageHead, PresetStrip, Pri, RiskChip, Strip, Switch, Table, TextField, Tick, useAgents } from '../components/ui.tsx';
import type { IconName } from '../components/ui.tsx';

export type ProjectTab = 'board' | 'docs' | 'automations' | 'settings';
const TABS: [ProjectTab, string, IconName, string][] = [['board', '', 'board', 'Board'], ['docs', '/docs', 'doc', 'Docs'], ['automations', '/automations', 'clock', 'Automations'], ['settings', '/settings', 'settings', 'Settings and deploy']];

export function ProjectHead({ p, tab }: { p: Project; tab: ProjectTab }) {
  const ref = useRef<HTMLElement>(null);
  useSlider(ref, tab);
  return <>
    <PageHead title={p.name}>{p.desc ? `${p.desc.replace(/\.$/, '')}. ` : ''}<span className="mono">{p.repo}</span></PageHead>
    <nav className="tabs" aria-label="Project sections" ref={ref}>
      {TABS.map(([id, path, icon, label]) => <a key={id} href={`#/p/${p.id}${path}`} aria-current={tab === id ? 'page' : undefined}><Icon n={icon} />{label}</a>)}
    </nav>
  </>;
}

/* ---------- board ---------- */
/** The queue starts tasks itself, so nothing is moved into Running by hand. */
const TARGETS = COLUMNS.filter(c => c !== 'Running');

interface CardProps {
  t: Task; dragging: boolean; settled: boolean; fresh: boolean;
  onDragStart: (e: DragEvent<HTMLElement>, id: string) => void; onDragEnd: () => void;
  /** Keyboard and menu moves. `to` is a column, or -1 and 1 for the column to the left and right. */
  onMove: (id: string, to: Column | -1 | 1) => void;
}
const Card = memo(function Card({ t, dragging, settled, fresh, onDragStart, onDragEnd, onMove }: CardProps) {
  rendered('Card');
  return (
    <article className={cx('card', dragging && 'dragging', settled && 'settle', fresh && 'enter')} draggable data-id={t.id} data-flip={t.id}
      onDragStart={e => onDragStart(e, t.id)} onDragEnd={onDragEnd}
      onKeyDown={e => {
        if (e.key === '[' || e.key === ']') { e.preventDefault(); onMove(t.id, e.key === ']' ? 1 : -1); }
        else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); e.currentTarget.querySelector<HTMLElement>('[aria-haspopup]')?.click(); }
      }}>
      <div className="id">{t.id}</div>
      {/* The link covers the card. Naming the title lets it glide into the run screen's heading. */}
      <a className="ttl" href={`#/run/${t.id}`} draggable={false} aria-keyshortcuts="[ ]" onClick={e => { e.currentTarget.style.viewTransitionName = 'task-title'; }}>{t.title}</a>
      <Menu className="card-move" icon="move" label={`Move ${t.id} to another column`} items={TARGETS.filter(c => c !== t.state).map(c => ({ label: `Move to ${c}`, onPick: () => onMove(t.id, c) }))} />
      <div className="meta">
        <Pri p={t.pri} /><span className="chip">{presetById(t.preset).name}</span>
        {t.round > 1 && <span className="chip">v{t.round}</span>}
        {t.risk === 'High' && <RiskChip t={t} />}
        <span className="sp" /><DiffN t={t} />
        {t.state === 'Running' && t.at && <Avatar id={t.at} size={22} />}
      </div>
      {t.state === 'Running' && <div className="strip-row"><Strip task={t} /></div>}
      {t.needs && <div className="need-line"><Icon n="ask" />{t.needs}</div>}
      {t.snoozed && <div className="need-line quiet"><Icon n="clock" />Snoozed {snoozeText(t.snoozed)}</div>}
    </article>
  );
});

export const Board = memo(function Board({ p }: { p: Project }) {
  rendered('Board');
  const tasks = useTasksOf(p.id), ag = useAgents();
  const [intent, setIntent] = useState(''), [preset, setPreset] = useState('');
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<Column | null>(null), [settled, setSettled] = useState<string | null>(null);
  const [opened, setOpened] = useState<Column[]>([]);
  // The request box is open on an empty project. Once work exists it folds to one button, so a running board is all board.
  const [asking, setAsking] = useState(false);
  const board = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), held = useRef<string | null>(null);
  const latest = useRef(tasks), refocus = useRef<{ id: string; from: Column } | null>(null);
  latest.current = tasks;
  useFlip(board);
  const fresh = useFresh(tasks.map(t => t.id));
  const planner = nameOf(ag, 'planner', 'The planner');

  async function plan() {
    const text = intent.trim();
    if (!text) { box.current?.focus(); throw new Error('Write what you want built first.'); }
    const made = await api.createTasks(p.id, text, preset || undefined);
    setIntent('');
    setAsking(false);
    (document.activeElement as HTMLElement | null)?.blur();
    toast(`${planner} planned ${count(made.length, 'task')} with ${count(made.reduce((n, t) => n + t.criteria.length, 0), 'acceptance criterion', 'acceptance criteria')}`);
  }

  const place = useCallback((id: string, col: Column, position?: number) => {
    const all = latest.current, t = all.find(x => x.id === id);
    if (!t) return;
    setSettled(id);
    setTimeout(() => setSettled(null), 500);
    const end = Math.max(0, ...all.filter(x => x.state === col).map(x => x.position)) + 1;
    void api.moveTask(id, col, position ?? end).then(ok => { if (ok && t.state !== col) toast(`${id} moved to ${col}`); else refocus.current = null; });
  }, []);
  const move = useCallback((id: string, to: Column | -1 | 1) => {
    const t = latest.current.find(x => x.id === id);
    let i = t ? COLUMNS.indexOf(t.state) + (typeof to === 'number' ? to : 0) : -1;
    if (COLUMNS[i] === 'Running' && typeof to === 'number') i += to;
    const col = typeof to === 'string' ? to : COLUMNS[i];
    if (!t || !col || col === t.state) return;
    refocus.current = { id, from: t.state };
    place(id, col);
  }, [place]);
  // A card that changes column is a new element, so a keyboard move would drop the focus. Put it back on the card
  // once it has left its old column, wherever it landed (the queue may start it at once).
  useLayoutEffect(() => {
    const r = refocus.current, el = r && board.current?.querySelector<HTMLElement>(`.card[data-id="${r.id}"] .ttl`);
    if (el && el.closest<HTMLElement>('.col')?.dataset.col !== r.from) { el.focus(); refocus.current = null; }
  });

  const dragStart = useCallback((e: DragEvent<HTMLElement>, id: string) => {
    e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move';
    // The browser snapshots the card now: tilt it for the picture, then dim the original.
    const el = e.currentTarget; el.classList.add('lift'); held.current = id;
    requestAnimationFrame(() => { el.classList.remove('lift'); if (held.current === id) setDrag(id); });
  }, []);
  const dragEnd = useCallback(() => { held.current = null; setDrag(null); setOver(null); }, []);
  function drop(e: DragEvent<HTMLElement>, col: Column) {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || drag, t = tasks.find(x => x.id === id);
    dragEnd();
    if (!t || !id) return;
    // Where in the column: above the first card whose middle is below the pointer.
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('.card')].filter(c => c.dataset.id !== id);
    let idx = cards.findIndex(c => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (idx < 0) idx = cards.length;
    const list = tasks.filter(x => x.state === col && x.id !== id), before = list[idx - 1]?.position, after = list[idx]?.position;
    if (t.state === col && tasks.filter(x => x.state === col).indexOf(t) === idx) return;
    place(id, col, before == null ? (after == null ? t.position : after - 1) : after == null ? before + 1 : (before + after) / 2);
  }

  const lists = COLUMNS.map(c => tasks.filter(t => t.state === c));
  // Empty columns fold to a slim rail, so seven columns fit without scrolling sideways.
  const wide = (k: number) => lists[k]!.length > 0 || opened.includes(COLUMNS[k]!);
  return (
    <div className="page wide">
      <ProjectHead p={p} tab="board" />
      {tasks.length > 0 && !asking ? (
        <div className="board-ask"><Btn onClick={() => { setAsking(true); requestAnimationFrame(() => box.current?.focus()); }}><Icon n="plus" />New request</Btn></div>
      ) : (
      <form className="intent board-intent" onSubmit={e => e.preventDefault()} onKeyDown={e => { if (e.key === 'Escape' && tasks.length) setAsking(false); }}>
        <textarea ref={box} rows={2} value={intent} onChange={e => setIntent(e.target.value)} placeholder="What do you want built? Say it in plain words." aria-label="Intent"
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.form?.querySelector<HTMLButtonElement>('[type=submit]')?.click(); } }} />
        <div className="intent-bar">
          <select className="input auto" value={preset} onChange={e => setPreset(e.target.value)} aria-label="Preset">
            <option value="">Let {planner} choose</option>
            {PRESETS.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}
          </select>
          <span className="preset-info muted"><PresetStrip id={preset} /><span>{preset ? presetById(preset).out : `${planner} picks the preset from your words`}</span></span>
          <span className="sp" />{tasks.length > 0 && <Btn onClick={() => setAsking(false)}>Cancel</Btn>}<Btn variant="primary" type="submit" onClick={plan} title="Ctrl Enter">Plan it</Btn>
        </div>
      </form>
      )}
      {tasks.length ? (
        <div className={cx('board', drag && 'is-dragging')} ref={board} style={{ gridTemplateColumns: COLUMNS.map((_, k) => wide(k) ? 'minmax(var(--col-min),var(--col-max))' : 'var(--rail)').join(' ') }}>
          {COLUMNS.map((c, k) => {
            const list = lists[k]!, n = list.length;
            const toggle = () => setOpened(o => o.includes(c) ? o.filter(x => x !== c) : [...o, c]);
            return (
              <section className={cx('col', !wide(k) && 'rail', over === c && 'over')} key={c} data-col={c} aria-label={`${c}, ${count(n, 'task')}`}
                onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== c) setOver(c); }}
                onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(o => o === c ? null : o); }}
                onDrop={e => drop(e, c)}>
                {n ? <h3>{c}<span className="n"><Tick v={n} /></span></h3>
                  : <h3><button type="button" aria-expanded={wide(k)} title={wide(k) ? 'Fold this empty column' : 'Open this column'} onClick={toggle}><span className="nm">{c}</span><span className="n">0</span></button></h3>}
                {list.map(t => <Card key={t.id} t={t} dragging={drag === t.id} settled={settled === t.id} fresh={fresh(t.id)} onDragStart={dragStart} onDragEnd={dragEnd} onMove={move} />)}
                {!n && wide(k) && <p className="col-empty">{c === 'Inbox' ? 'Ideas you have not planned yet' : 'Nothing here. Drop a card to move it.'}</p>}
              </section>
            );
          })}
        </div>
      ) : <div className="gap-top"><Empty panel title="No tasks yet.">Write what you want built in the box above. {planner} turns it into tasks, and each one shows up here as a card you can follow.</Empty></div>}
    </div>
  );
});

/* ---------- docs ---------- */
export const Docs = memo(function Docs({ p }: { p: Project }) {
  const all = useList('decisions'), ag = useAgents();
  const decisions = useMemo(() => all.filter(d => d.projectId === p.id).sort((a, b) => b.ts - a.ts), [all, p.id]);
  const [direction, setDirection] = useState(p.direction), [text, setText] = useState('');
  useEffect(() => setDirection(p.direction), [p.direction]);
  const fresh = useFresh(decisions.map(d => d.id));
  const dirty = direction !== p.direction;
  return (
    <div className="page">
      <ProjectHead p={p} tab="docs" />
      <div className="two docs">
        <section>
          <h2 className="sec flush">Direction</h2>
          <p className="note">Every agent reads this before it starts. Keep it short.</p>
          <textarea className="input doc" rows={16} aria-label="Direction" value={direction} onChange={e => setDirection(e.target.value)} placeholder="Who it is for, what matters and what you will not build." />
          <div className="below tight"><Btn variant="primary" disabled={!dirty} onClick={() => api.patchProject(p.id, { direction }).then(() => toast('Direction saved. The crew reads it from the next task.'))}>Save direction</Btn>{dirty && <span className="hint inline">Unsaved changes</span>}</div>
        </section>
        <section>
          <h2 className="sec flush">Decisions log</h2>
          <p className="note with-av"><Avatar id="scribe" size={22} />Kept by {nameOf(ag, 'scribe', 'the scribe')} after each task. {nameOf(ag, 'reviewer', 'The reviewer')} reviews new changes against it.</p>
          {decisions.length ? (
            <ul className="rows decisions">
              {decisions.map(d => (
                <li className={cx('row', fresh(d.id) && 'enter')} key={d.id}><span className="mono faint">{shortDate(d.ts)}</span><span>{d.text}</span>{d.taskId ? <a className="chip mono" href={`#/run/${d.taskId}`}>{d.taskId}</a> : <span className="chip">You</span>}</li>
              ))}
            </ul>
          ) : <Empty panel title="No decisions recorded yet.">They appear here after the first task ships.</Empty>}
          <form className="add-row" onSubmit={e => e.preventDefault()}>
            <input className="input" value={text} onChange={e => setText(e.target.value)} placeholder="Record a decision yourself" aria-label="New decision" />
            <Btn icon="plus" type="submit" disabled={!text.trim()} onClick={() => api.addDecision(p.id, text.trim()).then(() => setText(''))}>Add</Btn>
          </form>
        </section>
      </div>
    </div>
  );
});

/* ---------- automations ---------- */
const TRIGGERS: [string, Automation['trigger']][] = [
  ['Every day at 02:00', { type: 'schedule', spec: 'daily 02:00' }],
  ['Every Monday at 08:00', { type: 'schedule', spec: 'weekly mon 08:00' }],
  ['When a GitHub issue is labelled "bug"', { type: 'event', spec: 'issue.labeled:bug' }],
  ['When a task is approved', { type: 'event', spec: 'task.approved' }],
];
const autoKey = (a: Automation) => a.id;

export const Automations = memo(function Automations({ p }: { p: Project }) {
  const all = useList('automations'), autopilot = useList('autopilot'), ag = useAgents();
  const list = useMemo(() => all.filter(a => a.projectId === p.id), [all, p.id]);
  const rows = usePresence(list, autoKey);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(''), [trig, setTrig] = useState(0), [preset, setPreset] = useState('deps'), [intent, setIntent] = useState('');
  const fresh = useFresh(list.map(autoKey));
  useReturnFocus(open, '.newauto');
  const dispatcher = nameOf(ag, 'dispatcher', 'The dispatcher');
  async function create() {
    if (!name.trim()) throw new Error('Give the automation a name.');
    await api.createAutomation(p.id, { name: name.trim(), trigger: TRIGGERS[trig]![1], preset, intent: intent.trim() || name.trim() });
    setName(''); setIntent(''); setOpen(false);
    toast(`${dispatcher} will start it on that trigger`);
  }
  return (
    <div className="page">
      <ProjectHead p={p} tab="automations" />
      <div className="lead"><Avatar id="dispatcher" size={28} /><p className="muted">{dispatcher} starts work on a schedule or when something happens. Every run is a normal task with the same gates, guardrails and budgets.</p></div>
      {rows.length ? (
        <Table cols="arow" head={['Automation', 'Trigger', 'Preset', 'Last run', 'On', '']}>
          {rows.map(({ item: x, leaving }) => (
            <div className={cx('row arow', leaving && 'leave', fresh(x.id) && 'enter')} key={x.id}>
              <b>{x.name}</b><span className="muted">{triggerText(x.trigger)}</span><span><span className="chip">{presetById(x.preset).name}</span></span>
              <span className="muted small">{x.lastTs == null ? 'Never' : `${when(x.lastTs)}${x.lastNote ? `. ${x.lastNote}` : ''}`}</span>
              <Switch on={x.on} label={x.name} onChange={on => void api.setAutomation(x.id, on).then(ok => ok && toast(`${x.name}: ${on ? 'on' : 'off'}`))} />
              <Btn variant="ghost" iconOnly icon="trash" aria-label={`Delete ${x.name}`} title="Delete" onClick={() => api.deleteAutomation(x.id).then(() => toast(`${x.name} deleted`))} />
            </div>
          ))}
        </Table>
      ) : <Empty panel title="No automations yet.">Start a preset on a schedule, or when an issue or an approval comes in.</Empty>}
      {open ? (
        <form className="panel newauto" onSubmit={e => e.preventDefault()}>
          <div className="grid2">
            <TextField label="Name" id="au-name" value={name} onChange={setName} placeholder="Weekly dependency upgrade" autoFocus />
            <Field label="Trigger" id="au-trig"><select className="input" id="au-trig" value={trig} onChange={e => setTrig(+e.target.value)}>{TRIGGERS.map(([l], k) => <option value={k} key={l}>{l}</option>)}</select></Field>
            <Field label="Preset" id="au-preset"><select className="input" id="au-preset" value={preset} onChange={e => setPreset(e.target.value)}>{PRESETS.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}</select></Field>
            <TextField label="Intent for each run" id="au-intent" value={intent} onChange={setIntent} placeholder="Upgrade dependencies and read the changelogs" />
          </div>
          <div className="below tight"><Btn variant="primary" type="submit" onClick={create}>Create automation</Btn><Btn variant="ghost" onClick={() => setOpen(false)}>Cancel</Btn></div>
        </form>
      ) : <div className="below tight"><Btn icon="plus" onClick={() => setOpen(true)}>New automation</Btn></div>}

      <h2 className="sec">Autopilot for open pull requests</h2>
      <div className="lead"><Avatar id="shipper" size={28} /><p className="muted">{nameOf(ag, 'shipper', 'The shipper')} keeps open PRs healthy without a new task. Each fix is a commit on the same branch and passes the same gates. These switches apply to every project.</p></div>
      {autopilot.length ? (
        <div className="rows">
          {autopilot.map(x => (
            <div className="row pilot" key={x.id}><b>{x.name}</b><span className="muted small">{x.lastNote || 'No fixes yet'}</span><Switch on={x.on} label={x.name} onChange={on => void api.setAutopilot(x.id, on).then(ok => ok && toast(`${x.name}: ${on ? 'on' : 'off'}`))} /></div>
          ))}
        </div>
      ) : <Empty panel title="Autopilot is not available on this server." />}
    </div>
  );
});
