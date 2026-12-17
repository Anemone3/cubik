import { Module } from '@nestjs/common';

import { CallerService } from './caller.service';
import { MachineNameService } from './tailscale/machine-name.service';
import { TailscaleService } from './tailscale/tailscale.service';

@Module({
  providers: [TailscaleService, CallerService, MachineNameService],
  exports: [TailscaleService, CallerService, MachineNameService],
})
export class NetworkModule {}
