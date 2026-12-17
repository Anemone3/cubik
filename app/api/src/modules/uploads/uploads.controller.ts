import { All, Controller, Req, Res } from '@nestjs/common';

import type { IncomingMessage, ServerResponse } from 'node:http';

import { CallerService, type CallerSource } from '../network/caller.service';
import { UploadsService } from './uploads.service';

/** What this needs from Fastify's request and reply. */
type RawRequest = CallerSource & { raw: IncomingMessage };
interface RawReply {
  raw: ServerResponse;
  hijack(): void;
}

/**
 * Resumable uploads, in the tus protocol: `POST /uploads` creates one, `PATCH`
 * sends a piece, `HEAD` asks how far it got and `DELETE` gives it up.
 *
 * tus speaks to the bare request and response, so Fastify is told to stand
 * aside and the answer is written by tus itself.
 */
@Controller('uploads')
export class UploadsController {
  constructor(
    private readonly uploadsService: UploadsService,
    private readonly callerService: CallerService,
  ) {}

  @All()
  create(@Req() request: RawRequest, @Res() reply: RawReply) {
    return this.handle(request, reply);
  }

  @All(':id')
  continue(@Req() request: RawRequest, @Res() reply: RawReply) {
    return this.handle(request, reply);
  }

  private async handle(request: RawRequest, reply: RawReply): Promise<void> {
    const caller = await this.callerService.resolve(request);

    reply.hijack();
    await this.uploadsService.handle(request.raw, reply.raw, caller);
  }
}
