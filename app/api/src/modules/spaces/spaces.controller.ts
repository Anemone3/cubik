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
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import {
  createSpaceSchema,
  spaceIdSchema,
  updateSpaceSchema,
  type CreateSpace,
  type UpdateSpace,
} from './spaces.schema';
import { RootSpacesService } from './root-spaces.service';
import { SpacesService } from './spaces.service';

@Controller('spaces')
@UsePipes(new StandardSchemaValidationPipe())
export class SpacesController {
  constructor(
    private readonly spacesService: SpacesService,
    private readonly rootSpacesService: RootSpacesService,
  ) {}

  @Get('options')
  @Header('Cache-Control', 'no-store')
  getOptions() {
    return this.spacesService.getOptions();
  }

  /** On a member only: the Spaces of its Root, read from the Root right now. */
  @Get('root')
  @Header('Cache-Control', 'no-store')
  listRoot() {
    return this.rootSpacesService.list();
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

  /** Replaces the name, the kinds of file and the limits. The folder stays. */
  @Put(':id')
  @Header('Cache-Control', 'no-store')
  update(
    @Param('id', { schema: spaceIdSchema }) id: string,
    @Body({ schema: updateSpaceSchema }) input: UpdateSpace,
  ) {
    return this.spacesService.update(id, input);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: spaceIdSchema }) id: string) {
    return this.spacesService.remove(id);
  }
}
