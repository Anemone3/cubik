import { Module } from '@nestjs/common';

import { join } from 'node:path';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';
import { SettingsStore } from './settings.store';

const settingsStoreProvider = {
  provide: SettingsStore,
  inject: [RUNTIME_PATHS],
  // Next to the identity, in the same volume.
  useFactory: (paths: RuntimePaths) =>
    SettingsStore.initialize(join(paths.dataDir, 'settings.json')),
};

@Module({
  controllers: [SettingsController],
  providers: [settingsStoreProvider, SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
