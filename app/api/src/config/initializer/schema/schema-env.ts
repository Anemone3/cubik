import { z } from 'zod';
import { isAbsolute, join } from 'node:path';

const absolutePath = (name: string) =>
  z
    .string()
    .trim()
    .min(1)
    .refine(isAbsolute, `${name} must be an absolute path`);

const httpUrl = z.url().refine((value) => {
  const protocol = new URL(value).protocol;
  return protocol === 'http:' || protocol === 'https:';
}, 'URL must use HTTP or HTTPS');

const SYSTEM_ENVS = {
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),

  DATA_DIR: absolutePath('DATA_DIR').default(join(process.cwd(), 'data')),

  STORAGE_ROOT: absolutePath('STORAGE_ROOT').default(
    join(process.cwd(), 'storage'),
  ),

  LOG_LEVEL: z
    .enum(['error', 'warn', 'info', 'debug', 'verbose'])
    .default('info'),
};

const GATEWAY_ENVS = {
  HOST: z
    .string()
    .trim()
    .min(1)
    .refine((value) => !/\s/.test(value), 'HOST must not contain whitespace')
    .default('127.0.0.1'),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
};

const TAILSCALE_ENVS = {
  TAILSCALE_SOCKET: absolutePath('TAILSCALE_SOCKET').default(
    '/var/run/tailscale/tailscaled.sock',
  ),

  TAILNET_PROXY_URL: httpUrl.default('http://127.0.0.1:1055'),

  TAILSCALE_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
};

export const envSchema = z.object({
  ...SYSTEM_ENVS,
  ...GATEWAY_ENVS,
  ...TAILSCALE_ENVS,
});

export type EnvSchema = z.infer<typeof envSchema>;
