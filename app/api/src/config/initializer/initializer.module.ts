import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { envSchema } from './schema/schema-env';
import { InitializerService } from './initializer.service';
import { InitializerConfigService } from './initializer.config';
import { RUNTIME_PATHS } from './initializer.paths';

const runtimePathsProvider = {
  provide: RUNTIME_PATHS,
  inject: [InitializerService],
  useFactory: (initializer: InitializerService) => initializer.initialize(),
};

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      cache: true,
      skipProcessEnv: true,
      validate: (env) => envSchema.parse(env),
    }),
  ],
  providers: [
    {
      provide: InitializerConfigService,
      useExisting: ConfigService,
    },
    InitializerService,
    runtimePathsProvider,
  ],
  exports: [InitializerConfigService, RUNTIME_PATHS],
})
export class InitializerModule {}
