/** One question from the crew, answered in place: numbered choices, or your own words. */
import { memo, useState } from 'react';
import type { Question } from '../core.ts';
import { api } from '../api.ts';
import { toast } from '../store.ts';
import { cx, nameOf } from '../lib.ts';
import { Avatar, Btn, Icon, useAgents } from './ui.tsx';

export const QuestionCard = memo(function QuestionCard({ q, leaving = false, fresh = false }: { q: Question; leaving?: boolean; fresh?: boolean }) {
  const ag = useAgents(), from = ag[q.from];
  const [choice, setChoice] = useState<number | 'own' | null>(null), [own, setOwn] = useState('');
  const ready = choice !== null && (choice !== 'own' || own.trim() !== '');
  const answer = () => api.answer(q.id, choice!, choice === 'own' ? own.trim() : undefined).then(() => toast(`Answered. ${q.taskId} is back in the queue.`));
  return (
    <form className={cx('panel q', leaving && 'leave', fresh && 'enter')} data-flip={q.id} inert={leaving} aria-label={`Question from ${from?.role ?? q.from} on ${q.taskId}`} onSubmit={e => e.preventDefault()}>
      <div className="q-head">
        <Avatar id={q.from} size={28} /><b className="px">{from?.role ?? q.from}</b><span className="muted">{from?.name}</span><span className="sp" />
        {q.needsHuman && <span className="chip warn"><Icon n="shield" />Your call only</span>}
        <a className="chip mono" href={`#/run/${q.taskId}`}>{q.taskId}</a>
      </div>
      <h2>{q.short}</h2>
      {q.detail && <details><summary>Details</summary><p>{q.detail}</p></details>}
      {q.suggestion && <div className="sol"><Avatar id="chief" size={22} /><span><b>{nameOf(ag, 'chief', 'Chief')} suggests:</b> {q.suggestion}</span></div>}
      <div className="opts" role="radiogroup" aria-label="Your answer">
        {q.options.map((o, k) => (
          <label className="opt" key={k}><input type="radio" name={q.id} checked={choice === k} onChange={() => setChoice(k)} /><span className="k">{k + 1}</span><span>{o}</span></label>
        ))}
        <label className="opt"><input type="radio" name={q.id} checked={choice === 'own'} onChange={() => setChoice('own')} /><span className="k">{q.options.length + 1}</span><span>Type my own answer</span></label>
        {choice === 'own' && <input className="input own" placeholder="Your answer" aria-label="Your answer" value={own} autoFocus onChange={e => setOwn(e.target.value)} />}
      </div>
      <div className="q-foot">
        <Btn variant="primary" type="submit" disabled={!ready} onClick={answer}>Answer and requeue</Btn>
        <Btn variant="ghost" onClick={() => api.dismiss(q.id).then(() => toast('Dismissed. Nothing reruns.'))}>Dismiss</Btn>
      </div>
    </form>
  );
});

