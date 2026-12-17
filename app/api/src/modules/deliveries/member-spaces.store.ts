import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

import { z } from 'zod';

import { announcedSpaceSchema, type AnnouncedSpace } from './deliveries.schema';

const MAX_SPACES = 100;

const announcementSchema = z.object({
  announcedAt: z.number().int(),
  spaces: z.array(announcedSpaceSchema).max(MAX_SPACES),
});

const fileSchema = z.object({
  version: z.literal(1),
  devices: z.record(z.uuid(), announcementSchema),
});

type MemberSpacesFile = z.infer<typeof fileSchema>;

/** A Space of another computer and the computer it is on. */
export interface MemberSpace {
  deviceId: string;
  space: AnnouncedSpace;
}

/**
 * The Spaces the other computers of the cubicle said they have, the last
 * time each said hello. Kept on disk next to the identity: a file can be
 * sent to a computer that is off, and then this is all the Root knows about
 * where it is going.
 *
 * It is only a description, given again on every hello. A file that cannot
 * be read is started over rather than keeping the Root from starting.
 */
export class MemberSpacesStore {
  private constructor(
    private content: MemberSpacesFile,
    private readonly path: string,
  ) {}

  static async initialize(path: string): Promise<MemberSpacesStore> {
    const empty: MemberSpacesFile = { version: 1, devices: {} };

    try {
      const parsed = fileSchema.safeParse(
        JSON.parse(await readFile(path, 'utf8')),
      );

      return new MemberSpacesStore(parsed.success ? parsed.data : empty, path);
    } catch {
      return new MemberSpacesStore(empty, path);
    }
  }

  /** Every Space each member last announced. */
  all(): MemberSpace[] {
    return Object.entries(this.content.devices).flatMap(
      ([deviceId, announcement]) =>
        announcement.spaces.map((space) => ({ deviceId, space })),
    );
  }

  /** Every computer's Space with this id. More than one is a clash of ids. */
  find(spaceId: string): MemberSpace[] {
    return Object.entries(this.content.devices).flatMap(
      ([deviceId, announcement]) =>
        announcement.spaces
          .filter((space) => space.id === spaceId)
          .map((space) => ({ deviceId, space })),
    );
  }

  /** What a computer said it has now. Replaces what it said before. */
  async replace(
    deviceId: string,
    spaces: readonly AnnouncedSpace[],
    now: number = Date.now(),
  ): Promise<void> {
    const next = fileSchema.parse({
      ...this.content,
      devices: {
        ...this.content.devices,
        [deviceId]: { announcedAt: now, spaces },
      },
    });

    await this.write(next);
    this.content = next;
  }

  /** In a single rename: a crash never leaves half a file. */
  private async write(content: MemberSpacesFile): Promise<void> {
    const temporaryPath = `${this.path}.${randomUUID()}.tmp`;

    try {
      await writeFile(temporaryPath, `${JSON.stringify(content)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
        flush: true,
        mode: 0o600,
      });
      await rename(temporaryPath, this.path);
    } catch (error) {
      await rm(temporaryPath, { force: true });

      throw new Error(`Unable to write member Spaces file: ${this.path}`, {
        cause: error,
      });
    }
  }
}
