import {
  Controller,
  Get,
  Header,
  Param,
  Req,
  Res,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import { z } from 'zod';

import { CallerService, type CallerSource } from '../network/caller.service';
import { DeliveriesService } from './deliveries.service';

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
  ) {}

  /** What went through the mailbox and how its delivery is going. At the machine only. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() request: CallerSource) {
    return this.deliveriesService.list(
      await this.callerService.resolve(request),
    );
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
}
