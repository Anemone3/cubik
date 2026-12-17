import { Injectable, Logger } from '@nestjs/common';

import { z } from 'zod';

import {
  InitializerConfigService,
  resolveNestLogLevels,
} from '../../config/initializer/initializer.config';
import {
  LOG_LEVELS,
  SettingsStore,
  type LogLevelSetting,
} from './settings.store';

export const updateSettingsSchema = z.object({
  logLevel: z.enum(LOG_LEVELS),
});

export type UpdateSettings = z.infer<typeof updateSettingsSchema>;

export interface Settings {
  /** How much the Root writes to its log. */
  logLevel: LogLevelSetting;
  logLevels: readonly LogLevelSetting[];
}

/**
 * The settings a person changes from the dashboard. What was chosen there
 * wins; until something is, the environment's value stands.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly config: InitializerConfigService,
    private readonly store: SettingsStore,
  ) {}

  get(): Settings {
    return {
      logLevel:
        this.store.get().logLevel ??
        this.config.get('LOG_LEVEL', { infer: true }),
      logLevels: LOG_LEVELS,
    };
  }

  /** Takes effect right away: nothing has to be started again. */
  async update(input: UpdateSettings): Promise<Settings> {
    await this.store.save({ logLevel: input.logLevel });
    Logger.overrideLogger(resolveNestLogLevels(input.logLevel));

    return this.get();
  }
}
