import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { nonnegativeInteger, objectKey } from './columns.js';
import { storageLocations } from './storage.js';

export const files = sqliteTable(
  'files',
  {
    id: integer('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    locationId: text('location_id')
      .notNull()
      .references(() => storageLocations.id),
    parentId: integer('parent_id'),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    nameKey: text('name_key').notNull(),
    searchName: text('search_name').notNull(),
    extension: text('extension'),
    modifiedAt: integer('modified_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    unique('files_id_location').on(table.id, table.locationId),
    foreignKey({
      name: 'files_parent_same_location',
      columns: [table.parentId, table.locationId],
      foreignColumns: [table.id, table.locationId],
    }),
    check(
      'files_name_present',
      sql`length(${table.name}) > 0 AND length(${table.nameKey}) > 0 AND length(${table.searchName}) > 0`,
    ),
    check('files_not_own_parent', sql`${table.parentId} <> ${table.id}`),
    uniqueIndex('files_live_child_name')
      .on(table.locationId, table.parentId, table.nameKey)
      .where(sql`${table.deletedAt} IS NULL AND ${table.parentId} IS NOT NULL`),
    uniqueIndex('files_live_root_name')
      .on(table.locationId, table.nameKey)
      .where(sql`${table.deletedAt} IS NULL AND ${table.parentId} IS NULL`),
    index('files_parent').on(table.parentId, table.locationId),
    index('files_live_children_modified')
      .on(table.locationId, table.parentId, table.modifiedAt, table.id)
      .where(sql`${table.deletedAt} IS NULL`),
    index('files_location_modified')
      .on(table.locationId, table.modifiedAt, table.id)
      .where(sql`${table.deletedAt} IS NULL`),
    index('files_live_name')
      .on(table.searchName, table.id)
      .where(sql`${table.deletedAt} IS NULL`),
    index('files_live_modified')
      .on(table.modifiedAt, table.id)
      .where(sql`${table.deletedAt} IS NULL`),
    index('files_live_extension')
      .on(table.extension, table.modifiedAt, table.id)
      .where(
        sql`${table.deletedAt} IS NULL AND ${table.extension} IS NOT NULL`,
      ),
    index('files_deleted')
      .on(table.deletedAt, table.id)
      .where(sql`${table.deletedAt} IS NOT NULL`),
  ],
);

export const fileVersions = sqliteTable(
  'file_versions',
  {
    id: integer('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    fileId: integer('file_id')
      .notNull()
      .references(() => files.id),
    versionNumber: integer('version_number').notNull(),
    isCurrent: integer('is_current', { mode: 'boolean' }).notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    mimeType: text('mime_type'),
    checksumAlgorithm: text('checksum_algorithm'),
    checksum: text('checksum'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    unique('file_versions_file_number').on(table.fileId, table.versionNumber),
    check('file_versions_number', nonnegativeInteger(table.versionNumber)),
    check('file_versions_size', nonnegativeInteger(table.sizeBytes)),
    check('file_versions_current_flag', sql`${table.isCurrent} IN (0, 1)`),
    check(
      'file_versions_checksum',
      sql`
    (${table.checksumAlgorithm} IS NULL AND ${table.checksum} IS NULL)
    OR (${table.checksumAlgorithm} IS NOT NULL AND ${table.checksum} IS NOT NULL
        AND length(${table.checksumAlgorithm}) > 0 AND length(${table.checksum}) > 0)
  `,
    ),
    uniqueIndex('file_versions_current')
      .on(table.fileId)
      .where(sql`${table.isCurrent} = 1`),
    index('file_versions_checksum_lookup').on(
      table.checksumAlgorithm,
      table.checksum,
    ),
    index('file_versions_current_size')
      .on(table.sizeBytes, table.id)
      .where(sql`${table.isCurrent} = 1`),
    index('file_versions_current_mime_size')
      .on(table.mimeType, table.sizeBytes, table.id)
      .where(sql`${table.isCurrent} = 1 AND ${table.mimeType} IS NOT NULL`),
  ],
);

export const fileLocations = sqliteTable(
  'file_locations',
  {
    id: integer('id').primaryKey(),
    versionId: integer('version_id')
      .notNull()
      .references(() => fileVersions.id),
    locationId: text('location_id')
      .notNull()
      .references(() => storageLocations.id),
    relativePath: text('relative_path').notNull(),
    pathKey: text('path_key').notNull(),
    verifiedAt: integer('verified_at'),
    removedAt: integer('removed_at'),
  },
  (table) => [
    uniqueIndex('file_locations_active_path')
      .on(table.locationId, table.pathKey)
      .where(sql`${table.removedAt} IS NULL`),
    index('file_locations_location').on(table.locationId),
    index('file_locations_version').on(table.versionId, table.removedAt),
  ],
);

export const filePreviews = sqliteTable(
  'file_previews',
  {
    id: integer('id').primaryKey(),
    versionId: integer('version_id')
      .notNull()
      .references(() => fileVersions.id),
    kind: text('kind').notNull(),
    variant: text('variant').notNull(),
    format: text('format').notNull(),
    width: integer('width'),
    height: integer('height'),
    objectKey: text('object_key').notNull().unique(),
    sizeBytes: integer('size_bytes').notNull(),
    checksumAlgorithm: text('checksum_algorithm').notNull(),
    checksum: text('checksum').notNull(),
    generatedAt: integer('generated_at').notNull(),
  },
  (table) => [
    unique('file_previews_variant').on(
      table.versionId,
      table.kind,
      table.variant,
      table.format,
    ),
    check('file_previews_object_key', objectKey(table.objectKey)),
    check('file_previews_size', nonnegativeInteger(table.sizeBytes)),
    check(
      'file_previews_dimensions',
      sql`
    (${table.width} IS NULL AND ${table.height} IS NULL)
    OR (typeof(${table.width}) = 'integer' AND ${table.width} > 0
        AND typeof(${table.height}) = 'integer' AND ${table.height} > 0)
  `,
    ),
  ],
);

export type FileEntry = typeof files.$inferSelect;
export type NewFileEntry = typeof files.$inferInsert;
export type FileVersion = typeof fileVersions.$inferSelect;
