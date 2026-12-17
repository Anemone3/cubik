import {
  Body,
  Controller,
  Get,
  Header,
  Post,
  Put,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import { JoinService } from './join.service';
import {
  configureCubicleSchema,
  joinRootSchema,
  type ConfigureCubicle,
  type JoinRoot,
} from './setup.schema';
import { SetupService } from './setup.service';

@Controller('setup')
@UsePipes(new StandardSchemaValidationPipe())
export class SetupController {
  constructor(
    private readonly setupService: SetupService,
    private readonly joinService: JoinService,
  ) {}

  @Get('state')
  @Header('Cache-Control', 'no-store')
  getState() {
    return this.setupService.getState();
  }

  /** This machine becomes a Root: it holds the cubicle. */
  @Post('cubicle')
  @Header('Cache-Control', 'no-store')
  configure(@Body({ schema: configureCubicleSchema }) input: ConfigureCubicle) {
    return this.setupService.configure(input);
  }

  /** Changes the names of a cubicle that is already configured. */
  @Put('cubicle')
  @Header('Cache-Control', 'no-store')
  rename(@Body({ schema: configureCubicleSchema }) input: ConfigureCubicle) {
    return this.setupService.rename(input);
  }

  /** This machine becomes a member of the cubicle of a Root somewhere else. */
  @Post('join')
  @Header('Cache-Control', 'no-store')
  join(@Body({ schema: joinRootSchema }) input: JoinRoot) {
    return this.joinService.join(input);
  }

  /** On a member only: how its link with the Root is doing right now. */
  @Get('link')
  @Header('Cache-Control', 'no-store')
  getLink() {
    return this.joinService.getLink();
  }
}
