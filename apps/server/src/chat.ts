/** The chat sidebar: a read-only run of the Chief of staff with the state in view as context. */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { ChatMessage } from '@bytery/core';
import type { Engine } from './engine.ts';
import type { Store } from './store.ts';

export function createChat(o: { store: Store; engine: Engine; dataDir: string }) {
  const { store, engine } = o;
  const msg = (who: ChatMessage['who'], text: string) => store.put('chat', { id: `c-${randomUUID().slice(0, 8)}`, who, text, ts: Date.now() });

  function context(projectId?: string, taskId?: string): string {
    const task = taskId ? store.get('tasks', taskId) : null;
    const project = store.get('projects', task?.projectId ?? projectId ?? '');
    const tasks = store.all('tasks').filter(t => !project || t.projectId === project.id);
    const out = [project ? `Project in view: ${project.name}. ${project.desc}` : `Projects: ${store.all('projects').map(p => p.name).join(', ') || 'none yet'}`];
    if (project?.direction) out.push(`## Project direction\n${project.direction}`);
    out.push(`## Tasks\n${tasks.slice(-40).map(t => `- ${t.id} "${t.title}": ${t.state}${t.at ? ` at ${t.at}` : ''}, round ${t.round}, ${t.turns} turns${t.needs ? `, needs: ${t.needs}` : ''}`).join('\n') || 'None.'}`);
    if (task) out.push(`## Task in view: ${task.id}\nIntent: ${task.intent}\nCriteria:\n${task.criteria.map(c => `- ${c.text}: ${c.met === null ? 'not checked' : c.met ? 'met' : 'not met'}`).join('\n')}\nLatest headlines:\n${store.eventsOf(task.id, 1).slice(-15).map(e => `- ${e.who}: ${e.text}`).join('\n')}`);
    const decisions = store.all('decisions').filter(d => !project || d.projectId === project.id).slice(-20);
    if (decisions.length) out.push(`## Decisions log\n${decisions.map(d => `- ${d.text}`).join('\n')}`);
    const open = store.all('questions').filter(q => q.status === 'open');
    if (open.length) out.push(`## Open questions in the Inbox\n${open.map(q => `- ${q.taskId} (${q.from}): ${q.short}`).join('\n')}`);
    return out.join('\n\n');
  }

  return {
    /** Stores the user's message and returns it. The reply arrives later as an upsert on `chat`. */
    send(text: string, projectId?: string, taskId?: string): { message: ChatMessage; reply: Promise<ChatMessage> } {
      const history = store.all('chat').slice(-10).map(m => `${m.who === 'you' ? 'User' : 'You'}: ${m.text}`).join('\n');
      const message = msg('you', text);
      const chief = store.get('agents', 'chief')!;
      const reply = engine.withSlot(() => engine.runAgent('chief', {
        prompt: `${context(projectId, taskId)}${history ? `\n\n## Earlier in this chat\n${history}` : ''}\n\n## Chat\n${text}`,
        system: `${chief.soul}\nYou are talking with the user in Bytery's chat sidebar. Answer from the context you were given, in plain text, in one to four sentences. You cannot change anything from here: say which button or screen does what they ask.`,
        cwd: path.join(o.dataDir, 'chat'), readOnly: true, maxTurns: 6,
        runDir: path.join(o.dataDir, 'runs', 'chat', String(Date.now())),
        // Chat stays out of the activity log: only guardrail hits would be written, with no task attached.
        at: { projectId: projectId ?? null, taskId: null, round: null, stage: null },
      })).then(r => msg('chief', r.ok && r.text.trim() ? r.text.trim() : `I could not answer: ${r.error ?? 'no reply'}.`), e => msg('chief', `I could not answer: ${e instanceof Error ? e.message : e}.`));
      return { message, reply };
    },
  };
}
