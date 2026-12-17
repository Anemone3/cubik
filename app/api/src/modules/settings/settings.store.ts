import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

import { z } from 'zod';

export const LOG_LEVELS = [
  'error',
  'warn',
  'info',
  'debug',
  'verbose',
] as const;
export type LogLevelSetting = (typeof LOG_LEVELS)[number];

const storedSettingsSchema = z.object({
  version: z.literal(1),
  /** Absent until someone picks one: the environment decides until then. */
  logLevel: z.enum(LOG_LEVELS).optional(),
});

export type StoredSettings = z.infer<typeof storedSettingsSchema>;

/**
 * What was chosen in the dashboard instead of in the environment. One small
 * file next to the identity. Only what someone actually chose is in it, so a
 * default that changes later still reaches the installs that never touched it.
 */
export class SettingsStore {
  private constructor(
    private settings: StoredSettings,
    private readonly path: string,
  ) {}

  static async initialize(path: string): Promise<SettingsStore> {
    let content: string;

    try {
      content = await readFile(path, 'utf8');
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return new SettingsStore({ version: 1 }, path);
      }

      throw new Error(`Unable to read settings file: ${path}`, {
        cause: error,
      });
    }

    try {
      return new SettingsStore(
        storedSettingsSchema.parse(JSON.parse(content)),
        path,
      );
    } catch (error) {
      throw new Error(`Invalid settings file: ${path}`, { cause: error });
    }
  }

  get(): Readonly<StoredSettings> {
    return { ...this.settings };
  }

  /** Replaces the file in a single rename: a crash never leaves half of it. */
  async save(changes: Partial<Omit<StoredSettings, 'version'>>): Promise<void> {
    const next = storedSettingsSchema.parse({ ...this.settings, ...changes });
    const temporaryPath = `${this.path}.${randomUUID()}.tmp`;

    try {
      await writeFile(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
        flush: true,
        mode: 0o600,
      });
      await rename(temporaryPath, this.path);
    } catch (error) {
      await rm(temporaryPath, { force: true });

      throw new Error(`Unable to write settings file: ${this.path}`, {
        cause: error,
      });
    }

    this.settings = next;
  }
}
