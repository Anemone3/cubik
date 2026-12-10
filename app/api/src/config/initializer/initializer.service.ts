import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';
import { InitializerConfigService } from './initializer.config';

@Injectable()
export class InitializerService implements OnModuleInit {
  private readonly logger = new Logger(InitializerService.name);

  constructor(private readonly config: InitializerConfigService) {}

  async onModuleInit(): Promise<void> {
    const dataDir = this.config.get('DATA_DIR', { infer: true });
    await this.initializeDirectories(dataDir);
    this.migrateDatabase(dataDir);

    this.logger.log('System initialized');
  }

  private async initializeDirectories(dataDir: string): Promise<void> {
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

  private migrateDatabase(dataDir: string): void {
    const client = new DatabaseSync(join(dataDir, 'database', 'root.sqlite'));
    try {
      client.exec(
        'PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;',
      );
      migrate(drizzle({ client }), {
        migrationsFolder: join(__dirname, '../../../drizzle'),
      });
    } finally {
      client.close();
    }
  }
}
