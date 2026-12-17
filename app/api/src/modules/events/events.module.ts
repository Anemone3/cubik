import { Module } from '@nestjs/common';

import { DevicesModule } from '../devices/devices.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { SystemModule } from '../system/system.module.js';
import { EventsGateway } from './events.gateway';
import { EventsService } from './events.service';
import { EventsWatcher } from './events.watcher';

@Module({
  imports: [SystemModule, SetupModule, SpacesModule, DevicesModule],
  providers: [EventsService, EventsGateway, EventsWatcher],
  exports: [EventsService],
})
export class EventsModule {}
