import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { z } from 'zod';

import { spaceConfigSchema } from './spaces.schema';

const pendingSchema = z.object({
  config: spaceConfigSchema,
  /** The secret the Root presents to the Space. */
  token: z.string().min(1),
  /** The folder as Docker mounts it. */
  source: z.string().min(1),
});

const fileSchema = z.object({
  version: z.literal(1),
  spaces: z.record(
    z.string().regex(/^cubik-space-[a-f0-9]{12}$/),
    pendingSchema,
  ),
});

/** What it takes to make the container of a Space again. */
export type PendingRebuild = z.infer<typeof pendingSchema>;

/**
 * The Spaces whose container is being replaced. A Space keeps what it is on
 * its container, and replacing one means removing it before the new one
 * exists. For that moment what the Space is lives here, so a rebuild that
 * fails entirely does not lose the Space: the next start makes it again.
 *
 * It holds the secrets of those Spaces, so only the Root's user may read it.
 */
export class SpaceRebuilds {
  /** One change at a time: each one rewrites the whole file. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly path: string) {}

  /** A file that is missing or cannot be read holds nothing. */
  async read(): Promise<Record<string, PendingRebuild>> {
    try {
      const parsed = fileSchema.safeParse(
        JSON.parse(await readFile(this.path, 'utf8')),
      );

      return parsed.success ? parsed.data.spaces : {};
    } catch {
      return {};
    }
  }

  /** Must be on disk before the container is removed. */
  set(name: string, pending: PendingRebuild): Promise<void> {
    return this.change((spaces) => ({ ...spaces, [name]: pending }));
  }

  clear(name: string): Promise<void> {
    return this.change((spaces) => {
      const { [name]: _, ...rest } = spaces;

      return rest;
    });
  }

  private change(
    apply: (
      spaces: Record<string, PendingRebuild>,
    ) => Record<string, PendingRebuild>,
  ): Promise<void> {
    const done = this.queue.then(async () => {
      const spaces = apply(await this.read());

      if (Object.keys(spaces).length === 0) {
        await rm(this.path, { force: true });
        return;
      }

      const temporary = `${this.path}.${randomUUID()}.tmp`;

      await mkdir(dirname(this.path), { recursive: true });

      try {
        await writeFile(
          temporary,
          JSON.stringify(fileSchema.parse({ version: 1, spaces })),
          { mode: 0o600, flush: true },
        );
        await rename(temporary, this.path);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    });

    // A change that failed must not keep the next one from being tried.
    this.queue = done.catch(() => undefined);

    return done;
  }
}
