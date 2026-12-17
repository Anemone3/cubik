import { Module, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

import { DatabaseModule } from '../../db/database.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { EventsModule } from '../events/events.module';
import { NetworkModule } from '../network/network.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { FileContentService } from './file-content.service';
import { FilePreviewService } from './file-preview.service';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

interface ContentTypeParsers {
  addContentTypeParser(
    contentType: string,
    parser: (
      request: unknown,
      payload: unknown,
      done: (error: null) => void,
    ) => void,
  ): void;
}

@Module({
  imports: [
    DatabaseModule,
    DeliveriesModule,
    EventsModule,
    NetworkModule,
    SetupModule,
    SpacesModule,
  ],
  controllers: [FilesController],
  providers: [FilesService, FileContentService, FilePreviewService],
  exports: [FilesService, FileContentService, FilePreviewService],
})
export class FilesModule implements OnModuleInit {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  onModuleInit(): void {
    this.adapterHost.httpAdapter
      .getInstance<ContentTypeParsers>()
      .addContentTypeParser(
        'application/octet-stream',
        (_request, _payload, done) => done(null),
      );
  }
}
