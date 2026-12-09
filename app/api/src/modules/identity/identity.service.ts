import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { identitySchema, type Identity } from './identity.schema';
import { InitializerConfigService } from '../../config/initializer/initializer.config';

@Injectable()
export class IdentityService implements OnModuleInit {
  private readonly logger = new Logger(IdentityService.name);

  private identity!: Identity;

  constructor(private readonly config: InitializerConfigService) {}

  async onModuleInit(): Promise<void> {
    this.identity = await this.loadOrCreateIdentity();

    this.logger.log('Cubicle identity initialized');
  }

  getIdentity(): Readonly<Identity> {
    return { ...this.identity };
  }

  private async loadOrCreateIdentity(): Promise<Identity> {
    const dataDir = this.config.get('DATA_DIR', {
      infer: true,
    });

    await mkdir(dataDir, { recursive: true });

    const filePath = join(dataDir, 'identity.json');

    try {
      const content = await readFile(filePath, 'utf8');

      return identitySchema.parse(JSON.parse(content));
    } catch (error) {
      if (!this.hasErrorCode(error, 'ENOENT')) {
        throw error;
      }
    }

    const identity: Identity = {
      version: 1,
      cubicleId: randomUUID(),
      serverId: randomUUID(),
      name: 'Mi Cubículo',
    };

    try {
      await writeFile(filePath, JSON.stringify(identity, null, 2), {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });

      return identity;
    } catch (error) {
      if (!this.hasErrorCode(error, 'EEXIST')) {
        throw error;
      }

      const content = await readFile(filePath, 'utf8');

      return identitySchema.parse(JSON.parse(content));
    }
  }

  private hasErrorCode(error: unknown, code: string): boolean {
    return error instanceof Error && 'code' in error && error.code === code;
  }
}
