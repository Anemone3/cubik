import {
  Controller,
  Get,
  Header,
  HttpStatus,
  Query,
  Req,
} from '@nestjs/common';

import { z } from 'zod';

import { CallerService, type CallerSource } from '../network/caller.service';
import { JoinService } from '../setup/join.service';
import { SetupService } from '../setup/setup.service';
import { FilesException, FilesService } from './files.service';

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
  ) {}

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
