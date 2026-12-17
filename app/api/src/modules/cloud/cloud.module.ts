import { Module } from '@nestjs/common';

import { join } from 'node:path';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import { NetworkModule } from '../network/network.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { CloudBackupService } from './cloud-backup.service';
import { CloudController } from './cloud.controller';
import { CloudService } from './cloud.service';
import { CloudStore } from './cloud.store';
import { GoogleDriveClient } from './google-drive.client';

const cloudStoreProvider = {
  provide: CloudStore,
  inject: [RUNTIME_PATHS],
  // Next to the identity, in the same volume, readable only by the Root.
  useFactory: (paths: RuntimePaths) =>
    CloudStore.initialize(join(paths.dataDir, 'cloud.json')),
};

@Module({
  imports: [NetworkModule, SetupModule, SpacesModule],
  controllers: [CloudController],
  providers: [
    cloudStoreProvider,
    GoogleDriveClient,
    CloudService,
    CloudBackupService,
  ],
})
export class CloudModule {}
