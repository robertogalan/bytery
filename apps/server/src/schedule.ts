import type { Schedule } from './ports.ts';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type Parsed =
  | { kind: 'daily'; h: number; m: number }
  | { kind: 'weekly'; day: number; h: number; m: number }
  | { kind: 'hourly' }
  | { kind: 'every'; n: number; unit: 'm' | 'h' };

function parseTime(s: string | undefined): { h: number; m: number } | null {
  const t = /^(\d{1,2}):(\d{2})$/.exec(s ?? '');
  if (!t) return null;
  const h = Number(t[1]);
  const m = Number(t[2]);
  return h < 24 && m < 60 ? { h, m } : null;
}

function parse(spec: string): Parsed | null {
  const w = spec.trim().toLowerCase().split(/\s+/);
  if (w[0] === 'hourly' && w.length === 1) return { kind: 'hourly' };
  if (w[0] === 'daily' && w.length === 2) {
    const t = parseTime(w[1]);
    return t && { kind: 'daily', ...t };
  }
  if (w[0] === 'weekly' && w.length === 3) {
    const day = DAYS.indexOf(w[1]);
    const t = parseTime(w[2]);
    return day >= 0 && t ? { kind: 'weekly', day, ...t } : null;
  }
  if (w[0] === 'every' && w.length === 2) {
    const e = /^(\d+)([mh])$/.exec(w[1]);
    const n = e ? Number(e[1]) : 0;
    return e && n > 0 && Number.isSafeInteger(n) ? { kind: 'every', n, unit: e[2] as 'm' | 'h' } : null;
  }
  return null;
}

export function parseSchedule(spec: string): Schedule | null {
  const p = parse(spec);
  if (!p) return null;
  return {
    next(from) {
      if (p.kind === 'every') return new Date(from.getTime() + p.n * (p.unit === 'm' ? 60_000 : 3_600_000));
      const d = new Date(from);
      if (p.kind === 'hourly') {
        d.setMinutes(0, 0, 0);
        d.setHours(d.getHours() + 1);
        return d;
      }
      // Calendar setters (not fixed 24 h steps) keep the wall-clock time across daylight saving changes.
      d.setHours(p.h, p.m, 0, 0);
      if (p.kind === 'weekly') d.setDate(d.getDate() + ((p.day - d.getDay() + 7) % 7));
      if (d <= from) d.setDate(d.getDate() + (p.kind === 'weekly' ? 7 : 1));
      return d;
    },
  };
}

export function describeSchedule(spec: string): string {
  const p = parse(spec);
  if (!p) return 'Not a valid schedule';
  if (p.kind === 'hourly') return 'Every hour';
  if (p.kind === 'every') {
    const unit = p.unit === 'm' ? 'minute' : 'hour';
    return p.n === 1 ? `Every ${unit}` : `Every ${p.n} ${unit}s`;
  }
  const time = `${String(p.h).padStart(2, '0')}:${String(p.m).padStart(2, '0')}`;
  return p.kind === 'daily' ? `Every day at ${time}` : `Every ${DAY_NAMES[p.day]} at ${time}`;
}
