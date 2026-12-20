import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect } from '../src/engine.ts';

describe('stack detection', () => {
  it('gives projects in other languages their own default checks', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bytery-stack-'));
    const only = (file: string) => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); writeFileSync(path.join(dir, file), ''); return detect(dir); };
    expect(only('Package.swift')).toEqual({ stack: 'Swift', gates: [{ name: 'build', cmd: 'swift build' }, { name: 'test', cmd: 'swift test' }] });
    expect(only('go.mod').gates.map(g => g.cmd)).toEqual(['go vet ./...', 'go test ./...']);
    expect(only('Cargo.toml').gates.map(g => g.cmd)).toEqual(['cargo build', 'cargo test']);
    expect(only('pyproject.toml')).toEqual({ stack: 'Python', gates: [] });
    mkdirSync(path.join(dir, 'tests'));
    expect(detect(dir).gates).toEqual([{ name: 'test', cmd: 'python -m pytest' }]);
    rmSync(dir, { recursive: true, force: true });
  });
});
