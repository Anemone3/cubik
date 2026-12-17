import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../db/database.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { EventsModule } from '../events/events.module';
import { NetworkModule } from '../network/network.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Module({
  imports: [
    DatabaseModule,
    DeliveriesModule,
    EventsModule,
    NetworkModule,
    SetupModule,
    SpacesModule,
  ],
  controllers: [FilesController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
