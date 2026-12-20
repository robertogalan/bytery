/**
 * Reply contracts: the exact JSON each agent must end its turn with. Fixed in code, shown read-only
 * in the UI. The persona (soul.md) is editable; this is not, because the pipeline parses it.
 */
import { z } from 'zod';

/** A question for the user, rendered as a tappable card. */
export const Card = z.object({
  short: z.string().max(200),
  detail: z.string().default(''),
  options: z.array(z.string()).min(2).max(5),
});
const question = Card.nullable().default(null);
const risk = z.enum(['Low', 'Medium', 'High']);

export const CONTRACTS = {
  planner: z.object({
    preset: z.string(),
    risk,
    tasks: z.array(z.object({ title: z.string().max(120), criteria: z.array(z.string()).min(1).max(8), labels: z.array(z.string()).default([]) })).min(1).max(6),
    headline: z.string(),
    question,
  }),
  builder: z.object({
    status: z.enum(['done', 'incomplete', 'question']),
    headline: z.string(),
    files: z.array(z.string()).default([]),
    ran: z.array(z.string()).default([]),
    question,
  }),
  security: z.object({
    verdict: z.enum(['pass', 'fail', 'needs_human']),
    headline: z.string(),
    findings: z.array(z.object({ file: z.string(), line: z.number().default(0), risk: z.string(), fix: z.string() })).default([]),
    question,
  }),
  tester: z.object({
    verdict: z.enum(['pass', 'fail']),
    headline: z.string(),
    ran: z.number().default(0), passed: z.number().default(0), added: z.number().default(0),
    failures: z.array(z.object({ test: z.string(), output: z.string() })).default([]),
  }),
  reviewer: z.object({
    headline: z.string(),
    findings: z.array(z.object({ group: z.enum(['bug', 'maintainability', 'non_blocking']), text: z.string(), file: z.string().default(''), criterion: z.number().int().min(1).nullish() })).default([]),
    guide: z.object({ why: z.string(), steps: z.array(z.object({ title: z.string(), why: z.string(), files: z.array(z.string()).default([]) })) }),
  }),
  shipper: z.object({
    headline: z.string(),
    title: z.string().max(100),
    body: z.string(),
  }),
  qa: z.object({
    headline: z.string(),
    criteria: z.array(z.object({ text: z.string(), met: z.union([z.boolean(), z.literal('unverified')]), evidence: z.string() })),
    screenshots: z.array(z.string()).default([]),
  }),
  explorer: z.object({
    headline: z.string(),
    summary: z.string(),
    map: z.array(z.object({ area: z.string(), files: z.array(z.string()).default([]) })).default([]),
    root_cause: z.string().nullable().default(null),
    risks: z.array(z.string()).default([]),
  }),
  scribe: z.object({
    headline: z.string(),
    decisions: z.array(z.string()).default([]),
  }),
  designer: z.object({
    headline: z.string(),
    notes: z.array(z.object({ element: z.string(), issue: z.string(), change: z.string() })).default([]),
  }),
  chief: z.object({
    answer: z.string().nullable(),
    escalate: z.boolean(),
    short: z.string().max(200),
    /** Id of an open question that already asks the same thing. */
    same_as: z.string().nullable().optional(),
  }),
} as const;

export type ContractId = keyof typeof CONTRACTS;
export type Reply<K extends ContractId> = z.infer<(typeof CONTRACTS)[K]>;

export { CONTRACT_TEXT, Card_TEXT } from './contract-text.ts';

/** Pulls the last JSON object out of a model reply (fenced or bare) and validates it. */
export function parseReply<K extends ContractId>(id: K, text: string): { ok: true; value: Reply<K> } | { ok: false; error: string } {
  const candidates = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map(m => m[1]!);
  const lastBrace = text.lastIndexOf('}');
  if (lastBrace >= 0) {
    // Walk back to the matching opening brace of the last object in the text.
    let depth = 0, inStr = false;
    for (let i = lastBrace; i >= 0; i--) {
      const c = text[i]!;
      if (c === '"' && text[i - 1] !== '\\') inStr = !inStr;
      if (inStr) continue;
      if (c === '}') depth++;
      else if (c === '{' && --depth === 0) { candidates.push(text.slice(i, lastBrace + 1)); break; }
    }
  }
  let error = 'No JSON object found in the reply.';
  for (const raw of candidates.reverse()) {
    try {
      const res = CONTRACTS[id].safeParse(JSON.parse(raw));
      if (res.success) return { ok: true, value: res.data as Reply<K> };
      error = res.error.issues.slice(0, 4).map(i => `${i.path.join('.') || 'reply'}: ${i.message}`).join('; ');
    } catch (e) { error = `Invalid JSON: ${(e as Error).message}`; }
  }
  return { ok: false, error };
}
