/** The reply contracts as text: appended to prompts and shown read-only on the Crew screen. No runtime dependencies, so the browser can import it. */
import type { AgentId } from './types.ts';

/** Human-readable shape, appended to the prompt and shown read-only on the Crew screen. */
export const CONTRACT_TEXT: Record<AgentId, string> = {
  planner: `{
  "preset": "feature | bugfix | quick-fix | docs | refactor | tests | deps | perf | spike | ...",
  "risk": "Low | Medium | High",
  "tasks": [{ "title": string, "criteria": string[], "labels": string[] }],
  "headline": string,          // one sentence, first person
  "question": Card | null
}`,
  builder: `{
  "status": "done | incomplete | question",
  "headline": string,          // one sentence: what changed
  "files": string[],
  "ran": string[],             // commands you executed
  "question": Card | null
}`,
  gates: `{
  "checks": [{ "cmd": string, "exit": number }],
  "passed": boolean
}                              // produced by code, no model`,
  security: `{
  "verdict": "pass | fail | needs_human",
  "headline": string,
  "findings": [{ "file": string, "line": number, "risk": string, "fix": string }],
  "question": Card | null      // required when verdict is needs_human
}`,
  tester: `{
  "verdict": "pass | fail",
  "headline": string,
  "ran": number, "passed": number, "added": number,
  "failures": [{ "test": string, "output": string }]
}`,
  reviewer: `{
  "headline": string,
  "findings": [{ "group": "bug | maintainability | non_blocking", "text": string, "file": string,
                 "criterion": number | null }],   // number of the review criterion it breaks, when it breaks one
  "guide": { "why": string, "steps": [{ "title": string, "why": string, "files": string[] }] }
}`,
  shipper: `{
  "headline": string,
  "title": string,             // pull request title
  "body": string               // pull request description, markdown
}`,
  qa: `{
  "headline": string,
  "criteria": [{ "text": string, "met": true | false | "unverified", "evidence": string }],
  "screenshots": string[]      // paths you saved
}`,
  explorer: `{
  "headline": string,
  "summary": string,
  "map": [{ "area": string, "files": string[] }],
  "root_cause": string | null,
  "risks": string[]
}`,
  scribe: `{
  "headline": string,
  "decisions": string[]        // one sentence each, only what was decided
}`,
  designer: `{
  "headline": string,
  "notes": [{ "element": string, "issue": string, "change": string }]
}`,
  chief: `{
  "answer": string | null,     // null when you cannot answer from context
  "escalate": boolean,
  "short": string,             // 18 words max
  "same_as": string | null     // id of an open question that already asks the same thing, else null
}`,
  dispatcher: `{
  "automation": string,
  "trigger": string,
  "task": string | null
}                              // produced by code, no model`,
};

export const Card_TEXT = `Card = { "short": string (the choice to make, 18 words max), "detail": string, "options": string[] (2 to 5) }`;
