/** Hash router. Route changes run inside a view transition so the old view blurs out and the new one in. */
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

export interface Route { path: string; parts: string[] }
const parse = (): Route => {
  const path = location.hash.replace(/^#/, '') || '/dashboard';
  return { path, parts: path.split('/').filter(Boolean) };
};

let current = parse();
const subs = new Set<() => void>();
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
type VTDoc = Document & { startViewTransition?: (cb: () => void) => unknown };
export const hasViewTransitions = typeof (document as VTDoc).startViewTransition === 'function';

window.addEventListener('hashchange', () => {
  const next = parse();
  if (next.path === current.path) return;
  const commit = () => { current = next; subs.forEach(f => f()); };
  const doc = document as VTDoc;
  if (doc.startViewTransition && !reduced() && document.visibilityState === 'visible') {
    doc.startViewTransition(() => flushSync(commit));
  } else commit();
});

export function useRoute(): Route {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => current);
}
export const go = (path: string) => { location.hash = '#' + path; };
export const href = (path: string) => '#' + path;
