import { Module } from '@nestjs/common';

import { InitializerModule } from '../../config/initializer/initializer.module.js';
import { DatabaseModule } from '../../db/database.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { NetworkModule } from '../network/network.module.js';
import { SetupModule } from '../setup/setup.module.js';
import { SystemController } from './system.controller.js';
import { SystemService } from './system.service.js';

@Module({
  imports: [
    InitializerModule,
    DatabaseModule,
    IdentityModule,
    NetworkModule,
    SetupModule,
  ],
  controllers: [SystemController],
  providers: [SystemService],
  exports: [SystemService],
})
export class SystemModule {}
