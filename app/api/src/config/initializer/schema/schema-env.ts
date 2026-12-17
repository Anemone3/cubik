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

  // File where the Root writes the name it wants for this machine. The Root
  // can only read Tailscale; the Tailscale container reads this file and
  // applies it. Empty means nobody does, so the name cannot be changed from
  // the dashboard. That is the right answer outside Docker.
  TAILSCALE_NAME_FILE: z
    .string()
    .trim()
    .default('')
    .refine(
      (value) => value === '' || isAbsolute(value),
      'TAILSCALE_NAME_FILE must be an absolute path',
    ),

  // Host the Root accepts Tailscale's identity headers from: the dashboard's
  // nginx, the only thing Tailscale Serve reaches. Empty means no one, so every
  // caller counts as local. That is the right answer outside Docker.
  TRUSTED_GATEWAY_HOST: z.string().trim().default(''),
};

export const HOST_OPERATING_SYSTEMS = ['linux', 'windows', 'macos'] as const;
export type HostOs = (typeof HOST_OPERATING_SYSTEMS)[number];

const HOST_OS_BY_PLATFORM: Partial<Record<NodeJS.Platform, HostOs>> = {
  linux: 'linux',
  win32: 'windows',
  darwin: 'macos',
};

const SPACE_ENVS = {
  // Docker Engine API, reached through the restricted socket proxy.
  DOCKER_API_URL: httpUrl.default('http://127.0.0.1:2375'),

  // Image every Space container runs. It is the Root's own image, started with
  // a different command, so it always exists wherever the Root runs.
  SPACE_IMAGE: z.string().trim().min(1).default('cubik-root:local'),

  // Docker network Spaces join. It also tells this Root's Spaces apart from
  // those of another Cubik on the same machine.
  SPACE_NETWORK: z.string().trim().min(1).default('cubik-spaces'),

  // The operating system of the machine, not of the container. Inside Docker
  // the Root always sees Linux, so whoever starts Cubik says which it is.
  // Left empty, it is worked out from CUBIK_HOST_PLATFORM.
  CUBIK_HOST_OS: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.enum(HOST_OPERATING_SYSTEMS).optional(),
  ),

  // The machine's own `OS` variable. Windows sets it to `Windows_NT`; the
  // other systems leave it unset.
  CUBIK_HOST_PLATFORM: z.string().trim().default(''),

  // Home folder on the machine. Only used to suggest where a Space could go.
  CUBIK_HOST_HOME: z.string().trim().default(''),

  // Folders Docker may mount for a Space, comma separated, as Docker sees them.
  SPACE_ALLOWED_ROOTS: z
    .string()
    .trim()
    .min(1)
    .default('/home,/mnt,/media,/run/media,/run/desktop/mnt/host'),

  // Where Docker exposes the disks of a Windows machine: `C:\` is the folder
  // `c` inside it. This is the place Docker Desktop uses with WSL 2.
  SPACE_WINDOWS_DISKS_ROOT: absolutePath('SPACE_WINDOWS_DISKS_ROOT').default(
    '/run/desktop/mnt/host',
  ),
};

function inferHostOs(hostPlatform: string): HostOs {
  if (hostPlatform.toLowerCase() === 'windows_nt') return 'windows';

  // Correct when the Root runs outside Docker.
  return HOST_OS_BY_PLATFORM[process.platform] ?? 'linux';
}

export const envSchema = z
  .object({
    ...SYSTEM_ENVS,
    ...GATEWAY_ENVS,
    ...TAILSCALE_ENVS,
    ...SPACE_ENVS,
  })
  .transform((env) => ({
    ...env,
    CUBIK_HOST_OS: env.CUBIK_HOST_OS ?? inferHostOs(env.CUBIK_HOST_PLATFORM),
  }));

export type EnvSchema = z.infer<typeof envSchema>;
