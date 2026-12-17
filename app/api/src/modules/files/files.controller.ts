import {
  Controller,
  Get,
  Header,
  HttpStatus,
  Param,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Readable } from 'node:stream';

import { z } from 'zod';

import { CallerService, type CallerSource } from '../network/caller.service';
import { JoinService } from '../setup/join.service';
import { SetupService } from '../setup/setup.service';
import { FileContentService } from './file-content.service';
import { FilesException, FilesService } from './files.service';

interface StreamRequest extends CallerSource {
  raw?: Readable;
}

interface Reply {
  code(status: number): Reply;
  headers(values: Record<string, string | string[]>): Reply;
  send(payload: unknown): Reply;
}

const listSchema = z.object({
  spaceId: z
    .string()
    .regex(/^[a-f0-9]{12}$/)
    .optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
});

@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly callers: CallerService,
    private readonly setup: SetupService,
    private readonly join: JoinService,
    private readonly content: FileContentService,
  ) {}

  @Get(':id/content')
  async fileContent(
    @Req() request: StreamRequest,
    @Res() reply: Reply,
    @Param('id') id: string,
  ) {
    const caller = await this.callers.resolve(request);
    const range = Array.isArray(request.headers.range)
      ? request.headers.range[0]
      : request.headers.range;

    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      const response = await this.join.openRootContent(
        `/files/${encodeURIComponent(id)}/content`,
        range,
      );
      const headers = Object.fromEntries(
        Object.entries(response.headers).filter(
          ([name, value]) =>
            value !== undefined &&
            !['connection', 'transfer-encoding'].includes(name),
        ),
      ) as Record<string, string | string[]>;
      return reply
        .code(response.statusCode ?? 502)
        .headers(headers)
        .send(response);
    }

    const content = await this.content.open(id, caller, range);
    return reply
      .code(content.status)
      .headers(content.headers)
      .send(content.stream);
  }

  @Put('pulls/:pullId')
  async receivePull(
    @Req() request: StreamRequest,
    @Res() reply: Reply,
    @Param('pullId') pullId: string,
  ) {
    if (this.setup.getState().role !== 'root') {
      throw new FilesException('not_a_root', HttpStatus.CONFLICT);
    }
    await this.content.acceptPull(
      pullId,
      await this.callers.resolve(request),
      Array.isArray(request.headers['x-cubik-sha256'])
        ? request.headers['x-cubik-sha256'][0]
        : request.headers['x-cubik-sha256'],
      request.raw ?? (request as unknown as Readable),
      Array.isArray(request.headers['content-length'])
        ? request.headers['content-length'][0]
        : request.headers['content-length'],
    );
    return reply.code(HttpStatus.NO_CONTENT).send(null);
  }

  @Get('revision')
  @Header('Cache-Control', 'no-store')
  async revision(@Req() request: CallerSource) {
    const caller = await this.callers.resolve(request);

    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot('/files/revision');
    }

    return this.files.getRevision(caller);
  }
  @Get('storages')
  @Header('Cache-Control', 'no-store')
  async storages(@Req() request: CallerSource) {
    const caller = await this.callers.resolve(request);

    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot('/files/storages');
    }

    return this.files.listStorages(caller);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Req() request: CallerSource,
    @Query() query: Record<string, unknown>,
  ) {
    const input = listSchema.safeParse(query);
    if (!input.success) throw new FilesException('query_invalid');

    const caller = await this.callers.resolve(request);
    const suffix = new URLSearchParams({
      ...(input.data.spaceId ? { spaceId: input.data.spaceId } : {}),
      page: String(input.data.page),
      pageSize: String(input.data.pageSize),
    });

    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot(`/files?${suffix}`);
    }

    return this.files.list(caller, input.data);
  }

  private requireLocal(
    caller: Awaited<ReturnType<CallerService['resolve']>>,
  ): void {
    if (caller.via !== 'local') {
      throw new FilesException('local_only', HttpStatus.FORBIDDEN);
    }
  }

  private async fromRoot(path: string): Promise<unknown> {
    const response = await this.join.requestRoot(path);

    if (response.status !== HttpStatus.OK) {
      throw new FilesException(
        response.status === HttpStatus.FORBIDDEN
          ? 'device_not_registered'
          : 'root_answer_invalid',
        response.status === HttpStatus.FORBIDDEN
          ? HttpStatus.FORBIDDEN
          : HttpStatus.BAD_GATEWAY,
      );
    }

    return response.body;
  }
}
