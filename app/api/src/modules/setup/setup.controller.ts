import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import { configureCubicleSchema, type ConfigureCubicle } from './setup.schema';
import { SetupService } from './setup.service';

@Controller('setup')
export class SetupController {
  constructor(private readonly setupService: SetupService) {}

  @Get('state')
  @Header('Cache-Control', 'no-store')
  getState() {
    return this.setupService.getState();
  }

  @Post('cubicle')
  @Header('Cache-Control', 'no-store')
  @UsePipes(new StandardSchemaValidationPipe())
  configure(@Body({ schema: configureCubicleSchema }) input: ConfigureCubicle) {
    return this.setupService.configure(input);
  }
}
