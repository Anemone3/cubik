import { Module } from '@nestjs/common';

import { CallerService } from './caller.service';
import { TailscaleService } from './tailscale/tailscale.service';

@Module({
  providers: [TailscaleService, CallerService],
  exports: [TailscaleService, CallerService],
})
export class NetworkModule {}
