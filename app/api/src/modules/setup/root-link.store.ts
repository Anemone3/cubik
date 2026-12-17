import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

import { z } from 'zod';

export const rootLinkSchema = z.object({
  version: z.literal(1),
  /** Where the Root's API answers inside the tailnet. */
  apiUrl: z.url(),
  cubicleId: z.uuid(),
  cubicleName: z.string().min(1),
  /** The Root's own id, to notice if another machine takes its address. */
  rootId: z.uuid(),
  /** What the Root calls this machine in its list of devices. */
  deviceId: z.uuid(),
  deviceName: z.string().min(1),
  joinedAt: z.number().int(),
});

export type RootLink = z.infer<typeof rootLinkSchema>;

/**
 * The Root this machine joined, when it is not a Root itself. One small file
 * next to the identity: it is read on every setup check, and it has to survive
 * without the database knowing anything about a role.
 */
export class RootLinkStore {
  private constructor(
    private link: RootLink | null,
    private readonly path: string,
  ) {}

  static async initialize(path: string): Promise<RootLinkStore> {
    let content: string;

    try {
      content = await readFile(path, 'utf8');
    } catch (error) {
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ) {
        return new RootLinkStore(null, path);
      }

      throw new Error(`Unable to read root link file: ${path}`, {
        cause: error,
      });
    }

    try {
      return new RootLinkStore(rootLinkSchema.parse(JSON.parse(content)), path);
    } catch (error) {
      throw new Error(`Invalid root link file: ${path}`, { cause: error });
    }
  }

  /** `null` while this machine has not joined a Root. */
  get(): Readonly<RootLink> | null {
    return this.link ? { ...this.link } : null;
  }

  /** Replaces the file in a single rename: a crash never leaves half a link. */
  async save(link: RootLink): Promise<void> {
    const next = rootLinkSchema.parse(link);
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

      throw new Error(`Unable to write root link file: ${this.path}`, {
        cause: error,
      });
    }

    this.link = next;
  }

  /** Forgets the Root. Removing a file that is already gone is not an error. */
  async clear(): Promise<void> {
    try {
      await rm(this.path, { force: true });
    } catch (error) {
      throw new Error(`Unable to remove root link file: ${this.path}`, {
        cause: error,
      });
    }

    this.link = null;
  }
}
