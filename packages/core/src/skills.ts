/** Suggested skills and MCP servers. Installed into Bytery's own folder, pinned, assigned per agent. */
import type { Skill } from './types.ts';

export const SUGGESTED_SKILLS: Skill[] = [
  {
    "id": "ponytail",
    "name": "ponytail",
    "kind": "Skill",
    "src": "github.com/DietrichGebert/ponytail",
    "ver": "",
    "what": "Builds the smallest complete change. Fewer lines, fewer turns.",
    "installed": false
  },
  {
    "id": "impeccable",
    "name": "impeccable",
    "kind": "Skill",
    "src": "github.com/pbakaus/impeccable",
    "ver": "",
    "what": "Design craft and review for interface work.",
    "installed": false
  },
  {
    "id": "playwright-mcp",
    "name": "Playwright",
    "kind": "MCP",
    "src": "github.com/microsoft/playwright-mcp",
    "ver": "",
    "what": "A real browser for checks and screenshots.",
    "installed": false
  },
  {
    "id": "context7-mcp",
    "name": "Context7",
    "kind": "MCP",
    "src": "github.com/upstash/context7",
    "ver": "",
    "what": "Current library docs instead of guesses.",
    "installed": false
  },
  {
    "id": "github-mcp",
    "name": "GitHub",
    "kind": "MCP",
    "src": "github.com/github/github-mcp-server",
    "ver": "",
    "what": "Issues, PRs and review comments.",
    "installed": false
  },
  {
    "id": "sentry-mcp",
    "name": "Sentry",
    "kind": "MCP",
    "src": "github.com/getsentry/sentry-mcp",
    "ver": "",
    "what": "Production errors as context for bugfixes.",
    "installed": false
  }
];
