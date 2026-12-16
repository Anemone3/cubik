import { Logger } from '@nestjs/common';

import {
  link,
  readFile,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

import { identitySchema, type Identity } from './identity.schema';

export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);

  private constructor(
    private identity: Identity,
    private readonly identityPath: string,
  ) {}

  static async initialize(identityPath: string): Promise<IdentityService> {
    let identity: Identity;
    try {
      identity = await this.readIdentity(identityPath);
    } catch (error) {
      if (!this.hasErrorCode(error, 'ENOENT')) {
        throw error;
      }

      identity = await this.createIdentity(identityPath);
    }

    const service = new IdentityService(identity, identityPath);
    service.logger.log('Cubicle identity initialized');

    return service;
  }

  getIdentity(): Readonly<Identity> {
    return { ...this.identity };
  }

  /**
   * Renames the cubicle. The ids never change: devices recognize the cubicle
   * by them. The new file replaces the old one in a single rename, so a crash
   * leaves either the previous identity or the new one, never a partial file.
   */
  async setName(name: string): Promise<Readonly<Identity>> {
    const next = identitySchema.parse({ ...this.identity, name });
    const temporaryPath = `${this.identityPath}.${randomUUID()}.tmp`;

    try {
      await writeFile(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
        flush: true,
        mode: 0o600,
      });
      await rename(temporaryPath, this.identityPath);
    } catch (error) {
      await rm(temporaryPath, { force: true });

      throw new Error(`Unable to update identity file: ${this.identityPath}`, {
        cause: error,
      });
    }

    this.identity = next;
    return this.getIdentity();
  }

  private static async readIdentity(filePath: string): Promise<Identity> {
    let content: string;
    try {
      content = await readFile(filePath, 'utf8');
    } catch (error) {
      if (this.hasErrorCode(error, 'ENOENT')) {
        throw error;
      }

      throw new Error(`Unable to read identity file: ${filePath}`, {
        cause: error,
      });
    }

    try {
      return identitySchema.parse(JSON.parse(content));
    } catch (error) {
      throw new Error(`Invalid identity file: ${filePath}`, { cause: error });
    }
  }

  private static async createIdentity(filePath: string): Promise<Identity> {
    const identity: Identity = {
      version: 1,
      cubicleId: randomUUID(),
      serverId: randomUUID(),
      name: 'Mi Cubículo',
    };
    const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
    let persistedIdentity = identity;

    try {
      try {
        await writeFile(
          temporaryPath,
          `${JSON.stringify(identity, null, 2)}\n`,
          {
            encoding: 'utf8',
            flag: 'wx',
            flush: true,
            mode: 0o600,
          },
        );
      } catch (error) {
        throw new Error(`Unable to write identity file: ${filePath}`, {
          cause: error,
        });
      }

      try {
        await link(temporaryPath, filePath);
      } catch (error) {
        if (!this.hasErrorCode(error, 'EEXIST')) {
          throw new Error(`Unable to publish identity file: ${filePath}`, {
            cause: error,
          });
        }

        persistedIdentity = await this.readIdentity(filePath);
      }
    } catch (error) {
      await this.removeTemporaryFile(temporaryPath, error);
      throw error;
    }

    await this.removeTemporaryFile(temporaryPath);
    return persistedIdentity;
  }

  private static async removeTemporaryFile(
    temporaryPath: string,
    primaryError?: unknown,
  ): Promise<void> {
    try {
      await unlink(temporaryPath);
    } catch (error) {
      if (this.hasErrorCode(error, 'ENOENT')) {
        return;
      }

      if (primaryError !== undefined) {
        throw new AggregateError(
          [primaryError, error],
          `Identity initialization and cleanup both failed: ${temporaryPath}`,
        );
      }

      throw new Error(`Unable to remove temporary identity: ${temporaryPath}`, {
        cause: error,
      });
    }
  }

  private static hasErrorCode(error: unknown, code: string): boolean {
    return error instanceof Error && 'code' in error && error.code === code;
  }
}
