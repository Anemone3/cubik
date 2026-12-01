import { Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PairingModule } from './pairing/pairing.module.js';

@Module({
  imports: [PairingModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
