import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { users } from './identity.js';
import { networkSettings } from './system.js';

export const devices = sqliteTable(
  'devices',
  {
    id: text('id').primaryKey().notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    createdAt: integer('created_at').notNull(),
    lastSeenAt: integer('last_seen_at'),
    revokedAt: integer('revoked_at'),
  },
  (table) => [index('devices_user').on(table.userId)],
);

export const deviceEndpoints = sqliteTable(
  'device_endpoints',
  {
    id: integer('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    networkId: integer('network_id')
      .notNull()
      .references(() => networkSettings.id),
    address: text('address').notNull(),
    externalNodeId: text('external_node_id'),
    lastSeenAt: integer('last_seen_at'),
  },
  (table) => [
    unique('device_endpoints_address').on(
      table.deviceId,
      table.networkId,
      table.address,
    ),
    index('device_endpoints_network_node').on(
      table.networkId,
      table.externalNodeId,
    ),
  ],
);

export const deviceCredentials = sqliteTable(
  'device_credentials',
  {
    id: text('id').primaryKey().notNull(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id),
    secretHash: text('secret_hash').notNull().unique(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at'),
    revokedAt: integer('revoked_at'),
  },
  (table) => [
    index('device_credentials_device').on(table.deviceId),
    check(
      'device_credentials_expiry',
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      'device_credentials_revoked',
      sql`${table.revokedAt} >= ${table.createdAt}`,
    ),
  ],
);

export const pairingTokens = sqliteTable(
  'pairing_tokens',
  {
    id: text('id').primaryKey().notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    allowedDeviceKind: text('allowed_device_kind'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    revokedAt: integer('revoked_at'),
    consumedAt: integer('consumed_at'),
    consumedBy: text('consumed_by').references(() => devices.id),
  },
  (table) => [
    index('pairing_tokens_creator').on(table.createdBy),
    index('pairing_tokens_consumer')
      .on(table.consumedBy)
      .where(sql`${table.consumedBy} IS NOT NULL`),
    check(
      'pairing_tokens_expiry',
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      'pairing_tokens_consumption',
      sql`
    (${table.consumedAt} IS NULL AND ${table.consumedBy} IS NULL)
    OR (${table.consumedAt} IS NOT NULL AND ${table.consumedBy} IS NOT NULL
        AND ${table.consumedAt} >= ${table.createdAt} AND ${table.consumedAt} < ${table.expiresAt}
        AND ${table.revokedAt} IS NULL)
  `,
    ),
    check(
      'pairing_tokens_revoked',
      sql`${table.revokedAt} >= ${table.createdAt}`,
    ),
  ],
);
