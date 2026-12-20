import { DatabaseSync } from 'node:sqlite';

/** Entity tables hold one JSON document per row. The shape is owned by @bytery/core types. */
const ENTITY_KINDS = ['agents', 'projects', 'tasks', 'steps', 'questions', 'decisions', 'guardrails', 'automations', 'autopilot', 'skills', 'chat'] as const;

export function openDb(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  // WAL with NORMAL sync: a power cut can lose the last few log lines, never the database.
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
  for (const k of ENTITY_KINDS) db.exec(`CREATE TABLE IF NOT EXISTS ${k} (id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
  db.exec(`
    CREATE INDEX IF NOT EXISTS steps_task ON steps (json_extract(data, '$.taskId'));
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, task_id TEXT, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_task ON events (task_id);
    CREATE INDEX IF NOT EXISTS events_detail ON events (ts) WHERE json_extract(data, '$.lvl') = 3;
    CREATE TABLE IF NOT EXISTS artifacts (task_id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deploys (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, ts INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return db;
}
