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
import { devices } from './devices.js';
import { storageLocations } from './storage.js';

export const transfers = sqliteTable(
  'transfers',
  {
    id: text('id').primaryKey().notNull(),
    sourceDeviceId: text('source_device_id')
      .notNull()
      .references(() => devices.id),
    destinationDeviceId: text('destination_device_id')
      .notNull()
      .references(() => devices.id),
    destinationLocationId: text('destination_location_id')
      .notNull()
      .references(() => storageLocations.id),
    destinationRelativePath: text('destination_relative_path').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    expectedSizeBytes: integer('expected_size_bytes'),
    checksumAlgorithm: text('checksum_algorithm'),
    checksum: text('checksum'),
    stagingObjectKey: text('staging_object_key').unique(),
    createdAt: integer('created_at').notNull(),
    stagedAt: integer('staged_at'),
    deliveredAt: integer('delivered_at'),
    canceledAt: integer('canceled_at'),
  },
  (table) => [
    unique('transfers_source_request').on(
      table.sourceDeviceId,
      table.idempotencyKey,
    ),
    index('transfers_destination_location').on(table.destinationLocationId),
    index('transfers_destination').on(table.destinationDeviceId),
    index('transfers_pending_delivery')
      .on(table.destinationDeviceId, table.stagedAt, table.id)
      .where(
        sql`${table.stagedAt} IS NOT NULL AND ${table.deliveredAt} IS NULL AND ${table.canceledAt} IS NULL`,
      ),
    check(
      'transfers_size',
      sql`${table.expectedSizeBytes} IS NULL OR (${nonnegativeInteger(table.expectedSizeBytes)})`,
    ),
    check(
      'transfers_checksum_pair',
      sql`(${table.checksumAlgorithm} IS NULL) = (${table.checksum} IS NULL)`,
    ),
    check(
      'transfers_staging_key',
      sql`${table.stagingObjectKey} IS NULL OR (${objectKey(table.stagingObjectKey)})`,
    ),
    check(
      'transfers_verified_staging',
      sql`
    ${table.stagedAt} IS NULL OR (
      ${table.stagedAt} >= ${table.createdAt}
      AND ${table.expectedSizeBytes} IS NOT NULL AND ${table.checksum} IS NOT NULL
      AND (${table.stagingObjectKey} IS NOT NULL OR ${table.deliveredAt} IS NOT NULL OR ${table.canceledAt} IS NOT NULL)
    )
  `,
    ),
    check(
      'transfers_delivery',
      sql`
    ${table.deliveredAt} IS NULL OR (
      ${table.stagedAt} IS NOT NULL AND ${table.deliveredAt} >= ${table.stagedAt} AND ${table.canceledAt} IS NULL
    )
  `,
    ),
    check(
      'transfers_cancellation',
      sql`${table.canceledAt} >= coalesce(${table.stagedAt}, ${table.createdAt})`,
    ),
  ],
);

export const storageReservations = sqliteTable(
  'storage_reservations',
  {
    transferId: text('transfer_id')
      .primaryKey()
      .notNull()
      .references(() => transfers.id),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    releasedAt: integer('released_at'),
  },
  (table) => [
    index('storage_reservations_active')
      .on(table.expiresAt, table.transferId)
      .where(sql`${table.releasedAt} IS NULL`),
    check('storage_reservations_size', nonnegativeInteger(table.sizeBytes)),
    check(
      'storage_reservations_expiry',
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      'storage_reservations_release',
      sql`${table.releasedAt} >= ${table.createdAt}`,
    ),
  ],
);

export const uploadSessions = sqliteTable(
  'upload_sessions',
  {
    id: text('id').primaryKey().notNull(),
    transferId: text('transfer_id')
      .notNull()
      .references(() => transfers.id),
    protocol: text('protocol').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    committedOffset: integer('committed_offset'),
    partialObjectKey: text('partial_object_key').unique(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    completedAt: integer('completed_at'),
    canceledAt: integer('canceled_at'),
  },
  (table) => [
    unique('upload_sessions_request').on(
      table.transferId,
      table.idempotencyKey,
    ),
    index('upload_sessions_incomplete')
      .on(table.expiresAt, table.id)
      .where(sql`${table.completedAt} IS NULL AND ${table.canceledAt} IS NULL`),
    check(
      'upload_sessions_offset',
      sql`${table.committedOffset} IS NULL OR (${nonnegativeInteger(table.committedOffset)})`,
    ),
    check(
      'upload_sessions_object_key',
      sql`${table.partialObjectKey} IS NULL OR (${objectKey(table.partialObjectKey)})`,
    ),
    check(
      'upload_sessions_expiry',
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      'upload_sessions_completion',
      sql`
    ${table.completedAt} IS NULL OR (${table.completedAt} >= ${table.createdAt} AND ${table.canceledAt} IS NULL)
  `,
    ),
    check(
      'upload_sessions_cancellation',
      sql`${table.canceledAt} >= ${table.createdAt}`,
    ),
  ],
);

export const uploadParts = sqliteTable(
  'upload_parts',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => uploadSessions.id),
    partNumber: integer('part_number').notNull(),
    offsetBytes: integer('offset_bytes'),
    sizeBytes: integer('size_bytes').notNull(),
    checksumAlgorithm: text('checksum_algorithm').notNull(),
    checksum: text('checksum').notNull(),
    objectKey: text('object_key').notNull().unique(),
    receivedAt: integer('received_at').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sessionId, table.partNumber] }),
    check('upload_parts_number', nonnegativeInteger(table.partNumber)),
    check('upload_parts_size', nonnegativeInteger(table.sizeBytes)),
    check(
      'upload_parts_offset',
      sql`
    ${table.offsetBytes} IS NULL OR (
      ${nonnegativeInteger(table.offsetBytes)} AND ${table.offsetBytes} + ${table.sizeBytes} <= 9007199254740991
    )
  `,
    ),
    check('upload_parts_object_key', objectKey(table.objectKey)),
  ],
);
