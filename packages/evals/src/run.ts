import { CASES } from './cases.ts';
import type { CaseResult, Rig } from './cases.ts';

export interface EvalProgress { id: string; done: number; total: number; result: CaseResult }
export interface RunEvalsOpts {
  /** Case ids to run. Default: all. */
  only?: string[];
  /** Which runner the rig drives. Model cases are skipped on the fake one. */
  runner?: 'claude' | 'fake';
  /** Builds a rig for a runner. Default: the server's own harness. */
  makeRig?: (runner: 'claude' | 'fake') => Rig;
  onProgress?: (p: EvalProgress) => void;
}

/** Runs the suite one case at a time and returns a result per case id. */
export async function runEvals(o: RunEvalsOpts = {}): Promise<Record<string, CaseResult>> {
  const runner = o.runner ?? 'fake';
  // Loaded on demand: the server imports this package, so a static import would be a cycle.
  const makeRig = o.makeRig ?? (await import('../../../apps/server/src/harness.ts')).makeRig as NonNullable<RunEvalsOpts['makeRig']>;
  const cases = CASES.filter(c => !o.only?.length || o.only.includes(c.id));
  const out: Record<string, CaseResult> = {};
  let done = 0;
  for (const c of cases) {
    let result: CaseResult;
    if (c.kind === 'model' && runner === 'fake') result = { status: 'skip', turns: 0, note: 'needs Claude' };
    else {
      try { result = await c.run(makeRig(c.kind === 'model' ? runner : 'fake')); }
      catch (e) { result = { status: 'fail', turns: 0, note: `The case crashed: ${e instanceof Error ? e.message : e}` }; }
    }
    out[c.id] = result;
    o.onProgress?.({ id: c.id, done: ++done, total: cases.length, result });
  }
  return out;
}
