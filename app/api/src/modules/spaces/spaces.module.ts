import { Module } from '@nestjs/common';

import { SetupModule } from '../setup/setup.module';
import { DockerService } from './docker/docker.service';
import { RootSpacesService } from './root-spaces.service';
import { SpacesController } from './spaces.controller';
import { SpacesService } from './spaces.service';

@Module({
  imports: [SetupModule],
  controllers: [SpacesController],
  providers: [DockerService, SpacesService, RootSpacesService],
  exports: [SpacesService, RootSpacesService, DockerService],
})
export class SpacesModule {}
