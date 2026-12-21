/**
 * Guardrails enforced in code, outside the model. Agents run with permissions skipped,
 * so these pure functions are the safety layer. The hook (hook.ts) and the runner call them.
 * What the hook cannot stop, and which layer covers it, is in docs/GUARDRAILS.md.
 */
import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { Guardrail } from './types.ts';

export const GUARDRAIL_DEFS: Pick<Guardrail, 'id' | 'name' | 'layer' | 'blocks'>[] = [
  { id: 'worktree', name: 'Worktree confinement', layer: 'Hook', blocks: 'Writes outside the task worktree' },
  { id: 'deny', name: 'Command deny list', layer: 'Hook', blocks: 'Recursive deletes, force pushes, sudo, piping downloads into a shell' },
  { id: 'paths', name: 'Protected paths', layer: 'Hook', blocks: '.env files, CI secrets, lockfiles, deploy config' },
  { id: 'branches', name: 'Protected branches', layer: 'Hook', blocks: 'Any push by an agent. Only the ship path pushes' },
  { id: 'secret-files', name: 'Secret files', layer: 'Hook', blocks: 'Reading SSH keys, cloud credentials and the Bytery key file' },
  { id: 'secrets', name: 'Secret scan', layer: 'Runner', blocks: 'Keys and tokens in a diff before push' },
  { id: 'patterns', name: 'Diff patterns', layer: 'Runner', blocks: 'Shell injection, eval, unsafe deserialization, unescaped output, destructive SQL' },
  { id: 'deploy-creds', name: 'Deploy credentials isolation', layer: 'Runner', blocks: 'Deploy tokens reaching an agent prompt or environment' },
  { id: 'turns', name: 'Turn budget', layer: 'Runner', blocks: 'More turns per task than the project budget' },
  { id: 'rounds', name: 'Round limit', layer: 'Runner', blocks: 'More loop-back rounds per task than the project budget' },
  { id: 'unfinished', name: 'Unfinished work detection', layer: 'Runner', blocks: 'A builder that stops while waiting being marked done' },
  { id: 'config', name: 'Minimal agent config', layer: 'Runner', blocks: 'User plugins, settings and MCP servers leaking into a run' },
  { id: 'os-user', name: 'Unprivileged OS user', layer: 'Runner', blocks: 'Bytery running as root' },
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

/** Follows symlinks in the part of a path that exists, so a link inside the worktree cannot lead a write or a read outside it. */
function real(p: string, hops = 0): string {
  let dir = path.resolve(p), rest = '';
  for (;;) {
    try { return path.join(realpathSync(dir), rest); } catch { /* does not exist yet: try the parent */ }
    // A link whose target is missing still points somewhere: a write through it would create that target.
    try { if (hops < 16 && lstatSync(dir).isSymbolicLink()) return real(path.join(path.resolve(path.dirname(dir), readlinkSync(dir)), rest), hops + 1); } catch { /* not a link */ }
    if (dir === path.dirname(dir)) return path.resolve(p);
    rest = path.join(path.basename(dir), rest);
    dir = path.dirname(dir);
  }
}
const within = (root: string, p: string) => {
  const rel = path.relative(root, p);
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
};
export const inside = (root: string, target: string): boolean => within(real(root), real(path.resolve(root, target)));

/** Places a shell may write besides the worktree: scratch files and the standard streams. */
const TMP = [...new Set([tmpdir(), '/tmp', '/var/tmp'])];
const DEV = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/;
const HOME_SECRETS = ['.ssh', '.aws', '.gnupg', '.netrc', '.npmrc', '.git-credentials', '.docker/config.json', '.kube', '.config/gh', '.config/gcloud', '.claude/.credentials.json', '.claude.json'];
const DATA_SECRETS = ['key', 'secrets.json', 'bytery.db'];
const SECRET: Block = { guardrail: 'secret-files', reason: 'Secret files are never readable: SSH keys, cloud credentials and the Bytery key file.' };
const PUSH: Block = { guardrail: 'branches', reason: 'Agents never push. The ship path pushes after the checks.' };
const PIPE = 'piping a download into a shell is not allowed';
const deny = (why: string): Block => ({ guardrail: 'deny', reason: `Command deny list: ${why}.` });
const expand = (s: string) => s.replace(/(^|[\s'"=:(<>])~(?=\/|$|[\s'"])/g, `$1${homedir()}`).replace(/\$HOME\b|\$\{HOME\}/g, homedir());
/** False when the shell would still expand the word (a variable, a command): its value cannot be known here. */
const known = (s: string) => !/[$`]/.test(expand(s));

function secretRoots(dataDir?: string): string[] {
  const raw = [...HOME_SECRETS.map(s => path.join(homedir(), s)), ...(dataDir ? DATA_SECRETS.map(f => path.join(dataDir, f)) : [])];
  return [...new Set([...raw, ...raw.map(real)])];
}

interface Cmd { words: string[]; writes: string[]; piped: boolean; heredoc: string }

/** Splits a shell line into simple commands. Not a full parser: quotes, escapes, operators, redirects and heredocs are enough to see what runs. */
function lex(src: string): Cmd[] {
  const out: Cmd[] = [];
  const fresh = (piped: boolean): Cmd => ({ words: [], writes: [], piped, heredoc: '' });
  let cur = fresh(false), word: string | null = null, to: 'words' | 'writes' | 'dup' | 'doc' = 'words';
  const docs: { end: string; cmd: Cmd }[] = [];
  const endWord = () => {
    if (word === null) return;
    if (to === 'doc') docs.push({ end: word, cmd: cur });
    // After ">&" a number or "-" is a file descriptor, anything else is a file.
    else if (to === 'writes' || (to === 'dup' && !/^(\d+|-)$/.test(word))) cur.writes.push(word);
    else if (to === 'words') cur.words.push(word);
    word = null; to = 'words';
  };
  const endCmd = (piped = false) => { endWord(); to = 'words'; if (cur.words.length || cur.writes.length) out.push(cur); cur = fresh(piped); };
  /** "2>" and "0<" start with a file descriptor, not a word. */
  const fd = () => { if (word !== null && /^\d+$/.test(word)) word = null; else endWord(); };
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!, n = src[i + 1];
    if (c === '\\') { if (n === '\n') i++; else word = (word ?? '') + (src[++i] ?? ''); }
    else if (c === "'") { const j = src.indexOf("'", i + 1), end = j < 0 ? src.length : j; word = (word ?? '') + src.slice(i + 1, end); i = end; }
    else if (c === '"') { word ??= ''; for (i++; i < src.length && src[i] !== '"'; i++) { if (src[i] === '\\' && /["\\$`]/.test(src[i + 1] ?? '')) i++; word += src[i]; } }
    else if (c === '#' && word === null) { while (i + 1 < src.length && src[i + 1] !== '\n') i++; }
    else if (c === '\n') {
      endCmd();
      // Heredoc bodies start on the next line. They are text, not commands, unless a shell reads them.
      for (const d of docs.splice(0)) {
        const rest = src.slice(i + 1).split('\n'), at = rest.findIndex(l => l.replace(/^\t+/, '') === d.end);
        d.cmd.heredoc = rest.slice(0, at < 0 ? rest.length : at).join('\n');
        i += rest.slice(0, at < 0 ? rest.length : at + 1).join('\n').length + 1;
      }
    }
    else if (/\s/.test(c)) endWord();
    else if (c === ';' || c === '(' || c === ')') endCmd();
    else if (c === '&') {
      if (n === '>') { endWord(); to = 'writes'; i++; if (src[i + 1] === '>') i++; }
      else { if (n === '&') i++; endCmd(); }
    }
    else if (c === '|') { if (n === '|') { i++; endCmd(); } else { if (n === '&') i++; endCmd(true); } }
    else if (c === '>') {
      fd(); to = 'writes';
      if (n === '>' || n === '|') i++; else if (n === '&') { i++; to = 'dup'; }
    }
    else if (c === '<') {
      fd();
      if (n === '&') { i++; to = 'dup'; }
      else if (n === '<') { i++; if (src[i + 1] === '<') i++; else { if (src[i + 1] === '-') i++; to = 'doc'; } }
    }
    else word = (word ?? '') + c;
  }
  endCmd();
  return out;
}

const SHELL = /^(ba|z|da|k|a)?sh$/;
/** Words that only start another command. */
const WRAP = new Set(['command', 'exec', 'builtin', 'nohup', 'time', 'nice', 'ionice', 'env', 'xargs', 'timeout', 'stdbuf', 'setsid', 'if', 'then', 'else', 'elif', 'do', 'while', 'until', '{', '!']);
/** Programs that change every path they are given, and programs that write to the last one. */
const ALL_ARGS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'mv', 'tee', 'touch', 'mkdir', 'truncate', 'chmod', 'chown', 'chgrp']);
const LAST_ARG = new Set(['cp', 'install', 'rsync', 'scp']);
const OUT_FLAG: Record<string, string[]> = { curl: ['-o', '--output'], wget: ['-O', '--output-document'] };
const GIT_VALUE_OPT = /^(-c|-C|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/;
const INLINE_PUSH = /\bgit\b['",\s]+(?:-[-\w]+(?:[ =]\S+)?\s+)*push\b/;
const READ_ONLY = /^(grep|egrep|rg|cat|ls|echo|wc|head|tail|file|stat|basename|dirname|md5sum|sha256sum|du|test)$/;

interface Shell { worktree: string; cwd: string; dataDir?: string; allowProtected: boolean; on: (id: string) => boolean; roots: string[] }

function writeBlock(c: Shell, p: string, shown = p): Block | null {
  const ok = [c.worktree, ...TMP, ...(c.dataDir ? [path.join(c.dataDir, 'shots')] : [])].some(r => inside(r, p)) || DEV.test(p);
  if (c.on('worktree') && !ok) return { guardrail: 'worktree', reason: `Write outside the worktree refused: ${shown}` };
  const rel = path.relative(real(c.worktree), real(p));
  if (c.on('paths') && !c.allowProtected && inside(c.worktree, p) && isProtected(rel)) return { guardrail: 'paths', reason: `Protected path: an edit to ${rel} was refused.` };
  return null;
}

/** Checks one shell command line. `c.cwd` follows `cd` from command to command. */
function checkBash(src: string, c: Shell): Block | null {
  if (c.on('deny') && /:\(\)\s*\{\s*:\|:&\s*\};:/.test(src)) return deny('fork bombs are not allowed');
  if (c.on('deny') && /\b(ba|z|da|k)?sh\b[^|;&\n]*<\(\s*(curl|wget)\b/.test(src)) return deny(PIPE);
  if (c.on('secret-files') && c.roots.some(r => expand(src).includes(r))) return SECRET;
  // Command substitutions run too, also inside double quotes.
  for (const m of src.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) { const b = checkBash(m[1] ?? m[2] ?? '', { ...c }); if (b) return b; }

  for (const cmd of lex(src)) {
    const words = [...cmd.words];
    let xargs = false;
    while (words.length && (/^\w+=/.test(words[0]!) || WRAP.has(path.basename(words[0]!)))) {
      const w = path.basename(words.shift()!);
      xargs ||= w === 'xargs';
      if (WRAP.has(w)) while (words.length && /^(-|\d+(\.\d+)?[smhd]?$|\{\}$)/.test(words[0]!)) words.shift();
    }
    const prog = path.basename(words[0] ?? ''), args = words.slice(1);
    const abs = (t: string) => path.resolve(c.cwd, expand(t));
    const dash = args.indexOf('--');
    const opts = args.filter((a, i) => a.startsWith('-') && (dash < 0 || i < dash));
    const paths = args.filter((a, i) => !a.startsWith('-') || (dash >= 0 && i > dash));

    if (c.on('secret-files')) {
      if ([...paths, ...cmd.writes].some(a => !a.includes('\n') && known(a) && c.roots.some(r => real(abs(a)).startsWith(r)))) return SECRET;
      if (prog === 'gh' && paths.slice(0, 2).join(' ') === 'auth token') return SECRET;
    }
    if (prog === 'cd' || prog === 'pushd') {
      const d = args.find(a => !/^-./.test(a));
      if (d === undefined) c.cwd = homedir(); else if (d !== '-' && known(d)) c.cwd = abs(d);
      continue;
    }
    if (prog === 'git') {
      let i = 0;
      while (args[i]?.startsWith('-')) i += GIT_VALUE_OPT.test(args[i]!) ? 2 : 1;
      const sub = args[i], rest = args.slice(i + 1), short = rest.filter(a => /^-[a-zA-Z]+$/.test(a)).join('');
      if (c.on('branches')) {
        if (sub === 'push' || sub === 'send-pack') return PUSH;
        const reads = rest.some(a => /^(--get|--get-all|--get-regexp|--list|-l)$/.test(a));
        if ((sub === 'remote' && /^(add|set-url|rename|remove|rm)$/.test(rest[0] ?? '')) || (sub === 'config' && !reads && rest.some(a => /^(remote|url|credential)\./i.test(a)))) {
          return { guardrail: 'branches', reason: 'Agents do not change git remotes or credentials.' };
        }
      }
      if (c.on('deny') && ((sub === 'reset' && rest.includes('--hard') && rest.some(a => a.startsWith('origin'))) || (sub === 'clean' && short.includes('f') && short.includes('d')) || sub === 'filter-branch' || (sub === 'update-ref' && rest.includes('-d')))) {
        return deny('destructive git history commands are not allowed');
      }
    }
    if (c.on('branches')) {
      if (prog === 'gh' && /^(pr merge|repo delete)$/.test(paths.slice(0, 2).join(' '))) return { guardrail: 'branches', reason: 'Agents never merge or delete on GitHub. The ship path merges after the checks.' };
      if (/^(python[\d.]*|node|perl|ruby|php|deno|bun)$/.test(prog) && args.some(a => INLINE_PUSH.test(a))) return PUSH;
    }
    if (SHELL.test(prog) || prog === 'eval') {
      const ci = args.findIndex(a => /^-[a-zA-Z]*c$/.test(a));
      const script = prog === 'eval' ? args.join(' ') : ci >= 0 ? args[ci + 1] ?? '' : cmd.heredoc;
      if (c.on('deny') && (/^\s*(\$\(|`)\s*(curl|wget)\b/.test(script) || (prog !== 'eval' && cmd.piped && !paths.length))) return deny(PIPE);
      const b = checkBash(script, { ...c });
      if (b) return b;
    }
    if (c.on('deny')) {
      if (/^(sudo|doas|su)$/.test(prog)) return deny('sudo is not allowed');
      if (/^(mkfs(\..+)?|shutdown|reboot|halt|poweroff)$/.test(prog) || (prog === 'dd' && args.some(a => /^of=\/dev\/(?!null$)/.test(a)))) return deny('system and disk commands are not allowed');
      if (prog === 'chmod' && args.some(a => /^0?777$/.test(a))) return deny('chmod 777 is not allowed');
      // A recursive delete must stay strictly inside the worktree or a temp folder, and may not take the folder itself or its .git.
      const strict = (t: string) => {
        if (/^~|\$HOME\b|\$\{HOME\}/.test(t)) return false;
        if (!known(t)) return true;
        let p = abs(t);
        if (/[*?]/.test(path.basename(p))) p = path.dirname(p);
        return [c.worktree, ...TMP].some(root => inside(root, p) && real(p) !== real(root)) && real(p) !== path.join(real(c.worktree), '.git');
      };
      const recursive = prog === 'rm' && opts.some(f => /^-[a-zA-Z]*[rR]|^--recursive$/.test(f));
      const finds = prog === 'find' && args.some((a, i) => a === '-delete' || (/^-(exec|execdir|ok|okdir)$/.test(a) && !READ_ONLY.test(path.basename(args[i + 1] ?? ''))));
      const start = args.findIndex(a => /^[-(!]/.test(a)), roots = start === 0 ? ['.'] : args.slice(0, start < 0 ? args.length : start);
      if ((recursive && (xargs && !paths.length || !paths.every(strict))) || (finds && !roots.every(t => !known(t) || [c.worktree, ...TMP].some(r => inside(r, abs(t)))))) {
        return deny('a recursive delete outside the worktree was refused');
      }
    }
    if (c.on('worktree') || c.on('paths')) {
      const out = OUT_FLAG[prog];
      const targets = [
        ...cmd.writes,
        ...(ALL_ARGS.has(prog) || (prog === 'sed' && opts.some(f => /^-[a-zA-Z]*i|^--in-place/.test(f))) ? paths : LAST_ARG.has(prog) ? paths.slice(-1) : []),
        // A symlink's target is read from the link's own folder, and may not point outside either.
        ...(prog === 'ln' && paths.length > 1 ? [paths.at(-1)!, ...paths.slice(0, -1).filter(known).map(t => path.resolve(opts.some(f => /^-[a-zA-Z]*s|^--symbolic$/.test(f)) && known(paths.at(-1)!) ? path.dirname(abs(paths.at(-1)!)) : c.cwd, expand(t)))] : []),
        ...(prog === 'dd' ? args.filter(a => a.startsWith('of=')).map(a => a.slice(3)) : []),
        ...(out ? args.flatMap((a, i) => (out.includes(a) && args[i + 1] && args[i + 1] !== '-' ? [args[i + 1]!] : [])) : []),
      ];
      for (const t of targets.filter(known)) { const b = writeBlock(c, abs(t), t); if (b) return b; }
    }
  }
  return null;
}

export interface ToolUse {
  tool: string; input: Record<string, unknown>; worktree: string;
  /** Where the shell is right now (the hook input's cwd). Default: the worktree. */
  cwd?: string;
  /** BYTERY_DATA, so its key, secrets file and database are never readable. */
  dataDir?: string;
  allowProtected?: boolean; disabled?: string[];
}

/** Called before every tool use. Returns the block, or null to allow. */
export function checkToolUse({ tool, input, worktree, cwd, dataDir, allowProtected = false, disabled = [] }: ToolUse): Block | null {
  const on = (id: string) => !disabled.includes(id);
  const roots = secretRoots(dataDir);
  if (tool === 'Bash') return checkBash(String(input.command ?? ''), { worktree, cwd: cwd ?? worktree, dataDir, allowProtected, on, roots });
  const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const file = str(input.file_path) ?? str(input.notebook_path);
  // Read, Grep, Glob and the rest: no tool may name a secret location, directly or through a symlink.
  if (on('secret-files')) {
    for (const s of [file, str(input.path), str(input.pattern), str(input.glob)]) {
      if (s && roots.some(r => expand(s).includes(r) || real(path.resolve(worktree, expand(s))).startsWith(r))) return SECRET;
    }
  }
  if (['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(tool) && file) {
    if (on('worktree') && !inside(worktree, file)) return { guardrail: 'worktree', reason: `Write outside the worktree refused: ${file}` };
    const rel = path.relative(real(worktree), real(path.resolve(worktree, file)));
    if (on('paths') && !allowProtected && isProtected(rel)) return { guardrail: 'paths', reason: `Protected path: an edit to ${rel} was refused.` };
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

/**
 * Tests a diff removed or loosened: a deleted test file, a test switched off, or more assertions taken out
 * than put in. A hint for the Reviewer, not a verdict: a test can be wrong and need to go.
 */
export function weakenedTests(diff: string): string[] {
  const out: string[] = [];
  const CHECK = /\b(expect|assert\w*|should)\s*[.(]|^\s*(it|test)\s*\(/, OFF = /\b(it|test|describe)\.(skip|todo)\s*\(|\bx(it|describe)\s*\(|@pytest\.mark\.skip|\bt\.Skip\(/;
  for (const chunk of diff.split(/^diff --git /m).slice(1)) {
    const file = /^a\/(\S+) b\//.exec(chunk)?.[1] ?? '';
    if (!isTestFile(file)) continue;
    if (/^deleted file mode/m.test(chunk)) { out.push(`${file}: the test file was deleted`); continue; }
    let gone = 0, added = 0, off = 0;
    for (const l of chunk.split('\n')) {
      if (l.startsWith('+++') || l.startsWith('---')) continue;
      if (l.startsWith('-') && CHECK.test(l.slice(1))) gone++;
      if (l.startsWith('+')) { if (CHECK.test(l.slice(1))) added++; if (OFF.test(l)) off++; }
    }
    if (off) out.push(`${file}: ${off === 1 ? 'a test was' : `${off} tests were`} switched off`);
    if (gone > added) out.push(`${file}: ${gone - added} more ${gone - added === 1 ? 'check' : 'checks'} removed than added`);
  }
  return out;
}

/** A builder that ends its turn waiting for something is not done. */
export function looksUnfinished(resultText: string): boolean {
  return /\b(waiting (for|on|until)|i('| wi)ll (check|report|let you know|be notified|follow up)|once (it|that|the \w+) (finishes|completes|is done)|still running|in the background)\b/i.test(resultText.slice(-600));
}

/** A first guess from the words of one task, before any code exists. rateDiff replaces it once there is a diff. */
export function rateRisk(text: string, files: string[] = []): 'Low' | 'Medium' | 'High' {
  const hay = `${text}\n${files.join('\n')}`.toLowerCase();
  if (/\b(payments?|billing|stripe|invoice total|money|auth\w*|passwords?|migrations?|schema|drop|secrets?|permissions?|webhooks?)\b/.test(hay)) return 'High';
  if (/\b(api|database|query|email|upgrade|dependency|config|cache|queue|cron|login|sessions?|tokens?|delete|deploy)\b/.test(hay)) return 'Medium';
  return 'Low';
}

const HIGH_FILES: [RegExp, string][] = [
  [/(^|\/)[^/]*(auth|login|session|passw|token|permission|acl)[^/]*$/i, 'sign-in or permissions'],
  [/(^|\/)[^/]*(payment|billing|checkout|invoice|stripe)[^/]*$/i, 'money'],
  [/(^|\/)(\.github\/workflows\/|Dockerfile|docker-compose|vercel\.json|netlify\.toml|\.env)/i, 'how it is built or deployed'],
];
const MEDIUM_FILES: [RegExp, string][] = [
  [/(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|requirements\.txt|pyproject\.toml|go\.(mod|sum)|Cargo\.(toml|lock)|Gemfile(\.lock)?)$/, 'dependencies'],
  [/(^|\/)(migrations?|schema)([./]|$)|\.sql$|(^|\/)(db|database|models?)([./]|$)/i, 'database code'],
  [/(^|\/)(api|routes?|server|controllers?|handlers?|middleware)([./]|$)/i, 'server code'],
  [/(^|\/)[^/]*config[^/]*$|\.(ya?ml|toml)$/i, 'configuration'],
];
/** Files that cannot break a running app. */
const SAFE_FILE = /\.(md|txt|css|scss|svg|png|jpe?g|webp|gif|ico|woff2?)$|(^|\/)(docs?|tests?|__tests__|fixtures)\/|(^|\/)(\.gitignore|\.editorconfig|\.env\.(example|sample)|tsconfig[^/]*\.json|(eslint|prettier|vitest|jest|playwright|babel)[^/]*)$/i;
/** A change to tables that already hold data. Adding a table is not one. */
const SCHEMA_CHANGE = /^[+-].*\b(ALTER\s+TABLE|DROP\s+(TABLE|COLUMN|INDEX)|RENAME\s+(TABLE|COLUMN))\b/im;

/**
 * Risk of a change, read from the change itself: which files it touches, what the scan finds in it and how
 * large it is. Deterministic, so the same diff always gets the same rating and the reason can be shown.
 */
export function rateDiff(d: { text: string; files: string[]; add: number; del: number }): { risk: 'Low' | 'Medium' | 'High'; why: string } {
  const code = d.files.filter(f => !SAFE_FILE.test(f) && !isTestFile(f));
  const hit = (rules: [RegExp, string][]) => [...new Set(rules.filter(([re]) => code.some(f => re.test(f))).map(([, what]) => what))];
  const scan = [...new Set(scanDiff(d.text).map(h => h.rule))];
  const high = [...hit(HIGH_FILES), ...(SCHEMA_CHANGE.test(d.text) ? ['tables that already hold data'] : []), ...(scan.length ? [`code the scan flags (${scan.join(', ')})`] : [])];
  if (high.length) return { risk: 'High', why: `It changes ${high.join(', ')}.` };
  const size = d.add + d.del;
  const medium = [...hit(MEDIUM_FILES), ...(size > 600 ? [`${size} lines`] : []), ...(code.length > 15 ? [`${code.length} code files`] : [])];
  if (medium.length) return { risk: 'Medium', why: `It changes ${medium.join(', ')}.` };
  return { risk: 'Low', why: code.length ? `A small change to ${code.length === 1 ? 'one code file' : `${code.length} code files`}, none of them sensitive.` : 'Only text, styles, images or tests changed.' };
}
