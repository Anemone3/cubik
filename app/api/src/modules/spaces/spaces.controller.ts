import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import {
  createSpaceSchema,
  spaceIdSchema,
  type CreateSpace,
} from './spaces.schema';
import { SpacesService } from './spaces.service';

@Controller('spaces')
@UsePipes(new StandardSchemaValidationPipe())
export class SpacesController {
  constructor(private readonly spacesService: SpacesService) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  getOptions() {
    return this.spacesService.getOptions();
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.spacesService.list();
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  create(@Body({ schema: createSpaceSchema }) input: CreateSpace) {
    return this.spacesService.create(input);
  }

  /**
   * The Space's own log as plain text, live: what it printed so far and then
   * each new line as it happens, until the reader leaves or the Space stops.
   */
  @Get(':id/logs')
  async followLogs(@Param('id', { schema: spaceIdSchema }) id: string) {
    return new Response(await this.spacesService.followLogs(id), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        // Tells nginx to pass each line on as it arrives instead of batching.
        'X-Accel-Buffering': 'no',
      },
    });
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: spaceIdSchema }) id: string) {
    return this.spacesService.remove(id);
  }
}
