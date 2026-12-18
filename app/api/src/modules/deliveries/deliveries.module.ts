import { Module } from '@nestjs/common';

import { join } from 'node:path';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths';
import { DatabaseModule } from '../../db/database.module';
import { EventsModule } from '../events/events.module';
import { NetworkModule } from '../network/network.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { DeliveriesController } from './deliveries.controller';
import { DeliveriesService } from './deliveries.service';
import { MemberSpacesStore } from './member-spaces.store';

const memberSpacesProvider = {
  provide: MemberSpacesStore,
  inject: [RUNTIME_PATHS],
  // Next to the identity: what the other computers of this cubicle said.
  useFactory: (paths: RuntimePaths) =>
    MemberSpacesStore.initialize(join(paths.dataDir, 'member-spaces.json')),
};

@Module({
  imports: [
    DatabaseModule,
    EventsModule,
    NetworkModule,
    SetupModule,
    SpacesModule,
  ],
  controllers: [DeliveriesController],
  providers: [memberSpacesProvider, DeliveriesService],
  exports: [DeliveriesService, MemberSpacesStore],
})
export class DeliveriesModule {}
