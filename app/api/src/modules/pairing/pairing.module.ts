import { Module } from '@nestjs/common';

import { PairingController } from './pairing.controller';
import { PairingService } from './pairing.service';

import { IdentityModule } from '../identity/identity.module';
import { NetworkModule } from '../network/network.module';

@Module({
  imports: [IdentityModule, NetworkModule],
  controllers: [PairingController],
  providers: [PairingService],
})
export class PairingModule {}
