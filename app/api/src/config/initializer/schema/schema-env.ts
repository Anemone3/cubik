import { z } from 'zod';
import { join } from 'node:path';

const SYSTEM_ENVS = {
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),

  DATA_DIR: z.string().min(1).default(join(process.cwd(), 'data')),

  STORAGE_ROOT: z.string().min(1).default(join(process.cwd(), 'storage')),
};

const GATEWAY_ENVS = {
  HOST: z.string().min(1).default('0.0.0.0'),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
};

const TAILSCALE_ENVS = {
  TAILSCALE_SOCKET: z
    .string()
    .min(1)
    .default('/var/run/tailscale/tailscaled.sock'),

  TAILNET_PROXY_URL: z.url().default('http://127.0.0.1:1055'),

  TAILSCALE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
};

export const envSchema = z.object({
  ...SYSTEM_ENVS,
  ...GATEWAY_ENVS,
  ...TAILSCALE_ENVS,
});

export type EnvSchema = z.infer<typeof envSchema>;
