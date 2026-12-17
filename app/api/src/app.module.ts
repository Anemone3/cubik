import { Module } from '@nestjs/common';

import { InitializerModule } from './config/initializer/initializer.module';
import { DatabaseModule } from './db/database.module';
import { CloudModule } from './modules/cloud/cloud.module';
import { ControlModule } from './modules/control/control.module';
import { DeliveriesModule } from './modules/deliveries/deliveries.module';
import { DevicesModule } from './modules/devices/devices.module';
import { EventsModule } from './modules/events/events.module';
import { FilesModule } from './modules/files/files.module';
import { IdentityModule } from './modules/identity/identity.module';
import { PairingModule } from './modules/pairing/pairing.module';
import { SettingsModule } from './modules/settings/settings.module';
import { SetupModule } from './modules/setup/setup.module';
import { SpacesModule } from './modules/spaces/spaces.module';
import { SystemModule } from './modules/system/system.module.js';
import { UploadsModule } from './modules/uploads/uploads.module';

@Module({
  imports: [
    InitializerModule,
    DatabaseModule,
    IdentityModule,
    SystemModule,
    SetupModule,
    SettingsModule,
    SpacesModule,
    DevicesModule,
    PairingModule,
    EventsModule,
    FilesModule,
    CloudModule,
    UploadsModule,
    DeliveriesModule,
    ControlModule,
  ],
})
export class AppModule {}
