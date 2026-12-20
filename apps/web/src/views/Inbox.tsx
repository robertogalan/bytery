import { useMemo, useRef, useState } from 'react';
import type { Question } from '../core.ts';
import { api } from '../api.ts';
import { toast, useList } from '../store.ts';
import { cx } from '../lib.ts';
import { useFlip, useFresh, usePresence } from '../components/hooks.ts';
import { Avatar, Btn, Empty, Icon, useAgents } from '../components/ui.tsx';

const keyOf = (q: Question) => q.id;

function Card({ q, leaving, fresh }: { q: Question; leaving: boolean; fresh: boolean }) {
  const ag = useAgents(), from = ag[q.from];
  const [choice, setChoice] = useState<number | 'own' | null>(null), [own, setOwn] = useState('');
  const ready = choice !== null && (choice !== 'own' || own.trim() !== '');
  const answer = () => api.answer(q.id, choice!, choice === 'own' ? own.trim() : undefined).then(() => toast(`Answered. ${q.taskId} is back in the queue.`));
  return (
    <form className={cx('panel q', leaving && 'leave', fresh && 'enter')} data-flip={q.id} inert={leaving} onSubmit={e => { e.preventDefault(); if (ready) (e.currentTarget.querySelector('.btn.primary') as HTMLButtonElement).click(); }}>
      <div className="q-head">
        <Avatar id={q.from} size={28} /><b className="px">{from?.name ?? q.from}</b><span className="muted">{from?.role}</span><span className="sp" />
        {q.needsHuman && <span className="chip warn"><Icon n="shield" />Your call only</span>}
        <a className="chip mono" href={`#/run/${q.taskId}`}>{q.taskId}</a>
      </div>
      <h2>{q.short}</h2>
      {q.detail && <details><summary>Details</summary><p>{q.detail}</p></details>}
      {q.suggestion && <div className="sol"><Avatar id="chief" size={22} /><span><b>{ag.chief?.name ?? 'Chief'} suggests:</b> {q.suggestion}</span></div>}
      <div className="opts" role="radiogroup" aria-label="Your answer">
        {q.options.map((o, k) => (
          <label className="opt" key={k}><input type="radio" name={q.id} checked={choice === k} onChange={() => setChoice(k)} /><span className="k">{k + 1}</span><span>{o}</span></label>
        ))}
        <label className="opt"><input type="radio" name={q.id} checked={choice === 'own'} onChange={() => setChoice('own')} /><span className="k">{q.options.length + 1}</span><span>Type my own answer</span></label>
        {choice === 'own' && <input className="input own" placeholder="Your answer" aria-label="Your answer" value={own} autoFocus onChange={e => setOwn(e.target.value)} />}
      </div>
      <div className="q-foot">
        <Btn variant="primary" disabled={!ready} onClick={answer}>Answer and requeue</Btn>
        <Btn variant="ghost" onClick={() => api.dismiss(q.id).then(() => toast('Dismissed. Nothing reruns.'))}>Dismiss</Btn>
      </div>
    </form>
  );
}

export function Inbox() {
  const all = useList('questions'), ag = useAgents();
  const open = useMemo(() => all.filter(q => q.status === 'open').sort((a, b) => b.createdAt - a.createdAt), [all]);
  const shown = usePresence(open, keyOf, 240);
  const fresh = useFresh(open.map(keyOf));
  const ref = useRef<HTMLDivElement>(null);
  useFlip(ref);
  return (
    <div className="page inbox">
      <h1 tabIndex={-1}>Inbox</h1>
      <p className="sub">One question per task. {ag.chief?.name ?? 'The chief of staff'} answers what it can before anything lands here.</p>
      <div className="gap-top" ref={ref}>
        {shown.map(({ item, leaving }) => <Card key={item.id} q={item} leaving={leaving} fresh={fresh(item.id)} />)}
        {!shown.length && <div className="panel enter"><Empty title="Nothing needs you.">The crew is working. Questions show up here as cards you can answer with one tap.</Empty></div>}
      </div>
    </div>
  );
}
