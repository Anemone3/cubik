import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { nonnegativeInteger, objectKey } from './columns.js';
import { files, fileVersions } from './files.js';
import { users } from './identity.js';

export const cacheEntries = sqliteTable(
  'cache_entries',
  {
    id: integer('id').primaryKey(),
    versionId: integer('version_id')
      .notNull()
      .references(() => fileVersions.id),
    offsetBytes: integer('offset_bytes').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    objectKey: text('object_key').notNull().unique(),
    checksumAlgorithm: text('checksum_algorithm').notNull(),
    checksum: text('checksum').notNull(),
    createdAt: integer('created_at').notNull(),
    lastAccessedAt: integer('last_accessed_at').notNull(),
    expiresAt: integer('expires_at'),
    verifiedAt: integer('verified_at'),
    invalidatedAt: integer('invalidated_at'),
  },
  (table) => [
    unique('cache_entries_version_range').on(
      table.versionId,
      table.offsetBytes,
      table.sizeBytes,
    ),
    index('cache_entries_lru').on(table.lastAccessedAt, table.id),
    index('cache_entries_expiration')
      .on(table.expiresAt, table.id)
      .where(sql`${table.expiresAt} IS NOT NULL`),
    check('cache_entries_object_key', objectKey(table.objectKey)),
    check(
      'cache_entries_range',
      sql`
    ${nonnegativeInteger(table.offsetBytes)} AND ${nonnegativeInteger(table.sizeBytes)}
    AND ${table.offsetBytes} + ${table.sizeBytes} <= 9007199254740991
  `,
    ),
    check(
      'cache_entries_last_access',
      sql`${table.lastAccessedAt} >= ${table.createdAt}`,
    ),
    check(
      'cache_entries_expiration_order',
      sql`${table.expiresAt} >= ${table.createdAt}`,
    ),
  ],
);

export const pinnedFiles = sqliteTable(
  'pinned_files',
  {
    fileId: integer('file_id')
      .notNull()
      .references(() => files.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.fileId, table.userId] }),
    index('pinned_files_user').on(table.userId, table.fileId),
  ],
);
