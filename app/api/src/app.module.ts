import { Module } from '@nestjs/common';

import { PairingModule } from './modules/pairing/pairing.module';
import { InitializerModule } from './config/initializer/initializer.module';

@Module({
  imports: [InitializerModule, PairingModule],
})
export class AppModule {}
