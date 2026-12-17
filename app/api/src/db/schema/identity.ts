import {
  integer,
  sqliteTable,
  text,
  unique,
  index,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey().notNull(),
  displayName: text('display_name'),
  createdAt: integer('created_at').notNull(),
});

export const userIdentities = sqliteTable(
  'user_identities',
  {
    id: integer('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    provider: text('provider').notNull(),
    scope: text('scope').notNull(),
    subject: text('subject').notNull(),
    email: text('email'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    unique('user_identities_provider_subject').on(
      table.provider,
      table.scope,
      table.subject,
    ),
    index('user_identities_user').on(table.userId),
  ],
);
