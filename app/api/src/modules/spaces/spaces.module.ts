import { Module } from '@nestjs/common';

import { SetupModule } from '../setup/setup.module';
import { DockerService } from './docker/docker.service';
import { SpacesController } from './spaces.controller';
import { SpacesService } from './spaces.service';

@Module({
  imports: [SetupModule],
  controllers: [SpacesController],
  providers: [DockerService, SpacesService],
})
export class SpacesModule {}
