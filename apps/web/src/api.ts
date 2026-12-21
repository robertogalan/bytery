/** Typed helpers for every route in docs/ARCHITECTURE.md. Toggles, moves and snooze update the store first. */
import type {
  Agent, Automation, Autopilot, ChatMessage, Column, Decision, DeployProvider, EvalState, Guardrail, Project, Question,
  Skill, Snapshot, SteerAction, Task, TaskDetail,
} from './core.ts';
import { apply, get, patchLocal, pending, setDetail, toast } from './store.ts';
import { transport } from './transport.ts';

const req = <T>(method: string, path: string, body?: unknown) => transport.request<T>(method, path, body);
export const errText = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong.';

type ListKey = 'tasks' | 'projects' | 'questions' | 'agents' | 'skills' | 'guardrails' | 'automations' | 'autopilot' | 'decisions' | 'chat';
/** Put the server's answer in the store. The same row also arrives over the socket; applying it twice is harmless. */
function land<T extends { id: string }>(k: ListKey, p: Promise<T>): Promise<T> {
  return p.then(v => { apply({ t: 'upsert', k, v: v as T & Record<string, unknown> }); return v; });
}
/** Change the store now, send the request, and put the old row back with a toast if it fails. */
async function optimistic<T extends { id: string }>(k: ListKey, id: string, patch: Record<string, unknown>, call: () => Promise<T>): Promise<boolean> {
  const key = `${k}:${id}`, prev = patchLocal(k, id, patch), mine = { ...pending.get(key), ...patch };
  pending.set(key, mine);
  // Only the newest change to a row lands the server's answer or rolls back; an older one just reports.
  const settle = (row: unknown) => { if (pending.get(key) !== mine) return; pending.delete(key); if (row) apply({ t: 'upsert', k, v: row as { id: string } & Record<string, unknown> }); };
  try { settle(await call()); return true; } catch (e) {
    settle(prev);
    toast(errText(e), 'error');
    return false;
  }
}

export const api = {
  health: () => req<{ ok: true; version: string }>('GET', '/api/health'),
  state: () => req<Snapshot>('GET', '/api/state'),
  login: (password: string) => req<unknown>('POST', '/api/login', { password }),
  recording: (taskId: string) => req<unknown>('GET', `/api/recording/${taskId}`),
  /** Heavy per-task data. Fetched when a run screen opens; live events and steps keep it fresh after that. */
  loadDetail: (id: string) => req<TaskDetail>('GET', `/api/tasks/${id}`).then(d => { setDetail(d); return d; }),

  createProject: (body: { name: string; desc?: string; repo?: string; intent?: string; deployProvider?: DeployProvider }) => land('projects', req<Project>('POST', '/api/projects', body)),
  patchProject: (id: string, patch: Partial<Omit<Project, 'id' | 'key' | 'seq'>>) => land('projects', req<Project>('PATCH', `/api/projects/${id}`, patch)),
  patchProjectNow: (id: string, patch: Partial<Omit<Project, 'id' | 'key' | 'seq'>>) => optimistic('projects', id, patch, () => req<Project>('PATCH', `/api/projects/${id}`, patch)),
  deleteProject: (id: string) => req<{ ok: true }>('DELETE', `/api/projects/${id}`).then(r => { apply({ t: 'remove', k: 'projects', id }); return r; }),
  connectProvider: (id: DeployProvider) => req<{ url: string }>('POST', `/api/providers/${id}/connect`),
  putSharedSecrets: (provider: DeployProvider, values: Record<string, string>) => req<{ ok: true }>('PUT', '/api/secrets', { provider, values }),
  removeSharedSecrets: (provider: DeployProvider) => req<{ ok: true }>('DELETE', `/api/secrets/${provider}`),
  checkProvider: (provider: DeployProvider) => req<{ label: string; ok: boolean; fix?: string }[]>('POST', `/api/providers/${provider}/check`),
  checkDeploy: (id: string) => req<{ label: string; ok: boolean; fix?: string }[]>('POST', `/api/projects/${id}/deploy/check`),
  removeSecrets: (id: string) => req<{ ok: true }>('DELETE', `/api/projects/${id}/secrets`),
  putSecrets: (id: string, provider: DeployProvider, values: Record<string, string>) => req<{ ok: true }>('PUT', `/api/projects/${id}/secrets`, { provider, values }),
  promote: (id: string) => req<{ ok: true }>('POST', `/api/projects/${id}/promote`),

  createTasks: (projectId: string, intent: string, preset?: string) =>
    req<Task[]>('POST', `/api/projects/${projectId}/tasks`, preset ? { intent, preset } : { intent }).then(ts => { ts.forEach(v => apply({ t: 'upsert', k: 'tasks', v: v as Task & Record<string, unknown> })); return ts; }),
  moveTask: (id: string, state: Column, position: number) => optimistic('tasks', id, { state, position }, () => req<Task>('PATCH', `/api/tasks/${id}`, { state, position })),
  snooze: (id: string, snoozed: string | null) => optimistic('tasks', id, { snoozed }, () => req<Task>('PATCH', `/api/tasks/${id}`, { snoozed })),
  patchTask: (id: string, patch: { state?: Column; position?: number; snoozed?: string | null; pri?: Task['pri']; title?: string }) => land('tasks', req<Task>('PATCH', `/api/tasks/${id}`, patch)),
  steer: (id: string, how: SteerAction) => land('tasks', req<Task>('POST', `/api/tasks/${id}/steer`, { how })),
  feedback: (id: string, text: string) => land('tasks', req<Task>('POST', `/api/tasks/${id}/feedback`, { text })),
  deleteTask: (id: string) => req<{ ok: true }>('DELETE', `/api/tasks/${id}`).then(r => { apply({ t: 'remove', k: 'tasks', id }); return r; }),
  approve: (id: string) => land('tasks', req<Task>('POST', `/api/tasks/${id}/approve`)),

  answer: (id: string, choice: number | 'own', text?: string) => land('questions', req<Question>('POST', `/api/questions/${id}/answer`, { choice, text })),
  dismiss: (id: string) => land('questions', req<Question>('POST', `/api/questions/${id}/dismiss`)),

  patchAgent: (id: string, patch: { soul?: string; model?: Agent['model']; skills?: string[] }) => land('agents', req<Agent>('PATCH', `/api/agents/${id}`, patch)),
  setAgentSkills: (id: string, skills: string[]) => optimistic('agents', id, { skills }, () => req<Agent>('PATCH', `/api/agents/${id}`, { skills })),
  installSkill: (id: string) => land('skills', req<Skill>('POST', `/api/skills/${id}/install`)),
  setGuardrail: (id: string, on: boolean) => optimistic('guardrails', id, { on }, () => req<Guardrail>('PATCH', `/api/guardrails/${id}`, { on })),

  createAutomation: (projectId: string, body: Pick<Automation, 'name' | 'trigger' | 'preset' | 'intent'>) => land('automations', req<Automation>('POST', `/api/projects/${projectId}/automations`, body)),
  setAutomation: (id: string, on: boolean) => optimistic('automations', id, { on }, () => req<Automation>('PATCH', `/api/automations/${id}`, { on })),
  patchAutomation: (id: string, patch: Partial<Pick<Automation, 'on' | 'name' | 'trigger' | 'preset' | 'intent'>>) => land('automations', req<Automation>('PATCH', `/api/automations/${id}`, patch)),
  deleteAutomation: (id: string) => req<{ ok: true }>('DELETE', `/api/automations/${id}`).then(r => { apply({ t: 'remove', k: 'automations', id }); return r; }),
  setAutopilot: (id: Autopilot['id'], on: boolean) => optimistic('autopilot', id, { on }, () => req<Autopilot>('PATCH', `/api/autopilot/${id}`, { on })),

  removeDecision: (id: string) => req<{ ok: true }>('DELETE', `/api/decisions/${id}`).then(r => { apply({ t: 'remove', k: 'decisions', id }); return r; }),
  addDecision: (projectId: string, text: string) => land('decisions', req<Decision>('POST', `/api/projects/${projectId}/decisions`, { text })),
  runEvals: (only?: string[]) => req<EvalState>('POST', '/api/evals/run', only ? { only } : {}).then(v => { if (!get().snap?.evals.running) apply({ t: 'evals', v }); return v; }),
  chat: (text: string, ctx: { projectId?: string; taskId?: string }) => land('chat', req<ChatMessage>('POST', '/api/chat', { text, ...ctx })),
};
