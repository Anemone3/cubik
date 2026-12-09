import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { InitializerConfigService } from './initializer.config';

@Injectable()
export class InitializerService implements OnModuleInit {
  private readonly logger = new Logger(InitializerService.name);

  constructor(private readonly config: InitializerConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.initializeDirectories();

    this.logger.log('System initialized');
  }

  private async initializeDirectories(): Promise<void> {
    const dataDir = this.config.get('DATA_DIR', {
      infer: true,
    });

    const storageRoot = this.config.get('STORAGE_ROOT', {
      infer: true,
    });

    const directories = [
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
    ];

    await Promise.all(
      directories.map((path) => mkdir(path, { recursive: true })),
    );

    this.logger.log('Storage directories initialized');
  }
}
