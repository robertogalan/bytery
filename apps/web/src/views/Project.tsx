/** A project: the board with the intent box, the docs, and the automations. Settings live in Settings.tsx. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { COLUMNS, PRESETS, presetById } from '../core.ts';
import type { Automation, Column, Project, Step, Task } from '../core.ts';
import { api } from '../api.ts';
import { stepsByTask, toast, useList } from '../store.ts';
import { cx, shortDate, triggerText, when } from '../lib.ts';
import { useFlip, useFresh, useSlider } from '../components/hooks.ts';
import { Avatar, Btn, DiffN, Empty, Icon, PresetStrip, Pri, RiskChip, Strip, Switch, Tick, useAgents } from '../components/ui.tsx';
import type { IconName } from '../components/ui.tsx';

export type ProjectTab = 'board' | 'docs' | 'automations' | 'settings';
const TABS: [ProjectTab, string, IconName, string][] = [['board', '', 'board', 'Board'], ['docs', '/docs', 'doc', 'Docs'], ['automations', '/automations', 'clock', 'Automations'], ['settings', '/settings', 'settings', 'Settings and deploy']];

export function ProjectHead({ p, tab }: { p: Project; tab: ProjectTab }) {
  const ref = useRef<HTMLDivElement>(null);
  useSlider(ref, tab);
  return <>
    <h1 tabIndex={-1}>{p.name}</h1>
    <p className="sub">{p.desc ? `${p.desc.replace(/\.$/, '')}. ` : ''}<span className="mono">{p.repo}</span></p>
    <div className="tabs" ref={ref}>
      {TABS.map(([id, path, icon, label]) => <a key={id} href={`#/p/${p.id}${path}`} aria-current={tab === id ? 'page' : undefined}><Icon n={icon} />{label}</a>)}
    </div>
  </>;
}

/* ---------- board ---------- */
function Card({ t, steps, dragging, settled, fresh, onDragStart, onDragEnd }: { t: Task; steps: Step[]; dragging: boolean; settled: boolean; fresh: boolean; onDragStart: (e: DragEvent<HTMLAnchorElement>) => void; onDragEnd: () => void }) {
  return (
    <a className={cx('card', dragging && 'dragging', settled && 'settle', fresh && 'enter')} href={`#/run/${t.id}`} draggable data-id={t.id} data-flip={t.id} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="id">{t.id}</div>
      <div className="ttl">{t.title}</div>
      <div className="meta">
        <Pri p={t.pri} /><span className="chip">{presetById(t.preset).name}</span>
        {t.round > 1 && <span className="chip">v{t.round}</span>}
        {t.risk === 'High' && <RiskChip t={t} />}
        <span className="sp" /><DiffN t={t} />
        {t.state === 'Running' && t.at && <Avatar id={t.at} size={22} />}
      </div>
      {t.state === 'Running' && <div className="strip-row"><Strip task={t} steps={steps} /></div>}
      {t.needs && <div className="need-line"><Icon n="ask" />{t.needs}</div>}
      {t.snoozed && <div className="need-line quiet"><Icon n="clock" />Snoozed {t.snoozed}</div>}
    </a>
  );
}

export function Board({ p }: { p: Project }) {
  const all = useList('tasks'), byTask = stepsByTask(useList('steps')), ag = useAgents();
  const tasks = useMemo(() => all.filter(t => t.projectId === p.id).sort((a, b) => a.position - b.position), [all, p.id]);
  const [intent, setIntent] = useState(''), [preset, setPreset] = useState('');
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<Column | null>(null), [settled, setSettled] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null), box = useRef<HTMLTextAreaElement>(null), held = useRef<string | null>(null);
  useFlip(board);
  const fresh = useFresh(tasks.map(t => t.id));
  const planner = ag.planner?.name ?? 'The planner';

  async function plan() {
    const text = intent.trim();
    if (!text) { box.current?.focus(); throw new Error('Write what you want built first.'); }
    const made = await api.createTasks(p.id, text, preset || undefined);
    setIntent('');
    const crit = made.reduce((n, t) => n + t.criteria.length, 0);
    toast(`${planner} planned ${made.length} ${made.length === 1 ? 'task' : 'tasks'} with ${crit} acceptance criteria`);
  }
  function drop(e: DragEvent<HTMLElement>, col: Column) {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || drag, t = tasks.find(x => x.id === id);
    held.current = null; setOver(null); setDrag(null);
    if (!t || !id) return;
    // Where in the column: above the first card whose middle is below the pointer.
    const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('.card')].filter(c => c.dataset.id !== id);
    let idx = cards.findIndex(c => { const r = c.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    if (idx < 0) idx = cards.length;
    const list = tasks.filter(x => x.state === col && x.id !== id), before = list[idx - 1]?.position, after = list[idx]?.position;
    const position = before == null ? (after == null ? t.position : after - 1) : after == null ? before + 1 : (before + after) / 2;
    if (t.state === col && tasks.filter(x => x.state === col).indexOf(t) === idx) return;
    setSettled(id);
    setTimeout(() => setSettled(null), 500);
    void api.moveTask(id, col, position).then(ok => { if (ok && t.state !== col) toast(`${id} moved to ${col}`); });
  }

  return (
    <div className="page wide">
      <ProjectHead p={p} tab="board" />
      <div className="intent board-intent">
        <textarea ref={box} rows={2} value={intent} onChange={e => setIntent(e.target.value)} placeholder="What do you want built? Say it in plain words." aria-label="Intent"
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); (e.currentTarget.parentElement!.querySelector('.btn.primary') as HTMLButtonElement).click(); } }} />
        <div className="intent-bar">
          <select className="input auto" value={preset} onChange={e => setPreset(e.target.value)} aria-label="Preset">
            <option value="">Let {planner} choose</option>
            {PRESETS.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}
          </select>
          <span className="preset-info muted"><PresetStrip id={preset} /><span>{preset ? presetById(preset).out : `${planner} picks the preset from your words`}</span></span>
          <span className="sp" /><Btn variant="primary" onClick={plan} title="Ctrl Enter">Plan it</Btn>
        </div>
      </div>
      <div className={cx('board', drag && 'is-dragging')} ref={board}>
        {COLUMNS.map(c => {
          const list = tasks.filter(t => t.state === c);
          return (
            <section className={cx('col', over === c && 'over')} key={c} aria-label={c}
              onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== c) setOver(c); }}
              onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(o => o === c ? null : o); }}
              onDrop={e => drop(e, c)}>
              <h3>{c}<span className="n"><Tick v={list.length} /></span></h3>
              {list.map(t => (
                <Card key={t.id} t={t} steps={byTask.get(t.id) ?? []} dragging={drag === t.id} settled={settled === t.id} fresh={fresh(t.id)}
                  onDragStart={e => {
                    e.dataTransfer.setData('text/plain', t.id); e.dataTransfer.effectAllowed = 'move';
                    // The browser snapshots the card now: tilt it for the picture, then dim the original.
                    const el = e.currentTarget; el.classList.add('lift'); held.current = t.id;
                    requestAnimationFrame(() => { el.classList.remove('lift'); if (held.current === t.id) setDrag(t.id); });
                  }}
                  onDragEnd={() => { held.current = null; setDrag(null); setOver(null); }} />
              ))}
              {!list.length && <p className="col-empty">{c === 'Inbox' ? 'Ideas you have not planned yet' : 'Empty'}</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- docs ---------- */
export function Docs({ p }: { p: Project }) {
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
          <p className="note with-av"><Avatar id="scribe" size={22} />Kept by {ag.scribe?.name ?? 'the scribe'} after each task. {ag.reviewer?.name ?? 'The reviewer'} reviews new changes against it.</p>
          <ul className="rows decisions">
            {decisions.map(d => (
              <li className={cx('row', fresh(d.id) && 'enter')} key={d.id}><span className="mono faint">{shortDate(d.ts)}</span><span>{d.text}</span>{d.taskId ? <a className="chip mono" href={`#/run/${d.taskId}`}>{d.taskId}</a> : <span className="chip">You</span>}</li>
            ))}
            {!decisions.length && <li><Empty title="No decisions recorded yet.">They appear here after the first task ships.</Empty></li>}
          </ul>
          <form className="add-row" onSubmit={e => { e.preventDefault(); (e.currentTarget.querySelector('.btn') as HTMLButtonElement).click(); }}>
            <input className="input" value={text} onChange={e => setText(e.target.value)} placeholder="Record a decision yourself" aria-label="New decision" />
            <Btn icon="plus" disabled={!text.trim()} onClick={() => api.addDecision(p.id, text.trim()).then(() => setText(''))}>Add</Btn>
          </form>
        </section>
      </div>
    </div>
  );
}

/* ---------- automations ---------- */
const TRIGGERS: [string, Automation['trigger']][] = [
  ['Every day at 02:00', { type: 'schedule', spec: 'daily 02:00' }],
  ['Every Monday at 08:00', { type: 'schedule', spec: 'weekly mon 08:00' }],
  ['When a GitHub issue is labelled "bug"', { type: 'event', spec: 'issue.labeled:bug' }],
  ['When a task is approved', { type: 'event', spec: 'task.approved' }],
];

export function Automations({ p }: { p: Project }) {
  const all = useList('automations'), autopilot = useList('autopilot'), ag = useAgents();
  const list = useMemo(() => all.filter(a => a.projectId === p.id), [all, p.id]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(''), [trig, setTrig] = useState(0), [preset, setPreset] = useState('deps'), [intent, setIntent] = useState('');
  const fresh = useFresh(list.map(a => a.id));
  const dispatcher = ag.dispatcher?.name ?? 'The dispatcher', shipper = ag.shipper?.name ?? 'The shipper';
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
      {list.length ? (
        <div className="tscroll"><div className="rows w720">
          <div className="row head arow"><span>Automation</span><span>Trigger</span><span>Preset</span><span>Last run</span><span>On</span><span /></div>
          {list.map(x => (
            <div className={cx('row arow', fresh(x.id) && 'enter')} key={x.id}>
              <b>{x.name}</b><span className="muted">{triggerText(x.trigger)}</span><span><span className="chip">{presetById(x.preset).name}</span></span>
              <span className="muted small">{x.lastTs == null ? 'Never' : `${when(x.lastTs)}${x.lastNote ? `. ${x.lastNote}` : ''}`}</span>
              <Switch on={x.on} label={x.name} onChange={on => void api.setAutomation(x.id, on).then(ok => ok && toast(`${x.name}: ${on ? 'on' : 'off'}`))} />
              <Btn variant="ghost" iconOnly icon="trash" aria-label={`Delete ${x.name}`} title="Delete" onClick={() => api.deleteAutomation(x.id)} />
            </div>
          ))}
        </div></div>
      ) : <div className="panel"><Empty title="No automations yet.">Start a preset on a schedule, or when an issue or an approval comes in.</Empty></div>}
      {open ? (
        <form className="panel newauto" onSubmit={e => e.preventDefault()}>
          <div className="grid2">
            <div className="field"><label htmlFor="au-name">Name</label><input className="input" id="au-name" value={name} onChange={e => setName(e.target.value)} placeholder="Weekly dependency upgrade" autoFocus /></div>
            <div className="field"><label htmlFor="au-trig">Trigger</label><select className="input" id="au-trig" value={trig} onChange={e => setTrig(+e.target.value)}>{TRIGGERS.map(([l], k) => <option value={k} key={l}>{l}</option>)}</select></div>
            <div className="field"><label htmlFor="au-preset">Preset</label><select className="input" id="au-preset" value={preset} onChange={e => setPreset(e.target.value)}>{PRESETS.map(x => <option value={x.id} key={x.id}>{x.name}</option>)}</select></div>
            <div className="field"><label htmlFor="au-intent">Intent for each run</label><input className="input" id="au-intent" value={intent} onChange={e => setIntent(e.target.value)} placeholder="Upgrade dependencies and read the changelogs" /></div>
          </div>
          <div className="below tight"><Btn variant="primary" onClick={create}>Create automation</Btn><Btn variant="ghost" onClick={() => setOpen(false)}>Cancel</Btn></div>
        </form>
      ) : <div className="below tight"><Btn icon="plus" onClick={() => setOpen(true)}>New automation</Btn></div>}

      <h2 className="sec">Autopilot for open pull requests</h2>
      <div className="lead"><Avatar id="shipper" size={28} /><p className="muted">{shipper} keeps open PRs healthy without a new task. Each fix is a commit on the same branch and passes the same gates. These switches apply to every project.</p></div>
      <div className="rows">
        {autopilot.map(x => (
          <div className="row pilot" key={x.id}><b>{x.name}</b><span className="muted small">{x.lastNote || 'Never'}</span><Switch on={x.on} label={x.name} onChange={on => void api.setAutopilot(x.id, on).then(ok => ok && toast(`${x.name}: ${on ? 'on' : 'off'}`))} /></div>
        ))}
        {!autopilot.length && <Empty title="Autopilot is not available on this server." />}
      </div>
    </div>
  );
}
