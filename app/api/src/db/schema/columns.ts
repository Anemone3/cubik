import { sql } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';

// SQLite INTEGER is wider than the exact integer range of JavaScript number.
export function nonnegativeInteger(column: AnySQLiteColumn) {
  return sql`typeof(${column}) = 'integer' AND ${column} BETWEEN 0 AND 9007199254740991`;
}

export function objectKey(column: AnySQLiteColumn) {
  return sql`length(${column}) > 0 AND ${column} NOT GLOB '*[^a-z0-9_-]*'`;
}
