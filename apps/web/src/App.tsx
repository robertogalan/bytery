/** The shell: sidebar, top bar, the routed view, the chat. Only the view animates on a route change. */
import { Component, Suspense, lazy, memo, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from './api.ts';
import { go, hasViewTransitions, useRoute } from './router.ts';
import type { Route } from './router.ts';
import { derive, get, set, toast, useList, useOpenQuestions, useStore } from './store.ts';
import { isDemo, transport } from './transport.ts';
import { VERB, cx, rendered } from './lib.ts';
import { Chat } from './components/Chat.tsx';
import type { ChatCtx } from './components/Chat.tsx';
import { useReturnFocus } from './components/hooks.ts';
import { Palette } from './components/Palette.tsx';
import { Toasts } from './components/Toasts.tsx';
import { Btn, Empty, Icon, Logo, PageHead, ProjectMark, Seg, Skeleton, TextField, Tick, Tips } from './components/ui.tsx';
import type { IconName } from './components/ui.tsx';
import { Activity } from './views/Activity.tsx';
import { Dashboard } from './views/Dashboard.tsx';
import { NewProject } from './views/New.tsx';
import { Board } from './views/Project.tsx';
import { Run } from './views/Run.tsx';

// Screens that are rarely the first one stay out of the first download. They are fetched once the app is idle,
// so opening one later does not flash a placeholder.
const LATER = [() => import('./views/Settings.tsx'), () => import('./views/Stats.tsx')] as const;
const Settings = lazy(LATER[0]), Stats = lazy(LATER[1]);

const NAV: [string, IconName, string][] = [['/dashboard', 'home', 'Dashboard'], ['/settings', 'gear', 'Settings']];
const JUMP: Record<string, string> = { d: '/dashboard', i: '/dashboard', a: '/activity', c: '/settings/crew', g: '/settings/guardrails', e: '/settings/evals', s: '/stats' };
/** Addresses from before the settings moved to one place still work. */
const MOVED: Record<string, string> = { '/inbox': '/dashboard', '/crew': '/settings/crew', '/guardrails': '/settings/guardrails', '/evals': '/settings/evals', '/settings': '/settings/deploy' };
const VERBS = ([1, 2, 3] as const).map(n => [n, VERB[n], `Press ${n}`] as const);
const EMPTY: never[] = [];
/** The level control only means something where agent lines are listed. */
const hasLevels = (path: string) => /^\/(run\/|activity)|\/activity$/.test(path);

const Sidebar = memo(function Sidebar({ route, open }: { route: Route; open: boolean }) {
  rendered('Sidebar');
  const projects = useList('projects'), folded = useStore(s => s.folded), seen = useStore(s => s.seen);
  const busy = useStore(s => derive('projects:running', s.snap?.tasks ?? EMPTY, l => [...new Set(l.filter(t => t.state === 'Running').map(t => t.projectId))]));
  // Per project: how many questions wait for you, and whether a run finished since you last opened its board.
  const askList = useStore(s => derive('projects:asks', s.snap?.questions ?? EMPTY, l => { const by: Record<string, number> = {}; for (const q of l) if (q.status === 'open') { const pid = s.snap?.tasks.find(t => t.id === q.taskId)?.projectId; if (pid) by[pid] = (by[pid] ?? 0) + 1; } return Object.entries(by); }));
  const overList = useStore(s => derive('projects:over', s.snap?.tasks ?? EMPTY, l => { const by: Record<string, number> = {}; for (const t of l) if (t.state === 'Review' || t.state === 'Done') by[t.projectId] = Math.max(by[t.projectId] ?? 0, t.state === 'Review' ? Number.MAX_SAFE_INTEGER : t.updatedAt); return Object.entries(by); }));
  const asks: Record<string, number> = Object.fromEntries(askList), over: Record<string, number> = Object.fromEntries(overList);
  const nav = useRef<HTMLElement>(null);
  // On a phone the menu is a drawer: move the focus into it when it opens and back when it closes.
  useReturnFocus(open, '.side');
  useEffect(() => { if (open) nav.current?.querySelector<HTMLElement>('[aria-current=page], a')?.focus(); }, [open]);
  const on = (h: string) => route.path === h || (h !== '/dashboard' && route.path.startsWith(h)) ? 'page' as const : undefined;
  return (
    <nav className={cx('side', folded && 'folded')} aria-label="Main" ref={nav}>
      <div className="side-top">
        <a className="brand" href="#/dashboard" aria-label="Bytery, dashboard">
          {folded ? <Logo h={18} mark /> : <Logo h={18} />}
          {isDemo && !folded && <span className="mock-tag">demo</span>}
        </a>
        <Btn variant="ghost" iconOnly icon="fold" className="fold hide-phone" aria-label={folded ? 'Expand the menu' : 'Collapse the menu'} aria-expanded={!folded} title={folded ? 'Expand the menu' : 'Collapse the menu'} onClick={() => set({ folded: !folded })} />
      </div>
      <div className="nav">
        {NAV.map(([h, icon, label]) => (
          <a key={h} href={`#${h}`} aria-current={on(h)} aria-label={label} data-tip={folded ? label : undefined}><Icon n={icon} /><span className="lbl">{label}</span></a>
        ))}
        <h2>Projects</h2>
        {projects.map(p => {
          const n = asks[p.id] ?? 0, done = !n && (over[p.id] ?? 0) > (seen[p.id] ?? 0);
          const note = n ? `${n} ${n === 1 ? 'question needs' : 'questions need'} your answer` : done ? 'A run finished' : busy.includes(p.id) ? 'A task is running' : '';
          return (
            <a key={p.id} href={`#/p/${p.id}`} className="proj" aria-current={on(`/p/${p.id}`)} aria-label={note ? `${p.name}. ${note}` : p.name} data-tip={folded ? (note ? `${p.name}. ${note}` : p.name) : undefined}>
              <span className="pwrap"><ProjectMark p={p} />{n > 0 ? <span className="pbadge ask"><Tick v={n} /></span> : done ? <span className="pbadge done" /> : null}</span>
              <span className="lbl">{p.name}</span>
              {busy.includes(p.id) && <span className="live" role="img" aria-label="A task is running" title="A task is running" />}
            </a>
          );
        })}
        <a href="#/new" className="new-project" aria-current={on('/new')} aria-label="New project" data-tip={folded ? 'New project' : undefined}><Icon n="plus" /><span className="lbl">New project</span></a>
      </div>
    </nav>
  );
});

function Top({ crumb, levels }: { crumb: ReactNode; levels: boolean }) {
  const verbosity = useStore(s => s.verbosity), theme = useStore(s => s.theme), chat = useStore(s => s.chat), asking = useOpenQuestions().length;
  // The bell is the one place that says someone is waiting for you, on every screen. It leads to the questions.
  const toQuestions = () => { go('/dashboard'); requestAnimationFrame(() => document.querySelector<HTMLElement>('.q')?.scrollIntoView({ block: 'center', behavior: 'smooth' })); };
  return (
    <header className="top">
      <Btn variant="ghost" iconOnly icon="menu" className="only-phone" aria-label="Open menu" onClick={() => set({ side: true })} />
      <div className="crumb">{crumb}</div><span className="sp" />
      {levels && <Seg className="hide-phone" label="How much agents show" value={verbosity} options={VERBS} onChange={v => set({ verbosity: v })} />}
      <Btn className="hide-phone" icon="search" aria-label="Search, Control K" onClick={() => set({ palette: true })}><span className="muted">Search</span><kbd>Ctrl K</kbd></Btn>
      <Btn variant="ghost" iconOnly icon="search" className="only-phone" aria-label="Search" onClick={() => set({ palette: true })} />
      <Btn variant="ghost" iconOnly icon="bell" className={cx('bell', asking > 0 && 'on')} aria-label={asking ? `${asking} ${asking === 1 ? 'question needs' : 'questions need'} your answer` : 'Nothing needs your answer'} title={asking ? 'Answer the crew' : 'Nothing needs your answer'} onClick={toQuestions}>{asking > 0 && <span className="badge"><Tick v={asking} /></span>}</Btn>
      <Btn variant="ghost" iconOnly icon={theme === 'dark' ? 'sun' : 'moon'} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => set({ theme: theme === 'dark' ? 'light' : 'dark' })} />
      <Btn variant={chat ? undefined : 'ghost'} iconOnly icon="chat" aria-label="Chat with the chief of staff" aria-pressed={chat} title="Press c" onClick={() => set({ chat: !chat })} />
      <a className="btn ghost icon" href="#/settings" aria-label="Settings" title="Settings"><Icon n="gear" /></a>
    </header>
  );
}

function Login() {
  const [pw, setPw] = useState('');
  return (
    <div className="gate">
      <form className="panel gate-box" onSubmit={e => e.preventDefault()}>
        <h1 aria-label="Bytery"><Logo h={28} /></h1>
        <p className="muted">This server asks for its password once per browser.</p>
        <TextField label="Password" id="pw" type="password" autoFocus autoComplete="current-password" value={pw} onChange={setPw} />
        <Btn variant="primary" type="submit" disabled={!pw} onClick={() => api.login(pw)}>Sign in</Btn>
      </form>
    </div>
  );
}

/** Before the first snapshot: say what is happening instead of showing a blank page. */
function Boot() {
  const conn = useStore(s => s.conn);
  const down = conn === 'reconnecting';
  return (
    <div className="gate">
      <div className="gate-box plain" role="status">
        <Logo h={28} className={down ? undefined : 'breathe'} />
        <h1>{down ? (isDemo ? 'The recording did not load' : 'Cannot reach the Bytery server') : isDemo ? 'Loading the recording' : 'Connecting to Bytery'}</h1>
        {down && <p className="muted">{isDemo ? 'Check your connection and reload the page.' : 'Start it with "npm start" in the Bytery folder. This page keeps trying and connects on its own.'}</p>}
        {down && isDemo && <Btn onClick={() => location.reload()}>Reload</Btn>}
      </div>
    </div>
  );
}

const Problem = ({ title, what, children }: { title: string; what: string; children: ReactNode }) => (
  <div className="page"><PageHead title={title} /><div className="gap-top"><Empty panel title={what}>{children}</Empty></div></div>
);
/** A screen that throws, or whose code did not download, says so and leaves the rest of the app working. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <Problem title="This screen could not be shown" what="Something on this screen failed to load.">Nothing was lost: your projects and runs are on the server. <button type="button" className="link" onClick={() => location.reload()}>Reload the page</button></Problem>
      : this.props.children;
  }
}

export function App() {
  rendered('App');
  const route = useRoute();
  const ready = useStore(s => s.snap !== null), conn = useStore(s => s.conn), side = useStore(s => s.side), folded = useStore(s => s.folded);
  // Said only when it is a problem: a real runner with no Claude login cannot start anything.
  const noClaude = useStore(s => !!s.snap && !s.snap.meta.demo && s.snap.meta.runner !== 'fake' && s.snap.meta.claude !== 'connected');
  const view = useRef<HTMLElement>(null), first = useRef(true);
  const [a, b, c] = route.parts;
  // Only the project and task this route shows: a message about any other one does not render the shell.
  const task = useStore(s => a === 'run' ? s.snap?.tasks.find(t => t.id === b) : undefined);
  const pid = a === 'p' ? b : task?.projectId;
  const project = useStore(s => pid ? s.snap?.projects.find(p => p.id === pid) : undefined);

  // Resolve the route to a view, a breadcrumb and what the chief of staff can see.
  let el: ReactNode, crumb: ReactNode, title: string, ctx: ChatCtx = { label: 'all projects' };
  if (a === 'p') {
    if (!project) { el = <Problem title="Not found" what={`There is no project called ${b ?? ''}.`}><a className="link" href="#/dashboard">Back to the dashboard</a></Problem>; crumb = 'Not found'; title = 'Not found'; }
    else {
      el = <Board p={project} />;
      crumb = <><a href="#/dashboard">Projects</a><span className="faint">/</span><span>{project.name}</span></>;
      title = project.name;
      ctx = { label: project.name, projectId: project.id };
    }
  } else if (a === 'settings') {
    el = <Settings parts={route.parts.slice(1)} />;
    crumb = 'Settings'; title = 'Settings';
  } else if (a === 'run' && b) {
    el = <Run id={b} key={b} />;
    crumb = <>{project && <><a href={`#/p/${project.id}`}>{project.name}</a><span className="faint">/</span></>}<span className="mono">{b}</span></>;
    title = b;
    if (task) ctx = { label: `${project?.name ?? ''} / ${task.id}`, projectId: task.projectId, taskId: task.id };
  } else {
    const V: Record<string, [ReactNode, string]> = { new: [<NewProject />, 'New project'], activity: [<Activity />, 'Activity'], stats: [<Stats />, 'Stats'] };
    [el, title] = V[a ?? ''] ?? [<Dashboard />, 'Dashboard'];
    crumb = title;
  }

  useEffect(() => { document.title = `${title} - Bytery`; }, [title]);
  // Opening a project's board clears its "a run finished" mark.
  useEffect(() => { if (a === 'p' && b) set({ seen: { ...get().seen, [b]: Date.now() } }); }, [a, b, task?.state]);
  // Old addresses: the project tabs and the screens that became settings tabs.
  useEffect(() => {
    const to = MOVED[route.path] ?? (a === 'p' && b && c ? `/settings/p/${b}/${c === 'settings' ? 'general' : c === 'docs' ? 'direction' : c}` : null);
    if (to) location.replace('#' + to);
  }, [route.path, a, b, c]);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => LATER.forEach(load => void load().catch(() => {})), 1500);
    return () => clearTimeout(t);
  }, [ready]);
  // After a route change: close the phone menu, scroll up and move focus to the new heading.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (get().side) set({ side: false });
    const v = view.current;
    if (!v) return;
    v.scrollTop = 0;
    (v.querySelector('h1') as HTMLElement | null ?? v).focus({ preventScroll: true });
  }, [route.path]);

  // Keyboard: Ctrl or Cmd K, 1 2 3, c, Esc, and "g" then a letter to jump.
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      const s = get();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); set({ palette: !s.palette }); return; }
      if (s.palette) return;
      const t = e.target instanceof HTMLElement ? e.target : document.body;
      if (e.key === 'Escape') {
        if (document.querySelector(':popover-open')) return;
        if (s.side) set({ side: false });
        else if (s.chat) set({ chat: false });
        else if (t.matches('input,textarea,select')) t.blur();
        return;
      }
      if (t.matches('input,textarea,select,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (g && Date.now() - g < 1200 && JUMP[e.key]) { g = 0; e.preventDefault(); go(JUMP[e.key]!); return; }
      g = 0;
      if (e.key === 'g') g = Date.now();
      else if ((e.key === '1' || e.key === '2' || e.key === '3') && hasLevels(location.hash.slice(1))) set({ verbosity: Number(e.key) as 1 | 2 | 3 });
      else if (e.key === 'c') set({ chat: !s.chat });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  if (conn === 'login') return <><Login /><Toasts /></>;
  if (!ready) return <Boot />;
  return (
    <>
      <a className="skip" href="#view" onClick={e => { e.preventDefault(); view.current?.focus(); }}>Skip to content</a>
      <div className={cx('app', side && 'side-open', folded && 'side-folded')}>
        <Sidebar route={route} open={side} />
        <div className="scrim" onClick={() => set({ side: false })} />
        <div className="main">
          <Top crumb={crumb} levels={hasLevels(route.path)} />
          {isDemo && (
            <div className="banner demo" role="note">
              <span className="dot run" /><span>This is a recording. Nothing here is running.</span><span className="sp" />
              <Btn variant="ghost" icon="retry" aria-label="Replay the run" onClick={() => { transport.replay?.(); toast('Replaying from the first handoff'); go('/run/LED-14'); }}><span className="hide-phone">Replay the run</span></Btn>
            </div>
          )}
          {noClaude && <div className="banner warn" role="alert"><span className="dot bad" /><span>Claude Code is not logged in on this machine, so no task can start. Run <code>claude</code> in a terminal and sign in with your subscription.</span></div>}
          {conn === 'reconnecting' && <div className="banner warn" role="alert"><span className="spin" aria-hidden="true" /><span>Reconnecting to the server. What you see may be out of date, and changes will not save until it is back.</span></div>}
          <main className="view" id="view" tabIndex={-1} ref={view}>
            <div className={hasViewTransitions ? 'view-in' : 'view-in fade'} key={route.path}>
              <Guard><Suspense fallback={<div className="page"><Skeleton label="Loading this screen" rows={5} /></div>}>{el}</Suspense></Guard>
            </div>
          </main>
        </div>
        <Chat ctx={ctx} />
      </div>
      <Palette />
      <Toasts />
      <Tips />
    </>
  );
}
