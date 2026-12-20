/** The shell: sidebar, top bar, the routed view, the chat. Only the view animates on a route change. */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from './api.ts';
import { go, hasViewTransitions, useRoute } from './router.ts';
import type { Route } from './router.ts';
import { get, set, toast, useList, useStore } from './store.ts';
import { isDemo, transport } from './transport.ts';
import { VERB, asset, cx } from './lib.ts';
import { Chat } from './components/Chat.tsx';
import type { ChatCtx } from './components/Chat.tsx';
import { Palette } from './components/Palette.tsx';
import { Toasts } from './components/Toasts.tsx';
import { Btn, Empty, Icon, Seg, Tick } from './components/ui.tsx';
import type { IconName } from './components/ui.tsx';
import { Activity } from './views/Activity.tsx';
import { Crew } from './views/Crew.tsx';
import { Dashboard } from './views/Dashboard.tsx';
import { Evals } from './views/Evals.tsx';
import { Guardrails } from './views/Guardrails.tsx';
import { Inbox } from './views/Inbox.tsx';
import { NewProject } from './views/New.tsx';
import { Automations, Board, Docs } from './views/Project.tsx';
import { Run } from './views/Run.tsx';
import { Settings } from './views/Settings.tsx';
import { Stats } from './views/Stats.tsx';

const NAV: [string, IconName, string][] = [['/dashboard', 'home', 'Dashboard'], ['/inbox', 'inbox', 'Inbox'], ['/activity', 'activity', 'Activity'], ['/crew', 'crew', 'Crew'], ['/guardrails', 'shield', 'Guardrails'], ['/evals', 'flask', 'Evals'], ['/stats', 'stats', 'Stats']];
const JUMP: Record<string, string> = { d: '/dashboard', i: '/inbox', a: '/activity', c: '/crew', g: '/guardrails', e: '/evals', s: '/stats' };
const VERBS = ([1, 2, 3] as const).map(n => [n, VERB[n], `Press ${n}`] as const);

function Sidebar({ route }: { route: Route }) {
  const projects = useList('projects'), tasks = useList('tasks'), questions = useList('questions');
  const meta = useStore(s => s.snap?.meta);
  const open = questions.filter(q => q.status === 'open').length;
  const on = (h: string) => route.path === h || (h !== '/dashboard' && route.path.startsWith(h)) ? 'page' as const : undefined;
  const status = !meta ? ['', 'Not connected'] : meta.demo ? ['run', 'Recording. No server, no Claude.'] : meta.runner === 'fake' ? ['warn', 'Fake runner. No model is called.'] : meta.claude === 'connected' ? ['ok', 'Claude subscription connected'] : ['bad', 'Claude Code is not logged in'];
  return (
    <nav className="side" aria-label="Main">
      <a className="brand" href="#/dashboard" aria-label="Bytery, dashboard">
        <img src={asset('logo.webp')} width="24" height="24" alt="" /><span className="wordmark">Bytery</span>
        {isDemo && <span className="mock-tag">demo</span>}
      </a>
      <div className="nav">
        {NAV.map(([h, icon, label]) => (
          <a key={h} href={`#${h}`} aria-current={on(h)}><Icon n={icon} /><span>{label}</span>{h === '/inbox' && open > 0 && <span className="count" aria-label={`${open} open`}><Tick v={open} /></span>}</a>
        ))}
        <h2>Projects</h2>
        {projects.map(p => (
          <a key={p.id} href={`#/p/${p.id}`} aria-current={on(`/p/${p.id}`)}><span className="pk">{p.name[0]}</span><span>{p.name}</span>{tasks.some(t => t.projectId === p.id && t.state === 'Running') && <span className="live" title="A task is running" />}</a>
        ))}
        <a href="#/new" aria-current={on('/new')}><Icon n="plus" /><span>New project</span></a>
      </div>
      <div className="side-foot"><span className={`dot ${status[0]}`} /><span>{status[1]}</span></div>
    </nav>
  );
}

function Top({ crumb }: { crumb: ReactNode }) {
  const verbosity = useStore(s => s.verbosity), theme = useStore(s => s.theme), chat = useStore(s => s.chat);
  return (
    <header className="top">
      <Btn variant="ghost" iconOnly icon="menu" className="only-phone" aria-label="Open menu" onClick={() => set({ side: true })} />
      <div className="crumb">{crumb}</div><span className="sp" />
      <Seg className="hide-phone" label="How much agents show" value={verbosity} options={VERBS} onChange={v => set({ verbosity: v })} />
      <Btn className="hide-phone" icon="search" onClick={() => set({ palette: true })}><span className="muted">Search</span><kbd>Ctrl K</kbd></Btn>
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
      <form className="panel gate-box" onSubmit={e => { e.preventDefault(); (e.currentTarget.querySelector('.btn') as HTMLButtonElement).click(); }}>
        <img src={asset('logo.webp')} width="48" height="48" alt="" />
        <h1>Bytery</h1>
        <p className="muted">This server asks for its password once per browser.</p>
        <div className="field"><label htmlFor="pw">Password</label><input className="input" id="pw" type="password" autoFocus autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} /></div>
        <Btn variant="primary" disabled={!pw} onClick={() => api.login(pw)}>Sign in</Btn>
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

function NotFound({ what }: { what: string }) {
  return <div className="page"><h1 tabIndex={-1}>Not found</h1><div className="panel gap-top"><Empty title={what}><a className="link" href="#/dashboard">Back to the dashboard</a></Empty></div></div>;
}

export function App() {
  const route = useRoute();
  const ready = useStore(s => s.snap !== null), conn = useStore(s => s.conn), side = useStore(s => s.side);
  const projects = useList('projects'), tasks = useList('tasks');
  const view = useRef<HTMLElement>(null), first = useRef(true);
  const [a, b, c] = route.parts;

  // Resolve the route to a view, a breadcrumb and what the chief of staff can see.
  let el: ReactNode, crumb: ReactNode, title: string, ctx: ChatCtx = { label: 'all projects' };
  const project = a === 'p' ? projects.find(p => p.id === b) : undefined;
  const task = a === 'run' ? tasks.find(t => t.id === b) : undefined;
  if (a === 'p') {
    if (!project) { el = <NotFound what={`There is no project called ${b ?? ''}.`} />; crumb = 'Not found'; title = 'Not found'; }
    else {
      const tab = c === 'docs' || c === 'automations' || c === 'settings' ? c : 'board';
      el = tab === 'docs' ? <Docs p={project} /> : tab === 'automations' ? <Automations p={project} /> : tab === 'settings' ? <Settings p={project} /> : <Board p={project} />;
      crumb = tab === 'board' ? <><a href="#/dashboard">Projects</a><span className="faint">/</span><span>{project.name}</span></> : <><a href={`#/p/${project.id}`}>{project.name}</a><span className="faint">/</span><span>{tab === 'docs' ? 'Docs' : tab === 'automations' ? 'Automations' : 'Settings'}</span></>;
      title = tab === 'board' ? project.name : `${project.name}, ${tab}`;
      ctx = { label: project.name, projectId: project.id };
    }
  } else if (a === 'run' && b) {
    const p = projects.find(x => x.id === task?.projectId);
    el = <Run id={b} key={b} />;
    crumb = <>{p && <><a href={`#/p/${p.id}`}>{p.name}</a><span className="faint">/</span></>}<span className="mono">{b}</span></>;
    title = b;
    if (task) ctx = { label: `${p?.name ?? ''} / ${task.id}`, projectId: task.projectId, taskId: task.id };
  } else {
    const V: Record<string, [ReactNode, string]> = { new: [<NewProject />, 'New project'], inbox: [<Inbox />, 'Inbox'], activity: [<Activity />, 'Activity'], crew: [<Crew />, 'Crew'], guardrails: [<Guardrails />, 'Guardrails'], evals: [<Evals />, 'Evals'], stats: [<Stats />, 'Stats'] };
    [el, title] = V[a ?? ''] ?? [<Dashboard />, 'Dashboard'];
    crumb = title;
  }

  useEffect(() => { document.title = `${title} - Bytery`; }, [title]);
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
        if (s.side) set({ side: false });
        else if (s.chat) set({ chat: false });
        else if (t.matches('input,textarea,select')) t.blur();
        return;
      }
      if (t.matches('input,textarea,select,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (g && Date.now() - g < 1200 && JUMP[e.key]) { g = 0; e.preventDefault(); go(JUMP[e.key]!); return; }
      g = 0;
      if (e.key === 'g') g = Date.now();
      else if (e.key === '1' || e.key === '2' || e.key === '3') set({ verbosity: Number(e.key) as 1 | 2 | 3 });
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
        <Sidebar route={route} />
        <div className="scrim" onClick={() => set({ side: false })} />
        <div className="main">
          <Top crumb={crumb} />
          {isDemo && (
            <div className="banner demo" role="note">
              <span className="dot run" /><span>This is a recording. Nothing here is running.</span><span className="sp" />
              <Btn variant="ghost" icon="retry" aria-label="Replay the run" onClick={() => { transport.replay?.(); toast('Replaying from the first handoff'); go('/run/LED-14'); }}><span className="hide-phone">Replay the run</span></Btn>
            </div>
          )}
          {conn === 'reconnecting' && <div className="banner warn" role="alert"><span className="spin" aria-hidden="true" /><span>Reconnecting to the server. What you see may be out of date, and changes will not save until it is back.</span></div>}
          <main className="view" id="view" tabIndex={-1} ref={view}>
            <div className={hasViewTransitions ? 'view-in' : 'view-in fade'} key={route.path}>{el}</div>
          </main>
        </div>
        <Chat ctx={ctx} />
      </div>
      <Palette />
      <Toasts />
    </>
  );
}
