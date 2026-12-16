import { Module } from '@nestjs/common';

import { InitializerModule } from './config/initializer/initializer.module';
import { DatabaseModule } from './db/database.module';
import { IdentityModule } from './modules/identity/identity.module';
import { PairingModule } from './modules/pairing/pairing.module';
import { SetupModule } from './modules/setup/setup.module';
import { SystemModule } from './modules/system/system.module.js';

@Module({
  imports: [
    InitializerModule,
    DatabaseModule,
    IdentityModule,
    SystemModule,
    SetupModule,
    PairingModule,
  ],
})
export class AppModule {}
