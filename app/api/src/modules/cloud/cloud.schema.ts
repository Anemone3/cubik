import { z } from 'zod';

import { spaceIdSchema } from '../spaces/spaces.schema';

export const CLOUD_PROVIDERS = ['google-drive', 'mega'] as const;

export type CloudProviderId = (typeof CLOUD_PROVIDERS)[number];

const limit = z.number().int().positive().max(999_999_999).nullable();

const keep = z.number().int().min(0).max(999);

/**
 * When and what this machine backs up. Each machine backs up its own Spaces:
 * it is the one that has the files.
 */
export const cloudSyncSchema = z.object({
  enabled: z.boolean(),
  frequency: z.enum(['manual', 'hourly', 'every6h', 'daily']),
  /** For `daily`: the hour on this machine's clock. */
  dailyAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** The Spaces that are backed up. Empty means all of this machine's. */
  spaces: z.array(spaceIdSchema).max(100),
  /** Bigger files stay out of the backup. `null` means no limit. */
  maxFileMegabytes: limit,
  uploadLimitKbps: limit,
  /** How many backups are kept. All zero means every one of them. */
  retention: z.object({ daily: keep, weekly: keep, monthly: keep }),
});

export type CloudSync = z.infer<typeof cloudSyncSchema>;

export const DEFAULT_CLOUD_SYNC: CloudSync = {
  enabled: false,
  frequency: 'daily',
  dailyAt: '03:00',
  spaces: [],
  maxFileMegabytes: null,
  uploadLimitKbps: null,
  retention: { daily: 7, weekly: 4, monthly: 6 },
};

/** How the last backup of a Space went. */
export const backupRunSchema = z.object({
  startedAt: z.number().int(),
  finishedAt: z.number().int(),
  ok: z.boolean(),
  /** What restic called the backup. `null` when it did not get to make one. */
  snapshotId: z.string().nullable(),
  filesNew: z.number().int().nullable(),
  bytesAdded: z.number().nullable(),
  /** Why it failed, in restic's own words. */
  message: z.string().nullable(),
});

export type BackupRun = z.infer<typeof backupRunSchema>;

/** One folder name, not a path: the copy goes inside it and nowhere else. */
const remoteFolder = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^/\\]+$/);

/**
 * What the dashboard sends to connect a provider. `credentials` holds what
 * that provider asks for, by key. A secret left out keeps the one already
 * saved, because a saved secret is never sent back to be typed again.
 */
export const cloudConnectionSchema = z.object({
  provider: z.enum(CLOUD_PROVIDERS),
  credentials: z.record(z.string().max(40), z.string().trim().max(400)),
  remoteFolder,
});

export type CloudConnectionInput = z.infer<typeof cloudConnectionSchema>;

/** What is kept on disk. The only place where the secrets are. */
export const storedCloudSchema = z.object({
  version: z.literal(1),
  sync: cloudSyncSchema,
  /**
   * The key the backups are encrypted with. Without it nobody can open them,
   * the provider included, so the person is shown it to keep a copy.
   */
  repository: z.object({ password: z.string().min(16) }).optional(),
  /** The last backup of each Space, by its id. */
  runs: z.record(spaceIdSchema, backupRunSchema).default({}),
  connection: z
    .object({
      provider: z.literal('google-drive'),
      clientId: z.string().min(1),
      clientSecret: z.string().min(1),
      remoteFolder,
      /** Absent until the person authorizes the Root at Google. */
      refreshToken: z.string().min(1).optional(),
      /** The account that authorized it, to show which one it is. */
      account: z.string().min(1).optional(),
    })
    .optional(),
});

export type StoredCloud = z.infer<typeof storedCloudSchema>;

/** What the dashboard gets to see: the configuration without its secrets. */
export interface CloudView {
  sync: CloudSync;
  /** `true` once the key of the backups exists. */
  hasRecoveryKey: boolean;
  runs: Record<string, BackupRun>;
  connection: {
    provider: 'google-drive';
    remoteFolder: string;
    /** What was typed that is not a secret. */
    credentials: { clientId: string };
    state: 'needs_authorization' | 'connected';
    account: string | null;
  } | null;
}

/** What the person does at Google to let the Root in. */
export interface CloudAuthorization {
  userCode: string;
  verificationUrl: string;
  expiresAt: number;
  intervalSeconds: number;
}

export type CloudAuthorizationState =
  'none' | 'pending' | 'connected' | 'denied' | 'expired';

export interface CloudUsage {
  account: string;
  usedBytes: number;
  /** `null` when the account has no limit. */
  totalBytes: number | null;
}

export type CloudProblem =
  | 'local_only'
  | 'machine_not_configured'
  | 'recovery_key_missing'
  | 'backup_running'
  | 'provider_not_supported'
  | 'credentials_incomplete'
  | 'not_configured'
  | 'not_authorized'
  | 'authorization_revoked'
  | 'provider_refused'
  | 'provider_unreachable';
