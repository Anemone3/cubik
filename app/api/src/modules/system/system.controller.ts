import {
  Controller,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Req,
} from '@nestjs/common';

import { CallerService, type CallerSource } from '../network/caller.service.js';
import { SystemService } from './system.service.js';

@Controller('system')
export class SystemController {
  constructor(
    private readonly systemService: SystemService,
    private readonly callerService: CallerService,
  ) {}

  @Get('health')
  @Header('Cache-Control', 'no-store')
  getHealth() {
    return { status: 'ok' } as const;
  }

  @Get('readiness')
  @Header('Cache-Control', 'no-store')
  async getReadiness() {
    const readiness = await this.systemService.getReadiness();

    if (readiness.status !== 'ready') {
      throw new HttpException(readiness, HttpStatus.SERVICE_UNAVAILABLE);
    }

    return readiness;
  }

  @Get('status')
  @Header('Cache-Control', 'no-store')
  getStatus() {
    return this.systemService.getStatus();
  }

  @Get('info')
  @Header('Cache-Control', 'no-store')
  getInfo() {
    return this.systemService.getInfo();
  }

  @Get('resources')
  @Header('Cache-Control', 'no-store')
  getResources() {
    return this.systemService.getResources();
  }

  /**
   * How the Root sees whoever asks: at the machine, or through Tailscale and
   * with which account. A client uses it to check it is reaching the Root the
   * way it means to.
   */
  @Get('caller')
  @Header('Cache-Control', 'no-store')
  getCaller(@Req() request: CallerSource) {
    return this.callerService.resolve(request);
  }
}
