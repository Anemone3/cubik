import { Module } from '@nestjs/common';
import { TailscaleService } from './tailscale/tailscale.service';

@Module({
  providers: [TailscaleService],
  exports: [TailscaleService],
})
export class NetworkModule {}
