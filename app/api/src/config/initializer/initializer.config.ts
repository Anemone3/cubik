import type { LogLevel } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvSchema } from './schema/schema-env';

export class InitializerConfigService extends ConfigService<EnvSchema, true> {}

const NEST_LOG_LEVELS: Record<EnvSchema['LOG_LEVEL'], LogLevel[]> = {
  error: ['fatal', 'error'],
  warn: ['fatal', 'error', 'warn'],
  info: ['fatal', 'error', 'warn', 'log'],
  debug: ['fatal', 'error', 'warn', 'log', 'debug'],
  verbose: ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'],
};

export function resolveNestLogLevels(
  level: EnvSchema['LOG_LEVEL'],
): LogLevel[] {
  return [...NEST_LOG_LEVELS[level]];
}
