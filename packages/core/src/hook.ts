/**
 * Claude Code PreToolUse hook. Claude Code runs this before every tool call, even with permissions
 * skipped. Exit code 2 blocks the call and feeds stderr back to the model.
 *
 * Env: BYTERY_WORKTREE (required), BYTERY_DATA, BYTERY_ALLOW_PROTECTED=1, BYTERY_DISABLED=id,id, BYTERY_GUARD_LOG=file.
 */
import { appendFileSync } from 'node:fs';
import { checkToolUse } from './guardrails.ts';

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { raw += c; });
process.stdin.on('end', () => {
  const worktree = process.env.BYTERY_WORKTREE;
  // Fail closed: a hook that cannot check must not allow.
  if (!worktree) { console.error('Bytery guardrail hook: BYTERY_WORKTREE is not set.'); process.exit(2); }
  let call: { tool_name?: string; tool_input?: Record<string, unknown>; cwd?: string };
  let block: ReturnType<typeof checkToolUse>;
  try {
    call = JSON.parse(raw);
    block = checkToolUse({
      tool: call.tool_name ?? '', input: call.tool_input ?? {}, worktree, cwd: call.cwd, dataDir: process.env.BYTERY_DATA,
      allowProtected: process.env.BYTERY_ALLOW_PROTECTED === '1',
      disabled: (process.env.BYTERY_DISABLED ?? '').split(',').filter(Boolean),
    });
  } catch { console.error('Bytery guardrail hook: the tool call could not be checked.'); process.exit(2); }
  if (!block) process.exit(0);
  if (process.env.BYTERY_GUARD_LOG) appendFileSync(process.env.BYTERY_GUARD_LOG, JSON.stringify({ ts: Date.now(), ...block, tool: call.tool_name }) + '\n');
  console.error(`Blocked by a Bytery guardrail. ${block.reason} Do not retry it; continue the task another way or ask.`);
  process.exit(2);
});
