import {
  Body,
  Controller,
  Get,
  Header,
  Put,
  StandardSchemaValidationPipe,
  UsePipes,
} from '@nestjs/common';

import {
  SettingsService,
  updateSettingsSchema,
  type UpdateSettings,
} from './settings.service';

@Controller('settings')
@UsePipes(new StandardSchemaValidationPipe())
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  get() {
    return this.settingsService.get();
  }

  @Put()
  @Header('Cache-Control', 'no-store')
  update(@Body({ schema: updateSettingsSchema }) input: UpdateSettings) {
    return this.settingsService.update(input);
  }
}
