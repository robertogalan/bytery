/** Installs a suggested skill or MCP server into Bytery's own folder, pinned to a commit. */
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { Skill } from '@bytery/core';
import { checkRepo, git, head } from './git.ts';
import { findSkillDirs } from './runner.ts';
import type { Store } from './store.ts';

// MCP servers whose repo root is not the published package.
const MCP_PACKAGES: Record<string, string> = { 'context7-mcp': '@upstash/context7-mcp', 'sentry-mcp': '@sentry/mcp-server' };

export async function installSkill(store: Store, dataDir: string, id: string): Promise<Skill> {
  const skill = store.get('skills', id);
  if (!skill) throw new Error('No such skill.');
  const dir = path.join(dataDir, 'skills', id);
  const url = /^(\/|\.|[\w+.-]+:\/\/|[\w.-]+@)/.test(skill.src) ? skill.src : `https://${skill.src}`;
  checkRepo(url);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.dirname(dir), { recursive: true });
  await git(path.dirname(dir), ['clone', '-q', '--depth', '1', '--', url, dir]);
  const sha = await head(dir);
  try {
    if (skill.kind === 'Skill') {
      if (!findSkillDirs(dir, id).length) throw new Error(`${skill.name} has no SKILL.md, so there is nothing to give an agent.`);
    } else {
      const pkgFile = path.join(dir, 'package.json');
      const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) as { name?: string; version?: string; private?: boolean } : {};
      const name = MCP_PACKAGES[id] ?? (pkg.private ? undefined : pkg.name);
      if (!name) throw new Error(`Bytery does not know how to start ${skill.name}. It needs a published npm package.`);
      // The entry the runner passes with --mcp-config, only to agents that were assigned this server.
      const spec = MCP_PACKAGES[id] || !pkg.version ? name : `${name}@${pkg.version}`;
      writeFileSync(path.join(dir, 'mcp.json'), JSON.stringify({ mcpServers: { [id]: { command: 'npx', args: ['-y', spec] } } }, null, 2));
    }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return store.put('skills', { ...skill, ver: sha.slice(0, 12), installed: true });
}
