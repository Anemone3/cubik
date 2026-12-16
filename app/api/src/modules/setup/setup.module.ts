import { Module } from '@nestjs/common';

import { DatabaseModule } from '../../db/database.module';
import { IdentityModule } from '../identity/identity.module';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';

@Module({
  imports: [DatabaseModule, IdentityModule],
  controllers: [SetupController],
  providers: [SetupService],
  exports: [SetupService],
})
export class SetupModule {}
