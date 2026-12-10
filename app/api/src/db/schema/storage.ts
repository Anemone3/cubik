import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { nonnegativeInteger } from './columns.js';
import { devices } from './devices.js';

export const storageVolumes = sqliteTable(
  'storage_volumes',
  {
    id: text('id').primaryKey().notNull(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    volumeKey: text('volume_key').notNull(),
    label: text('label'),
    capacityBytes: integer('capacity_bytes'),
    retiredAt: integer('retired_at'),
  },
  (table) => [
    unique('storage_volumes_device_key').on(table.deviceId, table.volumeKey),
    check(
      'storage_volumes_capacity',
      sql`${table.capacityBytes} IS NULL OR (${nonnegativeInteger(table.capacityBytes)})`,
    ),
  ],
);

export const storageLocations = sqliteTable(
  'storage_locations',
  {
    id: text('id').primaryKey().notNull(),
    volumeId: text('volume_id')
      .notNull()
      .references(() => storageVolumes.id),
    locationKey: text('location_key').notNull(),
    name: text('name').notNull(),
    relativeRoot: text('relative_root').notNull(),
    namePolicy: text('name_policy').notNull(),
    quotaBytes: integer('quota_bytes'),
    retiredAt: integer('retired_at'),
  },
  (table) => [
    unique('storage_locations_volume_key').on(
      table.volumeId,
      table.locationKey,
    ),
    check(
      'storage_locations_quota',
      sql`${table.quotaBytes} IS NULL OR (${nonnegativeInteger(table.quotaBytes)})`,
    ),
  ],
);
