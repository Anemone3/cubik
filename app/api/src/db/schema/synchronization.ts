import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { nonnegativeInteger } from './columns.js';
import { devices } from './devices.js';
import { fileVersions } from './files.js';

export const syncGenerations = sqliteTable(
  'sync_generations',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    epoch: text('epoch').notNull(),
    registeredAt: integer('registered_at').notNull(),
    retiredAt: integer('retired_at'),
    checkpoint: integer('checkpoint'),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.epoch] }),
    uniqueIndex('sync_generations_active')
      .on(table.deviceId)
      .where(sql`${table.retiredAt} IS NULL`),
    check(
      'sync_generations_checkpoint',
      sql`${table.checkpoint} IS NULL OR (${nonnegativeInteger(table.checkpoint)})`,
    ),
    check(
      'sync_generations_retirement',
      sql`${table.retiredAt} >= ${table.registeredAt}`,
    ),
  ],
);

export const syncScans = sqliteTable(
  'sync_scans',
  {
    id: text('id').primaryKey().notNull(),
    deviceId: text('device_id').notNull(),
    epoch: text('epoch').notNull(),
    baselineSequence: integer('baseline_sequence'),
    startedAt: integer('started_at').notNull(),
    finishedAt: integer('finished_at'),
    outcome: text('outcome'),
  },
  (table) => [
    foreignKey({
      name: 'sync_scans_generation',
      columns: [table.deviceId, table.epoch],
      foreignColumns: [syncGenerations.deviceId, syncGenerations.epoch],
    }),
    index('sync_scans_generation_history').on(
      table.deviceId,
      table.epoch,
      table.startedAt,
    ),
    check(
      'sync_scans_baseline',
      sql`${table.baselineSequence} IS NULL OR (${nonnegativeInteger(table.baselineSequence)})`,
    ),
    check(
      'sync_scans_result',
      sql`
    (${table.finishedAt} IS NULL) = (${table.outcome} IS NULL) AND ${table.finishedAt} >= ${table.startedAt}
  `,
    ),
  ],
);

export const fileChanges = sqliteTable(
  'file_changes',
  {
    deviceId: text('device_id').notNull(),
    epoch: text('epoch').notNull(),
    sequence: integer('sequence').notNull(),
    kind: text('kind').notNull(),
    fileUid: text('file_uid').notNull(),
    versionId: integer('version_id').references(() => fileVersions.id),
    receivedAt: integer('received_at').notNull(),
    tombstoneAt: integer('tombstone_at'),
  },
  (table) => [
    primaryKey({ columns: [table.deviceId, table.epoch, table.sequence] }),
    foreignKey({
      name: 'file_changes_generation',
      columns: [table.deviceId, table.epoch],
      foreignColumns: [syncGenerations.deviceId, syncGenerations.epoch],
    }),
    index('file_changes_file').on(table.fileUid, table.receivedAt),
    index('file_changes_version').on(table.versionId),
    check('file_changes_sequence', nonnegativeInteger(table.sequence)),
  ],
);

export const syncConflicts = sqliteTable(
  'sync_conflicts',
  {
    id: integer('id').primaryKey(),
    deviceId: text('device_id').notNull(),
    epoch: text('epoch').notNull(),
    sequence: integer('sequence').notNull(),
    competingVersionId: integer('competing_version_id').references(
      () => fileVersions.id,
    ),
    kind: text('kind').notNull(),
    detectedAt: integer('detected_at').notNull(),
    resolvedAt: integer('resolved_at'),
    resolution: text('resolution'),
  },
  (table) => [
    foreignKey({
      name: 'sync_conflicts_change',
      columns: [table.deviceId, table.epoch, table.sequence],
      foreignColumns: [
        fileChanges.deviceId,
        fileChanges.epoch,
        fileChanges.sequence,
      ],
    }),
    index('sync_conflicts_change_lookup').on(
      table.deviceId,
      table.epoch,
      table.sequence,
    ),
    index('sync_conflicts_version').on(table.competingVersionId),
    index('sync_conflicts_open')
      .on(table.detectedAt, table.id)
      .where(sql`${table.resolvedAt} IS NULL`),
    check(
      'sync_conflicts_result',
      sql`
    (${table.resolvedAt} IS NULL) = (${table.resolution} IS NULL) AND ${table.resolvedAt} >= ${table.detectedAt}
  `,
    ),
  ],
);
