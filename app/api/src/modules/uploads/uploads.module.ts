import { Module, type OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';

import { DatabaseModule } from '../../db/database.module';
import { DeliveriesModule } from '../deliveries/deliveries.module';
import { EventsModule } from '../events/events.module';
import { FilesModule } from '../files/files.module';
import { NetworkModule } from '../network/network.module';
import { SetupModule } from '../setup/setup.module';
import { SpacesModule } from '../spaces/spaces.module';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

/** What this needs from the Fastify instance behind Nest. */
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

/** The type tus sends each piece of a file with. */
const PIECE_CONTENT_TYPE = 'application/offset+octet-stream';

@Module({
  imports: [
    DatabaseModule,
    NetworkModule,
    SetupModule,
    SpacesModule,
    DeliveriesModule,
    EventsModule,
    FilesModule,
  ],
  controllers: [UploadsController],
  providers: [UploadsService],
})
export class UploadsModule implements OnModuleInit {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  /**
   * Fastify refuses a body whose type it does not know, and reads the ones it
   * does into memory. A piece of a file is neither to be refused nor to be
   * read here: it is left on the wire for tus, which writes it to disk as it
   * arrives.
   */
  onModuleInit(): void {
    this.adapterHost.httpAdapter
      .getInstance<ContentTypeParsers>()
      .addContentTypeParser(PIECE_CONTENT_TYPE, (_request, _payload, done) =>
        done(null),
      );
  }
}
