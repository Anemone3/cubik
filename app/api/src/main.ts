import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { WsAdapter } from '@nestjs/platform-ws';

import { AppModule } from './app.module';
import {
  InitializerConfigService,
  resolveNestLogLevels,
} from './config/initializer/initializer.config';
import { SettingsService } from './modules/settings/settings.service';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
  );

  const config = app.get(InitializerConfigService);

  const host = config.get('HOST', { infer: true });
  const port = config.get('PORT', { infer: true });
  // The level chosen in the dashboard, or the environment's until one is.
  const { logLevel } = app.get(SettingsService).get();

  app.useLogger(resolveNestLogLevels(logLevel));
  // The live channel of the dashboard, on the same port as the API.
  app.useWebSocketAdapter(new WsAdapter(app));
  app.enableShutdownHooks();

  await app.listen(port, host);
}

void bootstrap();
