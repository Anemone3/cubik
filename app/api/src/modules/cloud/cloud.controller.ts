import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import { CallerService, type CallerSource } from '../network/caller.service';
import { spaceIdSchema } from '../spaces/spaces.schema';
import { CloudBackupService } from './cloud-backup.service';
import {
  cloudConnectionSchema,
  cloudSyncSchema,
  type CloudConnectionInput,
  type CloudSync,
} from './cloud.schema';
import { CloudService } from './cloud.service';

/**
 * The copy of the cubicle in a cloud. On a Root only, and only from the
 * machine itself: none of this answers through the private network.
 */
@Controller('cloud')
@UsePipes(new StandardSchemaValidationPipe())
export class CloudController {
  constructor(
    private readonly cloudService: CloudService,
    private readonly backupService: CloudBackupService,
    private readonly callerService: CallerService,
  ) {}

  /** The configuration, without its secrets, and what is being backed up now. */
  @Get()
  @Header('Cache-Control', 'no-store')
  async get(@Req() request: CallerSource) {
    return {
      ...this.cloudService.get(await this.callerService.resolve(request)),
      running: this.backupService.running(),
    };
  }

  /**
   * The key the backups are encrypted with, made the first time. It is the one
   * secret that is handed back, and only at the machine: the person has to
   * keep a copy, because without it a backup cannot be opened.
   */
  @Post('recovery-key')
  @Header('Cache-Control', 'no-store')
  async getRecoveryKey(@Req() request: CallerSource) {
    this.cloudService.guard(await this.callerService.resolve(request));

    return { recoveryKey: await this.backupService.getRecoveryKey() };
  }

  /** Starts backing up one Space now. How it went shows up in `runs`. */
  @Post('backups/:spaceId')
  @HttpCode(202)
  async startBackup(
    @Req() request: CallerSource,
    @Param('spaceId', { schema: spaceIdSchema }) spaceId: string,
  ) {
    this.cloudService.guard(await this.callerService.resolve(request));
    await this.backupService.start(spaceId);

    return { started: true };
  }

  @Put('connection')
  @Header('Cache-Control', 'no-store')
  async saveConnection(
    @Req() request: CallerSource,
    @Body({ schema: cloudConnectionSchema }) input: CloudConnectionInput,
  ) {
    return this.cloudService.saveConnection(
      await this.callerService.resolve(request),
      input,
    );
  }

  /** Forgets the provider and takes back the permission it had given. */
  @Delete('connection')
  @Header('Cache-Control', 'no-store')
  async disconnect(@Req() request: CallerSource) {
    return this.cloudService.disconnect(
      await this.callerService.resolve(request),
    );
  }

  @Put('sync')
  @Header('Cache-Control', 'no-store')
  async saveSync(
    @Req() request: CallerSource,
    @Body({ schema: cloudSyncSchema }) input: CloudSync,
  ) {
    return this.cloudService.saveSync(
      await this.callerService.resolve(request),
      input,
    );
  }

  /** Starts letting the Root in: answers the code to type at Google. */
  @Post('authorization')
  @Header('Cache-Control', 'no-store')
  async startAuthorization(@Req() request: CallerSource) {
    return this.cloudService.startAuthorization(
      await this.callerService.resolve(request),
    );
  }

  /** Whether the code was already typed. */
  @Get('authorization')
  @Header('Cache-Control', 'no-store')
  async checkAuthorization(@Req() request: CallerSource) {
    return {
      state: await this.cloudService.checkAuthorization(
        await this.callerService.resolve(request),
      ),
    };
  }

  /** Whose account it is and how full, asked of the provider right now. */
  @Get('usage')
  @Header('Cache-Control', 'no-store')
  async getUsage(@Req() request: CallerSource) {
    return this.cloudService.getUsage(
      await this.callerService.resolve(request),
    );
  }
}
