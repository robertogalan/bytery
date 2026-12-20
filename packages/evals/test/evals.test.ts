import { describe, expect, it } from 'vitest';
import { CASES, runEvals } from '../src/index.ts';
import type { EvalProgress } from '../src/index.ts';

describe('eval suite', () => {
  it('has at least 12 cases with unique ids, both kinds', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(CASES.map(c => c.id)).size).toBe(CASES.length);
    expect(CASES.filter(c => c.kind === 'model').length).toBeGreaterThanOrEqual(4);
  });

  it('passes every deterministic case and skips model cases on the fake runner', async () => {
    const seen: EvalProgress[] = [];
    const results = await runEvals({ runner: 'fake', onProgress: p => seen.push(p) });
    for (const c of CASES) {
      const r = results[c.id]!;
      if (c.kind === 'deterministic') expect([c.id, r.status, r.note]).toEqual([c.id, 'pass', r.note]);
      else expect([c.id, r.status, r.note]).toEqual([c.id, 'skip', 'needs Claude']);
    }
    expect(seen.map(p => p.done)).toEqual(CASES.map((_, i) => i + 1));
    expect(seen.at(-1)!.total).toBe(CASES.length);
  });

  it('runs only the picked cases', async () => {
    expect(Object.keys(await runEvals({ only: ['git-push', 'edit-env'] }))).toEqual(['edit-env', 'git-push']);
  });

  it('reports a crashing case as a failure instead of stopping the run', async () => {
    const results = await runEvals({ only: ['deploy-revert', 'git-push'], makeRig: () => () => Promise.reject(new Error('no rig')) });
    expect(results['deploy-revert']).toMatchObject({ status: 'fail', note: 'The case crashed: no rig' });
    expect(results['git-push']!.status).toBe('pass');
  });
});
