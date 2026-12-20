/** Pipeline presets. A preset is data: which stages run, who leads, and what the Builder is told. */
import type { StageId } from './types.ts';

export interface Preset {
  id: string;
  name: string;
  /** Line stages that run, in this order (Add tests puts the Tester first). */
  runs: StageId[];
  /** Support agent that goes first (Explorer on bugfix, explore, install). */
  lead: 'explorer' | null;
  out: string;
  instructions: string;
  /** Read-only presets never commit or ship. */
  readOnly: boolean;
  /** Lets the run edit protected paths (lockfiles, CI) that are otherwise refused. */
  allowProtected: boolean;
}

export const PRESETS: Preset[] = [
  {
    "id": "feature",
    "name": "Feature",
    "runs": [
      "planner",
      "builder",
      "gates",
      "security",
      "tester",
      "reviewer",
      "shipper",
      "qa"
    ],
    "lead": null,
    "out": "PR, deployed if CD is on",
    "instructions": "Build the feature described by the intent. Meet every acceptance criterion.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "bugfix",
    "name": "Bugfix",
    "runs": [
      "planner",
      "builder",
      "gates",
      "security",
      "tester",
      "reviewer",
      "shipper",
      "qa"
    ],
    "lead": "explorer",
    "out": "Root cause first, then a PR with the regression test",
    "instructions": "Reproduce the bug with a failing test first. Then fix the root cause. The regression test stays in the PR.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "quick-fix",
    "name": "Quick fix",
    "runs": [
      "builder",
      "gates",
      "shipper"
    ],
    "lead": null,
    "out": "PR",
    "instructions": "A small, obvious change. Touch as little as possible.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "new-project",
    "name": "New project",
    "runs": [
      "planner",
      "builder",
      "gates",
      "shipper"
    ],
    "lead": null,
    "out": "New repo with a live URL",
    "instructions": "Scaffold a new repository from the description: stack, folder structure, lint, typecheck, tests, CI workflow, README and a first working page or endpoint.",
    "readOnly": false,
    "allowProtected": true
  },
  {
    "id": "explore",
    "name": "Explore a repo",
    "runs": [],
    "lead": "explorer",
    "out": "Report: architecture, how to run it, risks",
    "instructions": "Read only. Map the repository: what it is, its architecture, how to run it, its risks and the quality of the code. Change nothing.",
    "readOnly": true,
    "allowProtected": false
  },
  {
    "id": "install",
    "name": "Install a repo",
    "runs": [
      "builder",
      "gates",
      "qa"
    ],
    "lead": "explorer",
    "out": "Running app and the exact steps",
    "instructions": "Clone, install, configure and run the project. Record every command that was needed. Finish with the app running and a health check.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "docs",
    "name": "Write docs",
    "runs": [
      "builder",
      "gates",
      "reviewer",
      "shipper"
    ],
    "lead": null,
    "out": "PR, docs checked against the code",
    "instructions": "Write or update documentation only. Every statement must match the code. Do not change behaviour.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "refactor",
    "name": "Refactor",
    "runs": [
      "builder",
      "gates",
      "tester",
      "reviewer",
      "shipper"
    ],
    "lead": null,
    "out": "PR, same tests green",
    "instructions": "Improve the structure without changing behaviour. The same tests must be green before and after.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "tests",
    "name": "Add tests",
    "runs": [
      "tester",
      "gates",
      "shipper"
    ],
    "lead": null,
    "out": "PR with coverage before and after",
    "instructions": "Add tests for untested risky logic. Report coverage before and after. Do not change production code unless a test proves a bug.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "deps",
    "name": "Dependency upgrade",
    "runs": [
      "builder",
      "gates",
      "security",
      "tester",
      "shipper"
    ],
    "lead": null,
    "out": "PR",
    "instructions": "Upgrade dependencies. Read the changelogs for breaking changes. Lockfile edits are allowed for this preset.",
    "readOnly": false,
    "allowProtected": true
  },
  {
    "id": "audit",
    "name": "Security audit",
    "runs": [
      "security"
    ],
    "lead": null,
    "out": "Findings report, optional fix tasks",
    "instructions": "Read only. Audit the code for security problems. Report each finding with file, line, risk and fix. Change nothing.",
    "readOnly": true,
    "allowProtected": false
  },
  {
    "id": "review",
    "name": "Review a PR",
    "runs": [
      "security",
      "reviewer"
    ],
    "lead": null,
    "out": "Review comments and a guide",
    "instructions": "Read only. Review the given pull request against the project direction and review criteria.",
    "readOnly": true,
    "allowProtected": false
  },
  {
    "id": "perf",
    "name": "Performance",
    "runs": [
      "builder",
      "gates",
      "tester",
      "qa"
    ],
    "lead": null,
    "out": "PR with before and after numbers",
    "instructions": "Measure first, change one thing, measure again. Report the before and after numbers.",
    "readOnly": false,
    "allowProtected": false
  },
  {
    "id": "spike",
    "name": "Spike",
    "runs": [
      "builder"
    ],
    "lead": null,
    "out": "Findings and a recommendation",
    "instructions": "Explore the idea on a throwaway branch. Nothing ships. End with findings and a recommendation.",
    "readOnly": true,
    "allowProtected": false
  }
];

export const presetById = (id: string): Preset => PRESETS.find(p => p.id === id) ?? PRESETS[0]!;
