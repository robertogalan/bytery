/** The chat sidebar with the Chief of staff. It knows which project or task is on screen. */
import { useEffect, useRef, useState } from 'react';
import { api, errText } from '../api.ts';
import { set, toast, useList, useStore } from '../store.ts';
import { cx } from '../lib.ts';
import { useExit, useFresh, useReturnFocus } from './hooks.ts';
import { Avatar, Btn, trapTab, useAgents } from './ui.tsx';

export interface ChatCtx { label: string; projectId?: string; taskId?: string }

export function Chat({ ctx }: { ctx: ChatCtx }) {
  const open = useStore(s => s.chat), log = useList('chat'), chief = useAgents().chief;
  const { mounted, leaving } = useExit(open);
  const [text, setText] = useState(''), [from, setFrom] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const fresh = useFresh(log.map(m => m.id));
  const name = chief?.name ?? 'Chief', role = chief?.role ?? 'Chief of staff';

  useReturnFocus(open, '.chat');
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  // The reply arrives as a chat upsert. Show the typing dots until a message from the chief lands after ours.
  const waiting = from !== null && !log.slice(from).some(m => m.who === 'chief');
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setFrom(null), 60000);
    return () => clearTimeout(t);
  }, [waiting]);

  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [log.length, waiting, mounted]);

  if (!mounted) return null;
  function send() {
    const t = text.trim();
    if (!t) return;
    setText(''); setFrom(log.length);
    api.chat(t, { projectId: ctx.projectId, taskId: ctx.taskId }).catch(e => { setFrom(null); setText(t); toast(errText(e), 'error'); });
  }
  return (
    // Tab stays inside the chat while it has the focus; Esc closes it and hands the focus back.
    <aside className={cx('chat', leaving && 'leave')} aria-label={`Chat with ${name}, ${role}`} onKeyDown={trapTab}>
      <div className="chat-head"><Avatar id="chief" size={28} /><b className="px">{name}</b><span className="muted">{role}</span><span className="sp" /><Btn variant="ghost" iconOnly icon="x" aria-label="Close chat" title="Esc" onClick={() => set({ chat: false })} /></div>
      <div className="chat-log" ref={box} role="log" aria-live="polite" aria-label="Messages">
        {log.map(m => <div className={cx('msg', m.who === 'you' && 'you', fresh(m.id) && 'enter')} key={m.id}>{m.who !== 'you' && <Avatar id="chief" size={24} />}<p>{m.text}</p></div>)}
        {!log.length && <p className="chat-empty">Ask {name} how a task is going, or steer one in your own words.</p>}
        {waiting && <div className="msg enter"><Avatar id="chief" size={24} /><p className="typing" role="img" aria-label={`${name} is writing`}><i /><i /><i /></p></div>}
      </div>
      <div className="chat-ctx">{name} sees: {ctx.label}</div>
      <form className="chat-form" onSubmit={e => { e.preventDefault(); send(); }}>
        <input className="input" ref={input} value={text} onChange={e => setText(e.target.value)} placeholder="Ask or steer in your own words" aria-label={`Message ${name}`} autoComplete="off" />
        <Btn variant="primary" type="submit" disabled={!text.trim()}>Send</Btn>
      </form>
    </aside>
  );
}
