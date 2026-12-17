import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

import {
  DEFAULT_CLOUD_SYNC,
  storedCloudSchema,
  type StoredCloud,
} from './cloud.schema';

/**
 * How the Root copies to a cloud, and what it needs to get in: the client
 * secret and the permission Google gave. One file next to the identity,
 * readable only by the Root's own user. Nothing in it ever leaves in an answer.
 */
export class CloudStore {
  private constructor(
    private stored: StoredCloud,
    private readonly path: string,
  ) {}

  static async initialize(path: string): Promise<CloudStore> {
    let content: string;

    try {
      content = await readFile(path, 'utf8');
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return new CloudStore(
          storedCloudSchema.parse({ version: 1, sync: DEFAULT_CLOUD_SYNC }),
          path,
        );
      }

      throw new Error(`Unable to read cloud file: ${path}`, { cause: error });
    }

    try {
      return new CloudStore(storedCloudSchema.parse(JSON.parse(content)), path);
    } catch (error) {
      throw new Error(`Invalid cloud file: ${path}`, { cause: error });
    }
  }

  get(): Readonly<StoredCloud> {
    return structuredClone(this.stored);
  }

  /** Replaces the file in a single rename: a crash never leaves half of it. */
  async save(next: StoredCloud): Promise<void> {
    const parsed = storedCloudSchema.parse(next);
    const temporaryPath = `${this.path}.${randomUUID()}.tmp`;

    try {
      await writeFile(temporaryPath, `${JSON.stringify(parsed, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
        flush: true,
        mode: 0o600,
      });
      await rename(temporaryPath, this.path);
    } catch (error) {
      await rm(temporaryPath, { force: true });

      throw new Error(`Unable to write cloud file: ${this.path}`, {
        cause: error,
      });
    }

    this.stored = parsed;
  }
}
