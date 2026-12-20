/** Motion and list helpers. All of them step aside under prefers-reduced-motion. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { reducedMotion } from '../lib.ts';

const EASE = 'cubic-bezier(.16,1,.3,1)';

/**
 * Moves one highlight under the active child (segmented controls, tabs). Writes --sx and --sw on the
 * container; the stylesheet turns them into a transform, so nothing lays out while it slides.
 */
export function useSlider(ref: RefObject<HTMLElement | null>, active: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>(':scope > [aria-checked=true], :scope > [aria-selected=true], :scope > [aria-current=page]');
      el.style.setProperty('--sx', `${on ? on.offsetLeft : 0}px`);
      el.style.setProperty('--sw', String(on ? on.offsetWidth : 0));
    };
    place();
    const raf = requestAnimationFrame(() => el.classList.add('slide'));
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [ref, active]);
}

/** Keeps removed items in the list for a moment, flagged `leaving`, so they can animate out. */
export function usePresence<T>(items: T[], key: (t: T) => string, ms = 200): { item: T; leaving: boolean }[] {
  const [ghosts, setGhosts] = useState<{ item: T; index: number; k: string }[]>([]);
  const prev = useRef(items);
  useLayoutEffect(() => {
    if (prev.current === items) return;
    const keys = new Set(items.map(key));
    const gone = prev.current.map((item, index) => ({ item, index, k: key(item) })).filter(g => !keys.has(g.k));
    prev.current = items;
    if (!gone.length || reducedMotion()) return;
    setGhosts(g => [...g.filter(x => !keys.has(x.k)), ...gone]);
    setTimeout(() => setGhosts(g => g.filter(x => !gone.includes(x))), ms);
  }, [items, key, ms]);
  const out = items.map(item => ({ item, leaving: false }));
  const have = new Set(items.map(key));
  for (const g of [...ghosts].sort((a, b) => a.index - b.index)) {
    if (!have.has(g.k)) out.splice(Math.min(g.index, out.length), 0, { item: g.item, leaving: true });
  }
  return out;
}

/** FLIP: children marked data-flip glide to their new place when the list reorders or one leaves. */
export function useFlip(ref: RefObject<HTMLElement | null>) {
  const prev = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const base = root.getBoundingClientRect(), next = new Map<string, { x: number; y: number }>();
    const els = root.querySelectorAll<HTMLElement>('[data-flip]');
    if (els.length > 160) { prev.current = next; return; }
    const still = reducedMotion();
    els.forEach(el => {
      const r = el.getBoundingClientRect(), k = el.dataset.flip!;
      const p = { x: r.left - base.left + root.scrollLeft, y: r.top - base.top + root.scrollTop };
      next.set(k, p);
      const o = prev.current.get(k);
      if (!o || still || el.classList.contains('leave') || el.getAnimations().length) return;
      const dx = o.x - p.x, dy = o.y - p.y;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 280, easing: EASE });
    });
    prev.current = next;
  });
}

/** True for keys that showed up after the first render, for about half a second. New rows animate in; the first paint does not. */
export function useFresh(keys: string[]): (k: string) => boolean {
  const seen = useRef<Map<string, number> | null>(null);
  const now = performance.now();
  const first = seen.current === null;
  const map = seen.current ?? new Map<string, number>();
  // A whole page of rows at once ("show older") is a load, not news: it does not animate.
  const added = keys.filter(k => !map.has(k)), quiet = first || added.length > 24;
  for (const k of added) map.set(k, quiet ? -1e9 : now);
  useEffect(() => { seen.current = map; });
  return k => now - (map.get(k) ?? now) < 600;
}

/** Windowing for long lists: render `step` rows and add more on request. */
export function useWindow<T>(list: T[], from: 'start' | 'end', step = 300) {
  const [n, setN] = useState(step);
  const hidden = Math.max(0, list.length - n);
  return { shown: hidden ? (from === 'start' ? list.slice(0, n) : list.slice(-n)) : list, hidden, more: () => setN(x => x + step) };
}

/**
 * Remembers what had the focus when an overlay opened and gives it back when the overlay closes.
 * `within` is the overlay's selector: if the focus already moved somewhere else (a new screen's heading), it stays there.
 */
export function useReturnFocus(open: boolean, within: string) {
  const back = useRef<Element | null>(null), was = useRef(open);
  // Read during render: once the overlay is on screen its own autofocus has already taken the focus.
  if (open && !was.current) back.current = document.activeElement;
  was.current = open;
  useEffect(() => {
    if (open) return;
    const now = document.activeElement, b = back.current;
    back.current = null;
    if (b instanceof HTMLElement && b.isConnected && (!now || now === document.body || now.closest(within))) b.focus({ preventScroll: true });
  }, [open, within]);
}

/** Keeps a closing overlay mounted long enough to animate out. */
export function useExit(open: boolean, ms = 140): { mounted: boolean; leaving: boolean } {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    if (reducedMotion()) { setMounted(false); return; }
    const t = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(t);
  }, [open, ms]);
  return { mounted: open || mounted, leaving: !open && mounted };
}
