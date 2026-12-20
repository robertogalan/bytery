/** Hash router. Route changes run inside a view transition so the old view blurs out and the new one in. */
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { reducedMotion as reduced } from './lib.ts';

export interface Route { path: string; parts: string[] }
const parse = (): Route => {
  const path = location.hash.replace(/^#/, '') || '/dashboard';
  return { path, parts: path.split('/').filter(Boolean) };
};

let current = parse();
const subs = new Set<() => void>();
type VTDoc = Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } };
export const hasViewTransitions = typeof (document as VTDoc).startViewTransition === 'function';

window.addEventListener('hashchange', () => {
  const next = parse();
  if (next.path === current.path) return;
  const prev = current;
  const commit = () => { current = next; subs.forEach(f => f()); };
  const doc = document as VTDoc;
  if (doc.startViewTransition && !reduced() && document.visibilityState === 'visible') {
    // A newer navigation skips the one in flight: its callback still runs, so the view always ends on the last route.
    const vt = doc.startViewTransition(() => {
      flushSync(commit);
      // Back from a run: its heading glides into the card it came from.
      const ttl = prev.parts[0] === 'run' ? document.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(prev.parts[1] ?? '')}"] .ttl`) : null;
      if (!ttl) return;
      ttl.style.viewTransitionName = 'task-title';
      void vt.finished.finally(() => { ttl.style.viewTransitionName = ''; });
    });
    // A skipped transition rejects `ready`. That is the expected outcome of fast navigation, not an error.
    vt.ready.catch(() => {});
  } else commit();
});

export function useRoute(): Route {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => current);
}
export const go = (path: string) => { location.hash = '#' + path; };
