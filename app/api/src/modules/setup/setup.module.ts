import { Module } from '@nestjs/common';

import { join } from 'node:path';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import { DatabaseModule } from '../../db/database.module';
import { IdentityModule } from '../identity/identity.module';
import { NetworkModule } from '../network/network.module';
import { JoinService } from './join.service';
import { RootLinkStore } from './root-link.store';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';

const rootLinkProvider = {
  provide: RootLinkStore,
  inject: [RUNTIME_PATHS],
  // Next to the identity, in the same volume: the two are one machine's role.
  useFactory: (paths: RuntimePaths) =>
    RootLinkStore.initialize(join(paths.dataDir, 'root-link.json')),
};

@Module({
  imports: [DatabaseModule, IdentityModule, NetworkModule],
  controllers: [SetupController],
  providers: [rootLinkProvider, SetupService, JoinService],
  // The link itself too: the control channel opens to the Root it names.
  exports: [SetupService, JoinService, RootLinkStore],
})
export class SetupModule {}
