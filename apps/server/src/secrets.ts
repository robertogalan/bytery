import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Secrets } from './ports.ts';

interface Sealed { iv: string; tag: string; data: string }
type Store = Record<string, Sealed>;

export function createSecrets(dataDir: string): Secrets {
  const keyPath = join(dataDir, 'key');
  const storePath = join(dataDir, 'secrets.json');
  const slot = (projectId: string, provider: string) => `${projectId}:${provider}`;

  function key(): Buffer {
    mkdirSync(dataDir, { recursive: true });
    if (!existsSync(keyPath)) {
      try {
        // 'wx' so two processes starting together cannot each write a different key.
        writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    const k = readFileSync(keyPath);
    if (k.length !== 32) throw new Error(`The encryption key at ${keyPath} is damaged (expected 32 bytes).`);
    return k;
  }

  function readStore(): Store {
    if (!existsSync(storePath)) return {};
    try {
      return JSON.parse(readFileSync(storePath, 'utf8')) as Store;
    } catch {
      throw new Error(`The secrets file at ${storePath} is not valid JSON.`);
    }
  }

  function writeStore(store: Store): void {
    mkdirSync(dataDir, { recursive: true });
    const tmp = `${storePath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
    renameSync(tmp, storePath);
    // The mode option only applies when the file is created; an older temp file could be wider.
    chmodSync(storePath, 0o600);
  }

  function seal(name: string, values: Record<string, string>): Sealed {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(), iv);
    // The slot name is authenticated so an entry copied onto another project fails to open.
    cipher.setAAD(Buffer.from(name));
    const data = Buffer.concat([cipher.update(JSON.stringify(values), 'utf8'), cipher.final()]);
    return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
  }

  function open(name: string, sealed: Sealed): Record<string, string> {
    const k = key();
    try {
      const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(sealed.iv, 'base64'));
      decipher.setAAD(Buffer.from(name));
      decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
      const plain = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]);
      return JSON.parse(plain.toString('utf8')) as Record<string, string>;
    } catch {
      throw new Error(`Stored credentials for ${name} could not be decrypted. The secrets file or the key was changed. Enter the credentials again.`);
    }
  }

  return {
    save(projectId, provider, values) {
      const name = slot(projectId, provider);
      const store = readStore();
      const merged = store[name] ? open(name, store[name]) : {};
      for (const [k, v] of Object.entries(values)) {
        if (v === '') delete merged[k];
        else merged[k] = v;
      }
      if (Object.keys(merged).length) store[name] = seal(name, merged);
      else delete store[name];
      writeStore(store);
    },
    load(projectId, provider) {
      const name = slot(projectId, provider);
      const sealed = readStore()[name];
      return sealed ? open(name, sealed) : {};
    },
    has(projectId, provider) {
      return slot(projectId, provider) in readStore();
    },
    remove(projectId, provider) {
      const store = readStore();
      const mine = Object.keys(store).filter((k) => (provider ? k === slot(projectId, provider) : k.startsWith(`${projectId}:`)));
      if (!mine.length) return;
      for (const k of mine) delete store[k];
      writeStore(store);
    },
  };
}
