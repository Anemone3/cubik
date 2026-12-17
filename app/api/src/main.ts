import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { AppModule } from './app.module';
import {
  InitializerConfigService,
  resolveNestLogLevels,
} from './config/initializer/initializer.config';

async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter(),
  );

  const config = app.get(InitializerConfigService);

  const host = config.get('HOST', { infer: true });
  const port = config.get('PORT', { infer: true });
  const logLevel = config.get('LOG_LEVEL', { infer: true });

  app.useLogger(resolveNestLogLevels(logLevel));
  app.enableShutdownHooks();

  await app.listen(port, host);
}

void bootstrap();
