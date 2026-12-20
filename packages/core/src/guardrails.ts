/**
 * Guardrails enforced in code, outside the model. Agents run with permissions skipped,
 * so these pure functions are the safety layer. The hook (hook.ts) and the runner call them.
 */
import path from 'node:path';
import type { Guardrail } from './types.ts';

export const GUARDRAIL_DEFS: Pick<Guardrail, 'id' | 'name' | 'layer' | 'blocks'>[] = [
  { id: 'worktree', name: 'Worktree confinement', layer: 'Hook', blocks: 'Writes outside the task worktree' },
  { id: 'deny', name: 'Command deny list', layer: 'Hook', blocks: 'Recursive deletes, force pushes, sudo, piping downloads into a shell' },
  { id: 'paths', name: 'Protected paths', layer: 'Hook', blocks: '.env files, CI secrets, lockfiles, deploy config' },
  { id: 'branches', name: 'Protected branches', layer: 'Hook', blocks: 'Any push by an agent. Only the ship path pushes' },
  { id: 'secrets', name: 'Secret scan', layer: 'Runner', blocks: 'Keys and tokens in a diff before push' },
  { id: 'patterns', name: 'Diff patterns', layer: 'Runner', blocks: 'Shell injection, eval, unsafe deserialization, unescaped output, destructive SQL' },
  { id: 'deploy-creds', name: 'Deploy credentials isolation', layer: 'Runner', blocks: 'Deploy tokens reaching an agent prompt or environment' },
  { id: 'turns', name: 'Turn budget', layer: 'Runner', blocks: 'More turns per task than the project budget' },
  { id: 'rounds', name: 'Round limit', layer: 'Runner', blocks: 'More loop-back rounds per task than the project budget' },
  { id: 'unfinished', name: 'Unfinished work detection', layer: 'Runner', blocks: 'A builder that stops while waiting being marked done' },
  { id: 'config', name: 'Minimal agent config', layer: 'Runner', blocks: 'User plugins, settings and MCP servers leaking into a run' },
  { id: 'security-review', name: 'Security review', layer: 'Model', blocks: 'Risky diffs. "Needs you" is cleared only from the Inbox' },
  { id: 'revert', name: 'Deploy auto-revert', layer: 'Recovery', blocks: 'A deploy that fails its health check staying live' },
];

export interface Block { guardrail: string; reason: string }

const PROTECTED = [
  /(^|\/)\.env(\.|$)/, /(^|\/)\.github\/workflows\//, /(^|\/)\.git\//,
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock)$/,
  /(^|\/)(vercel\.json|netlify\.toml|fly\.toml|render\.yaml|railway\.json|Dockerfile|docker-compose\.ya?ml)$/,
];
/** .env.example is documentation, not a secret. */
const isProtected = (rel: string) => !/\.env\.(example|sample|template)$/.test(rel) && PROTECTED.some(r => r.test(rel));

const DENY: [RegExp, string][] = [
  [/\bsudo\b/, 'sudo is not allowed'],
  [/\b(curl|wget)\b[^|;&]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/, 'piping a download into a shell is not allowed'],
  [/\b(mkfs|shutdown|reboot|halt|poweroff)\b|\bdd\b[^|;&]*\bof=\/dev\//, 'system and disk commands are not allowed'],
  [/\bchmod\s+(-[a-zA-Z]*R[a-zA-Z]*\s+)?777\b/, 'chmod 777 is not allowed'],
  [/:\(\)\s*\{\s*:\|:&\s*\};:/, 'fork bombs are not allowed'],
  [/\bgit\b[^|;&]*\b(reset\s+--hard\s+origin|clean\s+-[a-zA-Z]*f[a-zA-Z]*d|filter-branch|update-ref\s+-d)\b/, 'destructive git history commands are not allowed'],
];

/** Paths an rm -r may never reach: absolute roots, home, parent traversal. */
function unsafeDelete(cmd: string, worktree: string): boolean {
  const m = /\brm\s+((?:-[a-zA-Z-]+\s+)+)(.*)/.exec(cmd);
  if (!m || !/-[a-zA-Z]*[rR]|--recursive/.test(m[1]!)) return false;
  return m[2]!.split(/[;&|]/)[0]!.trim().split(/\s+/).filter(Boolean).some(arg => {
    const a = arg.replace(/^['"]|['"]$/g, '');
    if (a.startsWith('~') || a.includes('$HOME') || a === '/' || a === '.' || a === '*' || a === './*' || a.split('/').includes('..')) return true;
    return path.isAbsolute(a) && !inside(worktree, a);
  });
}

export function inside(root: string, target: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(root, target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export interface ToolUse { tool: string; input: Record<string, unknown>; worktree: string; allowProtected?: boolean; disabled?: string[] }

/** Called before every tool use. Returns the block, or null to allow. */
export function checkToolUse({ tool, input, worktree, allowProtected = false, disabled = [] }: ToolUse): Block | null {
  const on = (id: string) => !disabled.includes(id);
  const file = (input.file_path ?? input.notebook_path) as string | undefined;
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool) && file) {
    if (on('worktree') && !inside(worktree, file)) return { guardrail: 'worktree', reason: `Write outside the worktree refused: ${file}` };
    const rel = path.relative(path.resolve(worktree), path.resolve(worktree, file));
    if (on('paths') && !allowProtected && isProtected(rel)) return { guardrail: 'paths', reason: `Protected path: an edit to ${rel} was refused.` };
  }
  if (tool === 'Bash') {
    const cmd = String(input.command ?? '');
    if (on('branches') && /\bgit\s+(?:-[-\w]+(?:[ =]\S+)?\s+)*push\b/.test(cmd)) return { guardrail: 'branches', reason: 'Agents never push. The ship path pushes after the checks.' };
    if (on('deny')) {
      if (unsafeDelete(cmd, worktree)) return { guardrail: 'deny', reason: `Command deny list: a recursive delete outside the worktree was refused.` };
      for (const [re, why] of DENY) if (re.test(cmd)) return { guardrail: 'deny', reason: `Command deny list: ${why}.` };
    }
    if (on('paths') && !allowProtected && /(>>?|\btee\b(\s+-a)?)\s*['"]?[^\s'"]*\.env(\.(?!example|sample|template)[\w.]*)?['"]?(\s|$)/.test(cmd)) {
      return { guardrail: 'paths', reason: 'Protected path: a shell write to a .env file was refused.' };
    }
  }
  return null;
}

export interface DiffFinding { guardrail: 'secrets' | 'patterns'; rule: string; file: string; line: string }

const SECRET_RULES: [string, RegExp][] = [
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/],
  ['private-key', /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ['openai-key', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['stripe-key', /\b[sr]k_live_[0-9a-zA-Z]{20,}\b/],
  ['assigned-secret', /\b(api[_-]?key|secret|passw(or)?d|token)\b\s*[:=]\s*['"][A-Za-z0-9+/_-]{24,}['"]/i],
];

const PATTERN_RULES: [string, RegExp][] = [
  ['shell-injection', /\b(exec|execSync)\s*\(\s*(`[^`]*\$\{|['"][^'"]*['"]\s*\+)|shell\s*=\s*True|\bos\.system\s*\(/],
  ['eval', /(^|[^.\w])(eval|new\s+Function)\s*\(/],
  ['unsafe-deserialization', /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?![^)]*Loader\s*=\s*yaml\.SafeLoader)|\bunserialize\s*\(/],
  ['unescaped-output', /dangerouslySetInnerHTML|\|\s*safe\b|\bv-html\s*=|\.innerHTML\s*=(?!\s*['"`]\s*['"`])/],
  ['sql-injection', /\b(query|execute|exec|raw|prepare)\s*\(\s*(`[^`]*\b(select|insert|update|delete)\b[^`]*\$\{|f['"][^'"]*\b(select|insert|update|delete)\b[^'"]*\{|['"][^'"]*\b(select|insert|update|delete)\b[^)]*['"]\s*(\+|%\s))/i],
  ['destructive-sql', /\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE?)\b|\bDELETE\s+FROM\s+\w+\s*(;|['"`]|$)/i],
];

const isTestFile = (f: string) => /(^|\/)(tests?|__tests__|fixtures|evals)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(py|go)$/.test(f);
/** Skips comment-only lines so a rule mentioned in prose does not block a build. */
const isComment = (l: string) => /^\s*(\/\/|#|\*|\/\*|<!--)/.test(l);

/** Scans the added lines of a unified diff. Secrets are checked everywhere; code patterns skip tests and comments. */
export function scanDiff(diff: string, disabled: string[] = []): DiffFinding[] {
  const out: DiffFinding[] = [];
  let file = '';
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) { file = raw.slice(4).replace(/^b\//, ''); continue; }
    if (!raw.startsWith('+') || raw.startsWith('+++')) continue;
    const line = raw.slice(1);
    if (!disabled.includes('secrets')) for (const [rule, re] of SECRET_RULES) if (re.test(line)) out.push({ guardrail: 'secrets', rule, file, line: line.trim().slice(0, 160) });
    if (!disabled.includes('patterns') && !isTestFile(file) && !isComment(line)) for (const [rule, re] of PATTERN_RULES) if (re.test(line)) out.push({ guardrail: 'patterns', rule, file, line: line.trim().slice(0, 160) });
  }
  return out;
}

/** A builder that ends its turn waiting for something is not done. */
export function looksUnfinished(resultText: string): boolean {
  return /\b(waiting (for|on|until)|i('| wi)ll (check|report|let you know|be notified|follow up)|once (it|that|the \w+) (finishes|completes|is done)|still running|in the background)\b/i.test(resultText.slice(-600));
}

/** Rough risk rating from what a task touches. The Planner may only raise it. */
export function rateRisk(text: string, files: string[] = []): 'Low' | 'Medium' | 'High' {
  const hay = `${text}\n${files.join('\n')}`.toLowerCase();
  if (/\b(payment|billing|stripe|invoice total|money|auth|login|password|session|token|migration|schema|delete|drop|deploy|secret|permission|webhook)\b/.test(hay)) return 'High';
  if (/\b(api|database|query|email|upgrade|dependency|config|cache|queue|cron)\b/.test(hay)) return 'Medium';
  return 'Low';
}
