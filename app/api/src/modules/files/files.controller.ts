import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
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
import {
  FilePreviewService,
  PreviewBusyException,
} from './file-preview.service';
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

const moveSchema = z
  .object({
    name: z.string().optional(),
    folder: z.string().optional(),
  })
  .refine(
    (value) => (value.name === undefined) !== (value.folder === undefined),
  );

@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly callers: CallerService,
    private readonly setup: SetupService,
    private readonly join: JoinService,
    private readonly content: FileContentService,
    private readonly previews: FilePreviewService,
  ) {}

  @Get('trash')
  @Header('Cache-Control', 'no-store')
  async trash(@Req() request: CallerSource) {
    const caller = await this.callers.resolve(request);
    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot('/files/trash');
    }
    return this.files.listTrash(caller);
  }

  @Post('trash/:id/restore')
  async restore(@Req() request: CallerSource, @Param('id') id: string) {
    const caller = await this.callers.resolve(request);
    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot(
        `/files/trash/${encodeURIComponent(id)}/restore`,
        'POST',
      );
    }
    return this.files.restoreFile(id, caller);
  }

  @Patch(':id')
  async move(
    @Req() request: CallerSource,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    const input = moveSchema.safeParse(body);
    if (!input.success) throw new FilesException('operation_invalid');
    const caller = await this.callers.resolve(request);
    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot(
        `/files/${encodeURIComponent(id)}`,
        'PATCH',
        input.data,
      );
    }
    return this.files.moveFile(id, input.data, caller);
  }

  @Delete(':id')
  async remove(@Req() request: CallerSource, @Param('id') id: string) {
    const caller = await this.callers.resolve(request);
    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      return this.fromRoot(`/files/${encodeURIComponent(id)}`, 'DELETE');
    }
    await this.files.trashFile(id, caller);
    return { trashed: true };
  }

  @Get(':id/preview')
  async filePreview(
    @Req() request: StreamRequest,
    @Res() reply: Reply,
    @Param('id') id: string,
    @Query('variant') variant: string | undefined,
    @Query('v') version: string | undefined,
  ) {
    if (variant !== 'thumb' && variant !== 'medium') {
      throw new FilesException('variant_invalid');
    }
    const caller = await this.callers.resolve(request);
    const ifNoneMatch = Array.isArray(request.headers['if-none-match'])
      ? request.headers['if-none-match'][0]
      : request.headers['if-none-match'];
    if (this.setup.getState().role === 'member') {
      this.requireLocal(caller);
      const suffix = new URLSearchParams({
        variant,
        ...(version ? { v: version } : {}),
      });
      const response = await this.join.openRootContent(
        `/files/${encodeURIComponent(id)}/preview?${suffix}`,
        undefined,
        ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {},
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
        .send(response.statusCode === 304 ? null : response);
    }

    const abort = new AbortController();
    request.raw?.once('aborted', () => abort.abort());
    try {
      const preview = await this.previews.open(
        id,
        variant,
        caller,
        version,
        ifNoneMatch,
        abort.signal,
      );
      return reply
        .code(preview.status)
        .headers(preview.headers)
        .send(preview.stream ?? null);
    } catch (error) {
      if (error instanceof PreviewBusyException) {
        return reply
          .code(HttpStatus.SERVICE_UNAVAILABLE)
          .headers({ 'retry-after': '1' })
          .send({ code: error.code, message: error.code });
      }
      throw error;
    }
  }

  @Put('previews/:requestId')
  async receivePreview(
    @Req() request: StreamRequest,
    @Res() reply: Reply,
    @Param('requestId') requestId: string,
  ) {
    if (this.setup.getState().role !== 'root') {
      throw new FilesException('not_a_root', HttpStatus.CONFLICT);
    }
    const header = (name: string): string | undefined => {
      const value = request.headers[name];
      return Array.isArray(value) ? value[0] : value;
    };
    try {
      await this.previews.accept(
        requestId,
        await this.callers.resolve(request),
        header('x-cubik-sha256'),
        header('x-cubik-error'),
        header('x-cubik-width'),
        header('x-cubik-height'),
        header('content-length'),
        request.raw ?? (request as unknown as Readable),
      );
    } catch (error) {
      // A refusal can come before the body is read. Cutting the socket then
      // would take the answer with it, so the answer goes out first and the
      // connection closes after it: what is left of the body is never read.
      reply.headers({ connection: 'close' });

      throw error;
    }

    return reply.code(HttpStatus.NO_CONTENT).send(null);
  }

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

  private async fromRoot(
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<unknown> {
    const response = await this.join.requestRoot(path, { method, body });

    if (response.status >= 200 && response.status < 300) return response.body;
    const code =
      typeof response.body === 'object' &&
      response.body !== null &&
      'code' in response.body &&
      typeof response.body.code === 'string'
        ? response.body.code
        : 'root_answer_invalid';
    throw new HttpException(
      response.body ?? { code, message: code },
      response.status || HttpStatus.BAD_GATEWAY,
    );
  }
}
