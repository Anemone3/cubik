import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Req,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import { CallerService, type CallerSource } from '../network/caller.service';
import {
  deviceIdSchema,
  registerDeviceSchema,
  type RegisterDevice,
} from './devices.schema';
import { DevicesService } from './devices.service';

@Controller('devices')
@UsePipes(new StandardSchemaValidationPipe())
export class DevicesController {
  constructor(
    private readonly devicesService: DevicesService,
    private readonly callerService: CallerService,
  ) {}

  /** Who belongs to the cubicle and who is connected right now. */
  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.devicesService.list();
  }

  /**
   * A phone or a computer adds itself to the cubicle. Calling it again from
   * the same machine updates it instead of adding a second one.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  async register(
    @Req() request: CallerSource,
    @Body({ schema: registerDeviceSchema }) input: RegisterDevice,
  ) {
    return this.devicesService.register(
      input,
      await this.callerService.resolve(request),
    );
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: deviceIdSchema }) id: string) {
    this.devicesService.remove(id);
  }
}
