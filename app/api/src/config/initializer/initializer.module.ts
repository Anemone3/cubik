import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { envSchema } from './schema/schema-env';
import { InitializerService } from './initializer.service';
import { InitializerConfigService } from './initializer.config';

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: (env) => envSchema.parse(env),
    }),
  ],
  providers: [
    {
      provide: InitializerConfigService,
      useExisting: ConfigService,
    },
    InitializerService,
  ],
  exports: [InitializerConfigService],
})
export class InitializerModule {}
