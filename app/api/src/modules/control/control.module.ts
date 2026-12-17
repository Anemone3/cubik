import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../db/database.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { DevicesModule } from '../devices/devices.module';
import { FilesModule } from '../files/files.module';
import { NetworkModule } from '../network/network.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { ControlClient } from './control.client';
import { ControlGateway } from './control.gateway';
import { ControlHub } from './control.hub';

/**
 * The control channel between a computer and its Root, both ends: the Root
 * listens (`ControlGateway`, `ControlHub`), a member connects
 * (`ControlClient`). Each machine runs both and the role decides which one
 * has anything to do.
 */
@Module({
  imports: [
    DatabaseModule,
    NetworkModule,
    SetupModule,
    SpacesModule,
    DeliveriesModule,
    DevicesModule,
    FilesModule,
  ],
  providers: [ControlHub, ControlGateway, ControlClient],
})
export class ControlModule {}
