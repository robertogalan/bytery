/** Command palette: screens, projects, tasks and actions. Ctrl or Cmd K opens it. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { go } from '../router.ts';
import { get, set, useList, useStore } from '../store.ts';
import { VERB, cx } from '../lib.ts';
import { useExit, useReturnFocus } from './hooks.ts';

interface Item { l: string; k: string; go?: string; fn?: () => void }
const SCREENS: [string, string][] = [['Dashboard', '/dashboard'], ['Activity', '/activity'], ['Stats', '/stats'], ['Settings', '/settings/deploy'], ['Crew', '/settings/crew'], ['Guardrails', '/settings/guardrails'], ['Evals', '/settings/evals'], ['New project', '/new']];

export function Palette() {
  const open = useStore(s => s.palette), projects = useList('projects'), tasks = useList('tasks');
  const { mounted, leaving } = useExit(open, 110);
  const [q, setQ] = useState(''), [idx, setIdx] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const source = useMemo<Item[]>(() => !open ? [] : [
    ...SCREENS.map(([l, h]) => ({ l, k: 'Screen', go: h })),
    ...projects.flatMap(p => [{ l: p.name, k: 'Project', go: `/p/${p.id}` }, { l: `${p.name}: settings and deploy`, k: 'Project', go: `/p/${p.id}/settings` }, { l: `${p.name}: docs and decisions`, k: 'Project', go: `/p/${p.id}/docs` }, { l: `${p.name}: automations`, k: 'Project', go: `/p/${p.id}/automations` }]),
    ...tasks.map(t => ({ l: `${t.id}  ${t.title}`, k: t.state, go: `/run/${t.id}` })),
    { l: 'Switch theme', k: 'Action', fn: () => set({ theme: get().theme === 'dark' ? 'light' : 'dark' }) },
    { l: 'Open or close the chat', k: 'Action', fn: () => set({ chat: !get().chat }) },
    ...([1, 2, 3] as const).map(n => ({ l: `Show ${VERB[n].toLowerCase()}`, k: 'Detail', fn: () => set({ verbosity: n }) })),
  ], [open, projects, tasks]);
  const items = useMemo(() => { const s = q.toLowerCase().trim(); return source.filter(i => i.l.toLowerCase().includes(s)).slice(0, 40); }, [source, q]);
  const at = Math.min(idx, Math.max(0, items.length - 1));

  useReturnFocus(open, '.palette');
  useEffect(() => { if (open) { setQ(''); setIdx(0); } }, [open]);
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [at]);

  if (!mounted) return null;
  const run = (i: Item | undefined) => { if (!i) return; set({ palette: false }); if (i.go) go(i.go); else i.fn?.(); };
  return (
    <div className={cx('palette', leaving && 'leave')} role="dialog" aria-modal="true" aria-label="Command palette" onMouseDown={e => { if (e.target === e.currentTarget) set({ palette: false }); }}>
      <div className="palette-box">
        <input autoFocus type="text" value={q} placeholder="Go to a screen, a project or a task" autoComplete="off" aria-label="Command" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[at] ? `pal-${at}` : undefined}
          onChange={e => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setIdx(Math.min(items.length - 1, at + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx(Math.max(0, at - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); run(items[at]); }
            else if (e.key === 'Escape') { e.preventDefault(); set({ palette: false }); }
            // The input is the only stop in this dialog, so Tab stays on it.
            else if (e.key === 'Tab') e.preventDefault();
          }} />
        <ul id="palette-list" role="listbox" aria-label="Results" ref={list}>
          {items.map((i, k) => <li role="option" id={`pal-${k}`} key={i.l + i.k} aria-selected={k === at} onMouseMove={() => k !== at && setIdx(k)} onClick={() => run(i)}><span>{i.l}</span><span className="k">{i.k}</span></li>)}
          {!items.length && <li className="none" role="presentation">No matches for "{q}"</li>}
        </ul>
        <div className="palette-foot"><kbd>Up</kbd><kbd>Down</kbd> move <kbd>Enter</kbd> open <kbd>Esc</kbd> close</div>
      </div>
    </div>
  );
}
