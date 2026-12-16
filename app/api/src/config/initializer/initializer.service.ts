import { Injectable, Logger } from '@nestjs/common';

import { constants } from 'node:fs';
import { access, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { InitializerConfigService } from './initializer.config';
import type { RuntimePaths } from './initializer.paths';

@Injectable()
export class InitializerService {
  private readonly logger = new Logger(InitializerService.name);

  constructor(private readonly config: InitializerConfigService) {}

  async initialize(): Promise<RuntimePaths> {
    const dataDir = this.config.get('DATA_DIR', { infer: true });
    const storageRoot = this.config.get('STORAGE_ROOT', {
      infer: true,
    });

    const requiredDirectories = Object.freeze([
      dataDir,
      storageRoot,

      join(dataDir, 'database'),
      join(dataDir, 'config'),
      join(dataDir, 'keys'),

      join(storageRoot, 'files'),
      join(storageRoot, 'cache'),
      join(storageRoot, 'uploads'),
      join(storageRoot, 'mailbox'),
      join(storageRoot, 'thumbnails'),
      join(storageRoot, 'trash'),
      join(storageRoot, 'temp'),
    ]);

    await Promise.all(
      requiredDirectories.map((path) => this.ensureDirectory(path)),
    );

    this.logger.log('Runtime directories initialized');

    return Object.freeze({
      dataDir,
      storageRoot,
      databasePath: join(dataDir, 'database', 'root.sqlite'),
      identityPath: join(dataDir, 'identity.json'),
      requiredDirectories,
    });
  }

  private async ensureDirectory(path: string): Promise<void> {
    try {
      await mkdir(path, { recursive: true, mode: 0o700 });

      const metadata = await stat(path);
      if (!metadata.isDirectory()) {
        throw new Error('Path is not a directory');
      }

      await access(path, constants.R_OK | constants.W_OK | constants.X_OK);
    } catch (error) {
      throw new Error(`Required directory is unavailable: ${path}`, {
        cause: error,
      });
    }
  }
}
