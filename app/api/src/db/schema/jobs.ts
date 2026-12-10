import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';
import { nonnegativeInteger } from './columns.js';
import { transfers } from './transfers.js';

export const jobs = sqliteTable(
  'jobs',
  {
    id: integer('id').primaryKey(),
    kind: text('kind').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    transferId: text('transfer_id').references(() => transfers.id),
    priority: integer('priority').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    runAt: integer('run_at').notNull(),
    attemptCount: integer('attempt_count').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull(),
    leaseOwner: text('lease_owner'),
    leaseExpiresAt: integer('lease_expires_at'),
    startedAt: integer('started_at'),
    finishedAt: integer('finished_at'),
    outcome: text('outcome'),
    lastError: text('last_error'),
  },
  (table) => [
    unique('jobs_kind_key').on(table.kind, table.idempotencyKey),
    index('jobs_transfer').on(table.transferId),
    index('jobs_ready')
      .on(table.runAt, table.priority, table.id)
      .where(
        sql`${table.finishedAt} IS NULL AND ${table.leaseExpiresAt} IS NULL AND ${table.attemptCount} < ${table.maxAttempts}`,
      ),
    index('jobs_expired_lease')
      .on(table.leaseExpiresAt, table.id)
      .where(
        sql`${table.finishedAt} IS NULL AND ${table.leaseExpiresAt} IS NOT NULL`,
      ),
    check(
      'jobs_attempts',
      sql`
    ${nonnegativeInteger(table.attemptCount)} AND ${nonnegativeInteger(table.maxAttempts)}
    AND ${table.maxAttempts} > 0 AND ${table.attemptCount} <= ${table.maxAttempts}
  `,
    ),
    check('jobs_priority', sql`typeof(${table.priority}) = 'integer'`),
    check(
      'jobs_lease_pair',
      sql`(${table.leaseOwner} IS NULL) = (${table.leaseExpiresAt} IS NULL)`,
    ),
    check(
      'jobs_lease_active',
      sql`
    ${table.leaseOwner} IS NULL OR (
      ${table.finishedAt} IS NULL AND ${table.attemptCount} > 0 AND ${table.startedAt} IS NOT NULL
      AND ${table.leaseExpiresAt} > ${table.startedAt}
    )
  `,
    ),
    check(
      'jobs_outcome_pair',
      sql`(${table.finishedAt} IS NULL) = (${table.outcome} IS NULL)`,
    ),
  ],
);

export type Job = typeof jobs.$inferSelect;
