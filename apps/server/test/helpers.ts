import { rmSync } from 'node:fs';
import type { Task } from '@bytery/core';
import { createHarness, makeRepo } from '../src/harness.ts';

type Opts = NonNullable<Parameters<typeof createHarness>[0]> & { files?: Record<string, string>; fileUrl?: boolean };

/** A harness with one project ("Ledger", key LED) on a fresh fixture repo. */
export async function world(o: Opts = {}) {
  const h = createHarness(o);
  const repo = await makeRepo(o.files ?? { 'README.md': '# fixture\n' });
  const project = await h.engine.createProject({ name: 'Ledger', repo: o.fileUrl ? `file://${repo}` : repo });
  const { store, engine } = h;
  return {
    ...h, repo, project,
    task: (id: string): Task => store.get('tasks', id)!,
    /** Files an intent and waits until nothing is running. A null preset lets the Planner pick. */
    async go(intent: string, preset: string | null = 'quick-fix'): Promise<Task> {
      const [t] = await engine.fileTasks(project.id, intent, preset ?? undefined);
      await engine.idle();
      return store.get('tasks', t!.id)!;
    },
    async until(test: () => boolean, ms = 10_000) {
      for (const end = Date.now() + ms; !test();) {
        if (Date.now() > end) throw new Error('Timed out waiting for a condition.');
        await new Promise(r => setTimeout(r, 15));
      }
    },
    async done() { await h.close(); rmSync(repo, { recursive: true, force: true }); },
  };
}
