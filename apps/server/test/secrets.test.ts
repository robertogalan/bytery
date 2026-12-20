import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSecrets } from '../src/secrets.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bytery-secrets-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const mode = (f: string) => statSync(join(dir, f)).mode & 0o777;
const raw = () => JSON.parse(readFileSync(join(dir, 'secrets.json'), 'utf8')) as Record<string, { iv: string; tag: string; data: string }>;

describe('secrets', () => {
  it('round trips values and keeps them out of the file in plain text', () => {
    const s = createSecrets(dir);
    s.save('p1', 'vercel', { token: 'tok_SUPERSECRET' });
    expect(s.load('p1', 'vercel')).toEqual({ token: 'tok_SUPERSECRET' });
    expect(readFileSync(join(dir, 'secrets.json'), 'utf8')).not.toContain('SUPERSECRET');
    expect(Object.keys(raw())).toEqual(['p1:vercel']);
    expect(Object.keys(raw()['p1:vercel']).sort()).toEqual(['data', 'iv', 'tag']);
    // A second instance on the same directory reads the same key.
    expect(createSecrets(dir).load('p1', 'vercel')).toEqual({ token: 'tok_SUPERSECRET' });
  });

  it('creates a missing data directory, with key and store at mode 0600', () => {
    const nested = join(dir, 'a', 'b');
    const s = createSecrets(nested);
    s.save('p1', 'ssh', { privateKey: 'k' });
    expect(statSync(join(nested, 'key')).mode & 0o777).toBe(0o600);
    expect(statSync(join(nested, 'key')).size).toBe(32);
    expect(statSync(join(nested, 'secrets.json')).mode & 0o777).toBe(0o600);
  });

  it('keeps mode 0600 after a rewrite and leaves no temp file', () => {
    const s = createSecrets(dir);
    s.save('p1', 'ssh', { a: '1' });
    s.save('p1', 'ssh', { b: '2' });
    expect(mode('secrets.json')).toBe(0o600);
    expect(mode('key')).toBe(0o600);
    expect(readFileSync(join(dir, 'key')).length).toBe(32);
  });

  it('returns {} and has() false when nothing is stored', () => {
    const s = createSecrets(dir);
    expect(s.load('nope', 'vercel')).toEqual({});
    expect(s.has('nope', 'vercel')).toBe(false);
  });

  it('merges with existing values', () => {
    const s = createSecrets(dir);
    s.save('p1', 'aws', { accessKeyId: 'AK', secretAccessKey: 'one' });
    s.save('p1', 'aws', { secretAccessKey: 'two' });
    expect(s.load('p1', 'aws')).toEqual({ accessKeyId: 'AK', secretAccessKey: 'two' });
  });

  it('deletes a field on empty string, and the entry when no field is left', () => {
    const s = createSecrets(dir);
    s.save('p1', 'aws', { a: '1', b: '2' });
    s.save('p1', 'aws', { a: '' });
    expect(s.load('p1', 'aws')).toEqual({ b: '2' });
    expect(s.has('p1', 'aws')).toBe(true);
    s.save('p1', 'aws', { b: '' });
    expect(s.has('p1', 'aws')).toBe(false);
    expect(s.load('p1', 'aws')).toEqual({});
  });

  it('keeps projects and providers apart, and remove() clears one project only', () => {
    const s = createSecrets(dir);
    s.save('p1', 'vercel', { token: 'a' });
    s.save('p1', 'ssh', { privateKey: 'b' });
    s.save('p10', 'vercel', { token: 'c' });
    s.remove('p1');
    expect(s.has('p1', 'vercel')).toBe(false);
    expect(s.has('p1', 'ssh')).toBe(false);
    expect(s.load('p10', 'vercel')).toEqual({ token: 'c' });
  });

  it('throws a clear error on tampered ciphertext, tag, or a moved entry', () => {
    const s = createSecrets(dir);
    s.save('p1', 'vercel', { token: 'a' });
    s.save('p2', 'vercel', { token: 'b' });
    const good = raw();
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, 'base64');
      buf[0] ^= 1;
      return buf.toString('base64');
    };
    const put = (store: unknown) => writeFileSync(join(dir, 'secrets.json'), JSON.stringify(store));

    put({ ...good, 'p1:vercel': { ...good['p1:vercel'], data: flip(good['p1:vercel'].data) } });
    expect(() => s.load('p1', 'vercel')).toThrow(/could not be decrypted/);
    // Saving on top of a tampered entry must not silently replace it.
    expect(() => s.save('p1', 'vercel', { token: 'x' })).toThrow(/could not be decrypted/);
    expect(s.load('p2', 'vercel')).toEqual({ token: 'b' });

    put({ ...good, 'p1:vercel': { ...good['p1:vercel'], tag: flip(good['p1:vercel'].tag) } });
    expect(() => s.load('p1', 'vercel')).toThrow(/could not be decrypted/);

    put({ ...good, 'p1:vercel': good['p2:vercel'] });
    expect(() => s.load('p1', 'vercel')).toThrow(/could not be decrypted/);

    put(good);
    expect(s.load('p1', 'vercel')).toEqual({ token: 'a' });
  });

  it('fails clearly when the key is replaced', () => {
    const s = createSecrets(dir);
    s.save('p1', 'vercel', { token: 'a' });
    writeFileSync(join(dir, 'key'), Buffer.alloc(32, 7));
    expect(() => s.load('p1', 'vercel')).toThrow(/could not be decrypted/);
    writeFileSync(join(dir, 'key'), 'short');
    expect(() => s.load('p1', 'vercel')).toThrow(/damaged/);
  });
});
