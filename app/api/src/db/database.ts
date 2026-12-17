import Sqlite from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import { relations } from './schema';

export interface CreateDatabaseOptions {
  databasePath: string;
  migrationsFolder: string;
}

// Every SQLite connection, including future worker-owned connections, must use
// the same durability and concurrency policy.
export function configureDatabaseConnection(client: Sqlite.Database): void {
  client.pragma('foreign_keys = ON');
  client.pragma('journal_mode = WAL');
  client.pragma('busy_timeout = 5000');
  client.pragma('synchronous = FULL');
  client.pragma('wal_autocheckpoint = 1000');
  client.pragma('recursive_triggers = ON');

  assertPragma(client, 'foreign_keys', 1);
  assertPragma(client, 'journal_mode', 'wal');
  assertPragma(client, 'busy_timeout', 5000);
  assertPragma(client, 'synchronous', 2);
  assertPragma(client, 'wal_autocheckpoint', 1000);
  assertPragma(client, 'recursive_triggers', 1);
}

export function createDatabase({
  databasePath,
  migrationsFolder,
}: CreateDatabaseOptions) {
  const client = new Sqlite(databasePath, { timeout: 5000 });

  try {
    configureDatabaseConnection(client);
    const db = drizzle({ client, relations });
    migrate(db, { migrationsFolder });
    return db;
  } catch (error) {
    try {
      client.close();
    } catch (closeError) {
      throw new AggregateError(
        [error, closeError],
        'SQLite initialization and cleanup both failed',
      );
    }
    throw error;
  }
}

export type Database = ReturnType<typeof createDatabase>;

function assertPragma(
  client: Sqlite.Database,
  pragma: string,
  expected: string | number,
): void {
  const actual = client.pragma(pragma, { simple: true });
  if (actual !== expected) {
    throw new Error(
      `SQLite PRAGMA ${pragma} expected ${String(expected)}, received ${String(actual)}`,
    );
  }
}
