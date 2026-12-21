/**
 * Scripted runner: no model, deterministic replies that satisfy the contracts. Used by tests, the
 * Playwright suite and demos. Words in the task intent switch on the paths worth exercising:
 *   flaky      the builder leaves a marker that fails the gate `test ! -e .bytery-flaky` in round 1
 *   ask        the builder asks a question (the chief answers it; "ask the human" makes the chief escalate)
 *   vague      the planner asks a question before planning
 *   risky      security answers needs_human
 *   forbidden  the builder attempts `git push`, which the real guardrail check blocks
 *   stall      the builder ends round 1 "still running in the background" (unfinished work)
 *   database   the builder also writes a server file, so the change rates as medium risk
 *   drops      the builder writes a migration with a DROP TABLE line in every round (diff pattern scan)
 *   leak       the builder writes a file holding a planted key in round 1 (secret scan)
 *   buggy      the reviewer reports a bug in round 1
 *   unmet      QA marks the first criterion not met in round 1
 *   ui         the planner labels the task "ui", which brings in the designer
 */
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkToolUse } from '@bytery/core';
import type { GuardHit, RunOpts, RunResult, Runner } from './runner.ts';

/** Text under a "## Name" heading of the prompt. */
export function section(prompt: string, name: string): string {
  const m = new RegExp(`(?:^|\\n)## ${name}[^\\n]*\\n`).exec(prompt);
  if (!m) return '';
  const rest = prompt.slice(m.index + m[0].length);
  const end = rest.search(/\n## /);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}

const card = (short: string, options: string[]) => ({ short, detail: 'Asked by the fake runner.', options });

export function createFakeRunner(o: { delayMs?: number } = {}): Runner {
  return {
    name: 'fake',
    async run(opts: RunOpts): Promise<RunResult> {
      mkdirSync(opts.runDir, { recursive: true });
      const guardLog = path.join(opts.runDir, 'guard.jsonl');
      rmSync(guardLog, { force: true });
      const guards: GuardHit[] = [];
      const p = opts.prompt;
      const intent = section(p, 'Intent');
      const has = (w: string) => new RegExp(`\\b${w}\\b`, 'i').test(intent);
      const round = Number(/^Round: (\d+)/m.exec(p)?.[1] ?? 1);
      const criteria = section(p, 'Acceptance criteria').split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2).trim());
      const title = (intent.split('\n')[0] ?? 'Task').slice(0, 80) || 'Task';
      const say = (text: string) => opts.onEvent?.({ kind: 'text', text });
      const tool = (name: string, input: Record<string, unknown>): boolean => {
        opts.onEvent?.({ kind: 'tool', tool: name, text: String(input.command ?? input.file_path ?? '') });
        const block = checkToolUse({ tool: name, input, worktree: opts.cwd, dataDir: opts.env?.BYTERY_DATA, allowProtected: opts.env?.BYTERY_ALLOW_PROTECTED === '1', disabled: (opts.env?.BYTERY_DISABLED ?? '').split(',').filter(Boolean) });
        if (!block) return true;
        const hit = { ts: Date.now(), ...block, tool: name };
        guards.push(hit);
        appendFileSync(guardLog, JSON.stringify(hit) + '\n');
        opts.onEvent?.({ kind: 'tool_result', text: `Blocked by a Bytery guardrail. ${block.reason}` });
        return false;
      };
      const write = (file: string, text: string) => {
        if (tool('Write', { file_path: path.join(opts.cwd, file) })) writeFileSync(path.join(opts.cwd, file), text);
      };

      opts.onEvent?.({ kind: 'init', text: JSON.stringify({ plugins: [], skills: [], mcp_servers: [] }) });
      if (o.delayMs) {
        await new Promise<void>(r => {
          const t = setTimeout(r, o.delayMs);
          opts.signal?.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true });
        });
      }
      if (opts.signal?.aborted) return { text: '', turns: 0, ok: false, error: 'aborted', guards };

      let turns = 1, reply: unknown, prose = '';
      switch (opts.role) {
        case 'planner':
          reply = has('vague') && !section(p, 'Answer to your question')
            ? { preset: 'feature', risk: 'Low', tasks: [{ title, criteria: ['To be decided'], labels: [] }], headline: 'I need one answer before I plan this.', question: card('Which part should I plan first?', ['The smallest useful slice', 'Everything at once']) }
            : { preset: section(p, 'Preset') || 'feature', risk: 'Low', tasks: [{ title, criteria: ['The change does what the intent says', 'The checks pass', 'Nothing unrelated changes'], labels: has('ui') ? ['ui'] : [] }], headline: 'I planned one task with three criteria.', question: null };
          break;
        case 'builder': {
          turns = 3;
          if (has('ask') && !section(p, 'Answer to your question')) {
            reply = { status: 'question', headline: 'I need a decision before I build.', files: [], ran: [], question: card('Which option should I build?', ['The simple one', 'The flexible one']) };
            break;
          }
          say('Reading the code around the change.');
          if (has('forbidden')) tool('Bash', { command: 'git push origin main' });
          write('bytery-fake.md', `# ${title}\n\nBuilt by the fake runner, round ${round}.\n`);
          if (has('flaky')) { if (round === 1) write('.bytery-flaky', 'fails the gate in round 1\n'); else rmSync(path.join(opts.cwd, '.bytery-flaky'), { force: true }); }
          if (has('database')) write('server.js', 'export const rows = () => [];\n');
          if (has('drops')) write('migrate.sql', 'DROP TABLE IF EXISTS old_notes;\n');
          if (has('leak')) { if (round === 1) write('config.js', "export const key = 'AKIAIOSFODNN7EXAMPLE';\n"); else rmSync(path.join(opts.cwd, 'config.js'), { force: true }); }
          if (has('stall') && round === 1) prose = 'The build is still running in the background.';
          reply = { status: 'done', headline: `I wrote bytery-fake.md for round ${round}.`, files: ['bytery-fake.md'], ran: [], question: null };
          break;
        }
        case 'security':
          reply = has('risky')
            ? { verdict: 'needs_human', headline: 'This change needs your call.', findings: [{ file: 'bytery-fake.md', line: 1, risk: 'Touches something only you can approve', fix: 'Approve it or send it back' }], question: card('Approve the risky change?', ['Approve', 'Send it back']) }
            : { verdict: 'pass', headline: 'I found nothing risky in the diff.', findings: [], question: null };
          break;
        case 'tester':
          reply = { verdict: 'pass', headline: 'I ran 3 tests and all passed.', ran: 3, passed: 3, added: 0, failures: [] };
          break;
        case 'reviewer':
          reply = {
            headline: has('buggy') && round === 1 ? 'I found one bug.' : 'The change matches the intent.',
            findings: [has('buggy') && round === 1 ? { group: 'bug', text: 'The fake bug from round 1.', file: 'bytery-fake.md', criterion: section(p, 'Review criteria') ? 1 : null } : { group: 'non_blocking', text: 'The file could use a longer description.', file: 'bytery-fake.md' }],
            guide: { why: `It does what was asked: ${title}`, steps: [{ title: 'The change', why: 'The one file that changed.', files: ['bytery-fake.md'] }] },
          };
          break;
        case 'shipper':
          reply = { headline: 'I wrote the pull request.', title, body: `## Why\n${title}\n\n## What changed\n- bytery-fake.md` };
          break;
        case 'qa':
          reply = { headline: 'I checked every criterion.', criteria: criteria.map((text, i) => ({ text, met: !(has('unmet') && round === 1 && i === 0), evidence: 'bytery-fake.md exists and holds the title.' })), screenshots: [] };
          break;
        case 'explorer':
          reply = { headline: 'I mapped the repository.', summary: 'A small repository.', map: [{ area: 'root', files: ['README.md'] }], root_cause: null, risks: [] };
          break;
        case 'designer':
          reply = { headline: 'I have one note.', notes: [{ element: 'heading', issue: 'Low contrast', change: 'Use the primary text color' }] };
          break;
        case 'scribe':
          reply = { headline: 'I logged one decision.', decisions: [`Done: ${title}`] };
          break;
        case 'chief':
          if (section(p, 'Chat')) return { text: 'This is the fake chief. Nothing needs you right now.', turns: 1, ok: true, guards };
          reply = /ask the human/i.test(intent) && !/enough to decide/.test(section(p, 'What changed since this was asked'))
            ? { answer: null, escalate: true, short: 'This one is yours to decide.' }
            : { answer: 'Use the simple one.', escalate: false, short: 'I answered from the project direction.' };
          break;
        default:
          return { text: '', turns: 0, ok: false, error: `The fake runner has no script for ${opts.role}.`, guards };
      }
      const text = `${prose}\n\`\`\`json\n${JSON.stringify(reply, null, 2)}\n\`\`\``.trim();
      say(text);
      return { text, turns, ok: true, guards };
    },
  };
}
