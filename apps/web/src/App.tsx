/** The shell: sidebar, top bar, the routed view, the chat. Only the view animates on a route change. */
import { Component, Suspense, lazy, memo, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from './api.ts';
import { go, hasViewTransitions, useRoute } from './router.ts';
import type { Route } from './router.ts';
import { derive, get, set, toast, useList, useOpenQuestions, useStore } from './store.ts';
import { isDemo, transport } from './transport.ts';
import { VERB, asset, cx, rendered } from './lib.ts';
import { Chat } from './components/Chat.tsx';
import type { ChatCtx } from './components/Chat.tsx';
import { useReturnFocus } from './components/hooks.ts';
import { Palette } from './components/Palette.tsx';
import { Toasts } from './components/Toasts.tsx';
import { Btn, Empty, Icon, PageHead, Seg, Skeleton, TextField, Tick } from './components/ui.tsx';
import type { IconName } from './components/ui.tsx';
import { Activity } from './views/Activity.tsx';
import { Dashboard } from './views/Dashboard.tsx';
import { Inbox } from './views/Inbox.tsx';
import { NewProject } from './views/New.tsx';
import { Automations, Board, Docs } from './views/Project.tsx';
import { Run } from './views/Run.tsx';

// Screens that are rarely the first one stay out of the first download. They are fetched once the app is idle,
// so opening one later does not flash a placeholder.
const LATER = [() => import('./views/Crew.tsx'), () => import('./views/Evals.tsx'), () => import('./views/Guardrails.tsx'), () => import('./views/Settings.tsx'), () => import('./views/Stats.tsx')] as const;
const Crew = lazy(LATER[0]), Evals = lazy(LATER[1]), Guardrails = lazy(LATER[2]), Settings = lazy(LATER[3]), Stats = lazy(LATER[4]);

const NAV: [string, IconName, string][] = [['/dashboard', 'home', 'Dashboard'], ['/inbox', 'inbox', 'Inbox'], ['/activity', 'activity', 'Activity'], ['/crew', 'crew', 'Crew'], ['/guardrails', 'shield', 'Guardrails'], ['/evals', 'flask', 'Evals'], ['/stats', 'stats', 'Stats']];
const JUMP: Record<string, string> = { d: '/dashboard', i: '/inbox', a: '/activity', c: '/crew', g: '/guardrails', e: '/evals', s: '/stats' };
const VERBS = ([1, 2, 3] as const).map(n => [n, VERB[n], `Press ${n}`] as const);
const EMPTY: never[] = [];
/** The level control only means something where agent lines are listed. */
const hasLevels = (path: string) => /^\/(run\/|activity)/.test(path);

const Sidebar = memo(function Sidebar({ route, open }: { route: Route; open: boolean }) {
  rendered('Sidebar');
  const projects = useList('projects'), asking = useOpenQuestions().length;
  const busy = useStore(s => derive('projects:running', s.snap?.tasks ?? EMPTY, l => [...new Set(l.filter(t => t.state === 'Running').map(t => t.projectId))]));
  const meta = useStore(s => s.snap?.meta);
  const nav = useRef<HTMLElement>(null);
  // On a phone the menu is a drawer: move the focus into it when it opens and back when it closes.
  useReturnFocus(open, '.side');
  useEffect(() => { if (open) nav.current?.querySelector<HTMLElement>('[aria-current=page], a')?.focus(); }, [open]);
  const on = (h: string) => route.path === h || (h !== '/dashboard' && route.path.startsWith(h)) ? 'page' as const : undefined;
  const status = !meta ? ['', 'Not connected'] : meta.demo ? ['run', 'Recording. No server, no Claude.'] : meta.runner === 'fake' ? ['warn', 'Fake runner. No model is called.'] : meta.claude === 'connected' ? ['ok', 'Claude subscription connected'] : ['bad', 'Claude Code is not logged in'];
  return (
    <nav className="side" aria-label="Main" ref={nav}>
      <a className="brand" href="#/dashboard" aria-label="Bytery, dashboard">
        <img src={asset('logo.webp')} width="24" height="24" alt="" /><span className="wordmark">Bytery</span>
        {isDemo && <span className="mock-tag">demo</span>}
      </a>
      <div className="nav">
        {NAV.map(([h, icon, label]) => (
          <a key={h} href={`#${h}`} aria-current={on(h)}><Icon n={icon} /><span>{label}</span>{h === '/inbox' && asking > 0 && <span className="count" aria-label={`${asking} open`}><Tick v={asking} /></span>}</a>
        ))}
        <h2>Projects</h2>
        {projects.map(p => (
          <a key={p.id} href={`#/p/${p.id}`} aria-current={on(`/p/${p.id}`)}><span className="pk" aria-hidden="true">{p.name[0]}</span><span>{p.name}</span>{busy.includes(p.id) && <span className="live" role="img" aria-label="A task is running" title="A task is running" />}</a>
        ))}
        <a href="#/new" aria-current={on('/new')}><Icon n="plus" /><span>New project</span></a>
      </div>
      <div className="side-foot"><span className={`dot ${status[0]}`} /><span>{status[1]}</span></div>
    </nav>
  );
});

function Top({ crumb, levels }: { crumb: ReactNode; levels: boolean }) {
  const verbosity = useStore(s => s.verbosity), theme = useStore(s => s.theme), chat = useStore(s => s.chat);
  return (
    <header className="top">
      <Btn variant="ghost" iconOnly icon="menu" className="only-phone" aria-label="Open menu" onClick={() => set({ side: true })} />
      <div className="crumb">{crumb}</div><span className="sp" />
      {levels && <Seg className="hide-phone" label="How much agents show" value={verbosity} options={VERBS} onChange={v => set({ verbosity: v })} />}
      <Btn className="hide-phone" icon="search" aria-label="Search, Control K" onClick={() => set({ palette: true })}><span className="muted">Search</span><kbd>Ctrl K</kbd></Btn>
      <Btn variant="ghost" iconOnly icon="search" className="only-phone" aria-label="Search" onClick={() => set({ palette: true })} />
      <Btn variant="ghost" iconOnly icon={theme === 'dark' ? 'sun' : 'moon'} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} onClick={() => set({ theme: theme === 'dark' ? 'light' : 'dark' })} />
      <Btn variant={chat ? undefined : 'ghost'} iconOnly icon="chat" aria-label="Chat with the chief of staff" aria-pressed={chat} title="Press c" onClick={() => set({ chat: !chat })} />
    </header>
  );
}

function Login() {
  const [pw, setPw] = useState('');
  return (
    <div className="gate">
      <form className="panel gate-box" onSubmit={e => e.preventDefault()}>
        <img src={asset('logo.webp')} width="48" height="48" alt="" />
        <h1>Bytery</h1>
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
        <img src={asset('logo.webp')} width="48" height="48" alt="" className={down ? undefined : 'breathe'} />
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
  const ready = useStore(s => s.snap !== null), conn = useStore(s => s.conn), side = useStore(s => s.side);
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
      const tab = c === 'docs' || c === 'automations' || c === 'settings' ? c : 'board';
      el = tab === 'docs' ? <Docs p={project} /> : tab === 'automations' ? <Automations p={project} /> : tab === 'settings' ? <Settings p={project} /> : <Board p={project} />;
      crumb = tab === 'board' ? <><a href="#/dashboard">Projects</a><span className="faint">/</span><span>{project.name}</span></> : <><a href={`#/p/${project.id}`}>{project.name}</a><span className="faint">/</span><span>{tab === 'docs' ? 'Docs' : tab === 'automations' ? 'Automations' : 'Settings'}</span></>;
      title = tab === 'board' ? project.name : `${project.name}, ${tab}`;
      ctx = { label: project.name, projectId: project.id };
    }
  } else if (a === 'run' && b) {
    el = <Run id={b} key={b} />;
    crumb = <>{project && <><a href={`#/p/${project.id}`}>{project.name}</a><span className="faint">/</span></>}<span className="mono">{b}</span></>;
    title = b;
    if (task) ctx = { label: `${project?.name ?? ''} / ${task.id}`, projectId: task.projectId, taskId: task.id };
  } else {
    const V: Record<string, [ReactNode, string]> = { new: [<NewProject />, 'New project'], inbox: [<Inbox />, 'Inbox'], activity: [<Activity />, 'Activity'], crew: [<Crew />, 'Crew'], guardrails: [<Guardrails />, 'Guardrails'], evals: [<Evals />, 'Evals'], stats: [<Stats />, 'Stats'] };
    [el, title] = V[a ?? ''] ?? [<Dashboard />, 'Dashboard'];
    crumb = title;
  }

  useEffect(() => { document.title = `${title} - Bytery`; }, [title]);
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
      <div className={cx('app', side && 'side-open')}>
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
    </>
  );
}
