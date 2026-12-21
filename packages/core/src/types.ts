/** Shared types. The server stores these, the web app renders them, the wire carries them unchanged. */

export const STAGES = ['planner', 'builder', 'gates', 'security', 'tester', 'reviewer', 'shipper', 'qa'] as const;
export const SUPPORT = ['explorer', 'designer', 'chief', 'scribe', 'dispatcher'] as const;
export type StageId = (typeof STAGES)[number];
export type SupportId = (typeof SUPPORT)[number];
export type AgentId = StageId | SupportId;
/** Who an event is attributed to. */
export type Who = AgentId | 'you' | 'guard' | 'system';

export const COLUMNS = ['Inbox', 'Planned', 'Queued', 'Running', 'Review', 'Blocked', 'Done'] as const;
export type Column = (typeof COLUMNS)[number];
export type Risk = 'Low' | 'Medium' | 'High';
export type Priority = 'Low' | 'Med' | 'High';
export type StepStatus = 'pending' | 'running' | 'pass' | 'fail' | 'skip';
export type Model = 'opus' | 'sonnet' | 'haiku' | 'none';
/** 1 headlines, 2 key exchanges, 3 full transcript. */
export type Level = 1 | 2 | 3;

export interface Agent {
  id: AgentId;
  name: string;
  role: string;
  machine: string;
  hue: number;
  kind: 'line' | 'support';
  line: string;
  model: Model;
  /** Editable persona. The reply contract is fixed in code (see contracts.ts). */
  soul: string;
  skills: string[];
}

export interface Gate { name: string; cmd: string }
export type DeployProvider = 'vercel' | 'ssh' | 'aws' | 'actions' | 'netlify' | 'cloudflare' | 'fly' | 'render' | 'railway' | 'none';
export type Autonomy = 'each-stage' | 'before-ship' | 'low-risk' | 'full-auto';

export interface Criterion { id: string; text: string; hits: number; fixed: number }

export interface Project {
  id: string;
  /** Task id prefix, e.g. LED. */
  key: string;
  name: string;
  desc: string;
  /** Git remote URL or local path. */
  repo: string;
  stack: string;
  branchMain: string;
  branchStaging: string | null;
  gates: Gate[];
  budgets: { turns: number; rounds: number };
  autonomy: Autonomy;
  deploy: {
    provider: DeployProvider;
    /** Non-secret settings only (host, user, command, healthUrl, workflow, region, target). Secrets are write-only. */
    config: Record<string, string>;
    /** True once credentials for the provider are stored. */
    connected: boolean;
  };
  /** The project's own picture as a small data URL. Absent: a coloured circle with its initial. */
  logo?: string;
  direction: string;
  /** Optional stages this project leaves out (security, tester, reviewer, qa). Absent means none. */
  stagesOff?: StageId[];
  /** Guardrails switched off for this project only, on top of the ones switched off for every project. */
  guardrailsOff?: string[];
  criteria: Criterion[];
  defaultPreset: string;
  url: string;
  health: 'ok' | 'pending' | 'failed' | 'unknown';
  /** Last task number issued. */
  seq: number;
  createdAt: number;
}

export interface TaskCriterion { text: string; met: boolean | null; evidence: string }

export interface Task {
  id: string;
  projectId: string;
  title: string;
  intent: string;
  preset: string;
  state: Column;
  /** Stage holding the task right now. */
  at: StageId | null;
  pri: Priority;
  risk: Risk;
  /** Why the task has this rating. Set once a diff exists; before that the rating is a guess from the task's words. */
  riskWhy?: string;
  labels: string[];
  /** Current round, 0 before the first run. */
  round: number;
  turns: number;
  add: number | null;
  del: number | null;
  criteria: TaskCriterion[];
  branch: string | null;
  pr: string | null;
  preview: string | null;
  /** Why it is blocked, in one line. */
  needs: string | null;
  /** ISO timestamp the task sleeps until. The queue skips it; the automations loop wakes it. */
  snoozed: string | null;
  /** Name of the automation that created it. */
  auto: string | null;
  paused: boolean;
  /** Per-task overrides set by steering. */
  askShip: boolean;
  extraTurns: number;
  /** Support agents that worked on it. */
  support: SupportId[];
  position: number;
  createdAt: number;
  updatedAt: number;
}

export interface Step {
  id: string;
  taskId: string;
  round: number;
  stage: StageId;
  status: StepStatus;
  turns: number;
  secs: number;
  startedAt: number | null;
  /** Raw command output (gates) kept for the Output tab. */
  output: string | null;
  /** Guardrail message when one fired during this step. */
  guard: string | null;
}

export type EventKind = 'line' | 'tool' | 'handoff' | 'verdict' | 'gate' | 'guardrail' | 'question' | 'deploy' | 'user' | 'system';

export interface ByteryEvent {
  id: number;
  ts: number;
  projectId: string | null;
  taskId: string | null;
  round: number | null;
  stage: StageId | null;
  who: Who;
  kind: EventKind;
  lvl: Level;
  text: string;
  /** Tool name for kind "tool". */
  tool?: string;
}

export interface Question {
  id: string;
  taskId: string;
  from: AgentId;
  short: string;
  detail: string;
  /** The Chief of staff's suggested answer, empty when it has none. */
  suggestion: string;
  options: string[];
  /** Only the user can clear it (security "needs human"). */
  needsHuman: boolean;
  status: 'open' | 'answered' | 'dismissed';
  answer: string | null;
  createdAt: number;
}

export interface Decision { id: string; projectId: string; ts: number; text: string; taskId: string | null }

export type GuardLayer = 'Hook' | 'Runner' | 'Model' | 'Recovery';
export interface Guardrail {
  id: string;
  name: string;
  layer: GuardLayer;
  blocks: string;
  on: boolean;
  fired: number;
  /** Triggers that led to a fix rather than a dismissal. */
  acted: number;
  lastTs: number | null;
}

export interface Automation {
  id: string;
  projectId: string;
  name: string;
  /** schedule: "daily 02:00" | "weekly mon 08:00". event: "task.approved" | "issue.labeled:bug". */
  trigger: { type: 'schedule' | 'event'; spec: string };
  preset: string;
  intent: string;
  on: boolean;
  lastTs: number | null;
  lastNote: string;
}

export interface Autopilot { id: 'checks' | 'conflicts' | 'comments'; name: string; on: boolean; lastNote: string }

export interface Skill {
  id: string;
  name: string;
  kind: 'Skill' | 'MCP';
  src: string;
  /** Pinned commit or version, empty when not installed. */
  ver: string;
  what: string;
  installed: boolean;
}

export interface EvalCase {
  id: string;
  name: string;
  tests: string;
  /** deterministic cases run without a model. */
  kind: 'deterministic' | 'model';
  prev: 'pass' | 'fail' | null;
  now: 'pass' | 'fail' | null;
  turns: number;
  note: string;
}
export interface EvalState { running: boolean; progress: number; lastTs: number | null; cases: EvalCase[] }

export interface ChatMessage { id: string; who: 'you' | 'chief'; text: string; ts: number }

export interface Finding { text: string; file: string }
export interface GuideStep { title: string; why: string; files: string[] }

/** Heavy per-task data, fetched on demand with GET /api/tasks/:id. */
export interface TaskDetail {
  task: Task;
  steps: Step[];
  events: ByteryEvent[];
  /** Unified diff of the task branch against its base. */
  diff: string;
  findings: { group: 'Bugs' | 'Maintainability' | 'Non-blocking'; items: Finding[] }[] | null;
  guide: { why: string; steps: GuideStep[] } | null;
  /** URLs of QA screenshots, served by the server. */
  shots: { label: string; url: string }[];
  /** Why each round started, index = round - 1. */
  rounds: string[];
}

export interface Snapshot {
  agents: Agent[];
  projects: Project[];
  tasks: Task[];
  /** Steps of every task that is not Done, plus Done tasks from the last day. */
  steps: Step[];
  questions: Question[];
  decisions: Decision[];
  guardrails: Guardrail[];
  automations: Automation[];
  autopilot: Autopilot[];
  skills: Skill[];
  evals: EvalState;
  chat: ChatMessage[];
  /** Newest last, capped. */
  events: ByteryEvent[];
  meta: { version: string; runner: 'claude' | 'fake'; claude: 'connected' | 'missing'; demo: boolean };
}

export type EntityKind = 'agents' | 'projects' | 'tasks' | 'steps' | 'questions' | 'decisions' | 'guardrails' | 'automations' | 'autopilot' | 'skills' | 'chat';

/** Everything the server pushes over the WebSocket. A recording of these messages is a demo. */
export type ServerMessage =
  | { t: 'snapshot'; s: Snapshot }
  | { t: 'upsert'; k: EntityKind; v: { id: string } & Record<string, unknown> }
  | { t: 'remove'; k: EntityKind; id: string }
  | { t: 'event'; e: ByteryEvent }
  | { t: 'evals'; v: EvalState }
  | { t: 'toast'; text: string };

export type SteerAction = 'pause' | 'resume' | 'stop' | 'skip' | 'retry' | 'sendback' | 'budget' | 'askship';
