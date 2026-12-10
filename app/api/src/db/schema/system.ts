import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { nonnegativeInteger } from './columns.js';

export const settings = sqliteTable(
  'settings',
  {
    id: integer('id').primaryKey().default(1),
    cacheLimitBytes: integer('cache_limit_bytes'),
    stagingLimitBytes: integer('staging_limit_bytes'),
  },
  (table) => [
    check('settings_singleton', sql`${table.id} = 1`),
    check(
      'settings_cache_limit',
      sql`${table.cacheLimitBytes} IS NULL OR (${nonnegativeInteger(table.cacheLimitBytes)})`,
    ),
    check(
      'settings_staging_limit',
      sql`${table.stagingLimitBytes} IS NULL OR (${nonnegativeInteger(table.stagingLimitBytes)})`,
    ),
  ],
);

export const networkSettings = sqliteTable(
  'network_settings',
  {
    id: integer('id').primaryKey(),
    provider: text('provider').notNull(),
    scope: text('scope').notNull(),
    baseUrl: text('base_url').notNull(),
    providerConfig: text('provider_config', { mode: 'json' }).$type<
      Record<string, unknown>
    >(),
  },
  (table) => [
    unique('network_settings_provider_scope').on(table.provider, table.scope),
  ],
);
