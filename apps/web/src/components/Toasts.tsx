import { useStore } from '../store.ts';
import type { Toast } from '../store.ts';
import { cx } from '../lib.ts';
import { usePresence } from './hooks.ts';
import { Icon } from './ui.tsx';

const keyOf = (t: Toast) => String(t.id);

export function Toasts() {
  const toasts = useStore(s => s.toasts);
  const shown = usePresence(toasts, keyOf, 180);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {shown.map(({ item, leaving }) => <div className={cx('toast', item.kind, leaving && 'leave')} key={item.id}>{item.kind === 'error' && <Icon n="x" />}{item.text}</div>)}
    </div>
  );
}
