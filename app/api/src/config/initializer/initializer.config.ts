import { ConfigService } from '@nestjs/config';
import type { EnvSchema } from './schema/schema-env';

export class InitializerConfigService extends ConfigService<EnvSchema, true> {}
