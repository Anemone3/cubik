import { z } from 'zod';

import type { HostOs } from '../../config/initializer/schema/schema-env';

/** Categories, not extensions: nobody should have to know what a .heic is. */
export const FILE_KINDS = [
  'images',
  'videos',
  'audio',
  'documents',
  'archives',
  'other',
] as const;

export type FileKind = (typeof FILE_KINDS)[number];

const limit = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const name = z.string().trim().min(1).max(60);
const allowedKinds = z.array(z.enum(FILE_KINDS)).max(FILE_KINDS.length);

/** What a Space is. */
const spaceSettingsSchema = z.object({
  name,
  path: z.string().trim().min(1).max(1024),
  /** Empty means any kind of file. */
  allowedKinds: allowedKinds.default([]),
  /** `null` means no limit. */
  maxBytes: limit.nullable().default(null),
  maxFiles: limit.nullable().default(null),
  maxFileBytes: limit.nullable().default(null),
});

export const createSpaceSchema = spaceSettingsSchema.extend({
  /** Create the folder when it does not exist, instead of refusing. */
  createFolder: z.boolean().default(false),
});

export type CreateSpace = z.infer<typeof createSpaceSchema>;

/**
 * What can change after a Space exists: everything but its folder. Every
 * field is required, so a field left out is never taken for "no limit".
 */
export const updateSpaceSchema = z.object({
  name,
  allowedKinds,
  maxBytes: limit.nullable(),
  maxFiles: limit.nullable(),
  maxFileBytes: limit.nullable(),
});

export type UpdateSpace = z.infer<typeof updateSpaceSchema>;

export const spaceIdSchema = z.string().regex(/^[a-f0-9]{12}$/);

/** Stored on the Space's container. `path` is the folder as the user reads it. */
export const spaceConfigSchema = spaceSettingsSchema.extend({
  createdAt: z.number().int(),
});

export type SpaceConfig = z.infer<typeof spaceConfigSchema>;

export type SpaceState = 'starting' | 'ready' | 'stopped' | 'failed';

export interface SpaceUsage {
  entries: number;
  totalBytes: number;
  availableBytes: number;
}

export interface Space extends SpaceConfig {
  id: string;
  state: SpaceState;
  /** `null` unless the Space is ready to answer. */
  usage: SpaceUsage | null;
}

/**
 * A Space as another Cubik answers it. A member reads the Spaces of its Root
 * through this: what another machine says is checked like any outside input.
 */
export const remoteSpaceSchema = spaceConfigSchema.extend({
  id: spaceIdSchema,
  state: z.enum(['starting', 'ready', 'stopped', 'failed']),
  usage: z
    .object({
      entries: z.number().nonnegative(),
      totalBytes: z.number().nonnegative(),
      availableBytes: z.number().nonnegative(),
    })
    .nullable(),
}) satisfies z.ZodType<Space>;

export interface SpaceOptions {
  hostOs: HostOs;
  /** `false` while this operating system has no location strategy. */
  supported: boolean;
  /** `false` when the Root cannot reach Docker, so no Space can be created. */
  dockerAvailable: boolean;
  suggestedPath: string | null;
  allowedRoots: readonly string[];
  fileKinds: readonly FileKind[];
}

export type SpaceProblem =
  | 'not_configured'
  | 'unsupported_os'
  | 'docker_unavailable'
  | 'path_not_absolute'
  | 'path_invalid'
  | 'path_outside_roots'
  | 'path_too_broad'
  | 'path_hidden'
  | 'path_system'
  | 'path_in_use'
  | 'folder_missing'
  | 'folder_unavailable'
  | 'folder_not_created'
  | 'folder_not_allowed'
  | 'space_not_found'
  | 'space_unavailable'
  | 'docker_failed'
  | 'root_answer_invalid';
