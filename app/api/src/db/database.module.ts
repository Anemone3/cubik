import { Module } from '@nestjs/common';
import { DrizzleModule } from '@nestjs/drizzle';

import { join } from 'node:path';
import { InitializerModule } from '../config/initializer/initializer.module';
import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../config/initializer/initializer.paths';
import { createDatabase } from './database';

@Module({
  imports: [
    DrizzleModule.forRootAsync({
      imports: [InitializerModule],
      inject: [RUNTIME_PATHS],
      useFactory: (paths: RuntimePaths) => ({
        db: createDatabase({
          databasePath: paths.databasePath,
          migrationsFolder: join(__dirname, '../../drizzle'),
        }),
      }),
    }),
  ],
  exports: [DrizzleModule],
})
export class DatabaseModule {}
