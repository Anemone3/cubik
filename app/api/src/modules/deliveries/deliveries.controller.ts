import {
  Controller,
  Delete,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import { z } from 'zod';

import { CallerService, type CallerSource } from '../network/caller.service';
import { JoinService } from '../setup/join.service';
import { SetupService } from '../setup/setup.service';
import { DeliveriesService } from './deliveries.service';
import { DeliveryException } from './deliveries.schema';

/** What this needs from Fastify's reply. */
interface Reply {
  code(status: number): Reply;
  headers(values: Record<string, string>): Reply;
  send(payload: unknown): Reply;
}

@Controller('deliveries')
@UsePipes(new StandardSchemaValidationPipe())
export class DeliveriesController {
  constructor(
    private readonly deliveriesService: DeliveriesService,
    private readonly callerService: CallerService,
    private readonly setupService: SetupService,
    private readonly joinService: JoinService,
  ) {}

  /** What went through the mailbox and how its delivery is going. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: CallerSource) {
    const caller = await this.callerService.resolve(request);

    if (this.setupService.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot('/deliveries');
    }

    return this.deliveriesService.list(caller);
  }

  /** A number that moves when a delivery changes. A member asks its Root. */
  @Get('revision')
  @Header('Cache-Control', 'no-store')
  async revision(@Req() request: CallerSource) {
    const caller = await this.callerService.resolve(request);

    if (this.setupService.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot('/deliveries/revision');
    }

    return this.deliveriesService.getRevision(caller);
  }

  @Post(':transferId/retry')
  async retry(
    @Req() request: CallerSource,
    @Param('transferId', { schema: z.uuid() }) transferId: string,
  ) {
    const caller = await this.callerService.resolve(request);

    if (this.setupService.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot(`/deliveries/${transferId}/retry`, 'POST');
    }

    await this.deliveriesService.retry(transferId, caller);
    return { retried: true };
  }

  @Delete(':transferId')
  async discard(
    @Req() request: CallerSource,
    @Param('transferId', { schema: z.uuid() }) transferId: string,
  ) {
    const caller = await this.callerService.resolve(request);

    if (this.setupService.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot(`/deliveries/${transferId}`, 'DELETE');
    }

    await this.deliveriesService.discard(transferId, caller);
    return { discarded: true };
  }

  /**
   * A file waiting in the mailbox, for the computer it is going to. Honours
   * `Range: bytes=<start>-`, so a delivery that was cut goes on from there.
   */
  @Get(':transferId/content')
  async content(
    @Req() request: CallerSource,
    @Res() reply: Reply,
    @Param('transferId', { schema: z.uuid() }) transferId: string,
  ) {
    const range = request.headers.range;
    const content = await this.deliveriesService.openContent(
      transferId,
      await this.callerService.resolve(request),
      Array.isArray(range) ? range[0] : range,
    );

    return reply
      .code(content.status)
      .headers(content.headers)
      .send(content.stream);
  }

  private requireLocal(caller: { via: string }): void {
    if (caller.via !== 'local') throw new DeliveryException('local_only');
  }

  private async fromRoot(
    path: string,
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
  ): Promise<unknown> {
    const response = await this.joinService.requestRoot(path, { method });

    if (response.status >= 200 && response.status < 300) return response.body;

    const code =
      typeof response.body === 'object' &&
      response.body !== null &&
      'code' in response.body &&
      typeof response.body.code === 'string'
        ? response.body.code
        : 'transfer_not_found';
    throw new HttpException(
      response.body ?? { code, message: code },
      response.status || HttpStatus.BAD_GATEWAY,
    );
  }
}
