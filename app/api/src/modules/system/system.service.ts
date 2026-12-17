import { Inject, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import { constants } from 'node:fs';
import { access, stat, statfs } from 'node:fs/promises';
import { totalmem } from 'node:os';

import {
  RUNTIME_PATHS,
  type RuntimePaths,
} from '../../config/initializer/initializer.paths.js';
import type { Database } from '../../db/database.js';
import { IdentityService } from '../identity/identity.service.js';
import { TailscaleService } from '../network/tailscale/tailscale.service.js';
import { SetupService } from '../setup/setup.service.js';

const { version: CUBIK_VERSION } = require('../../../package.json') as {
  version: string;
};
const PROTOCOL_VERSION = 1;
const TAILSCALE_STATUS_CACHE_MS = 5_000;

type Availability = 'ready' | 'unavailable';
type TailscaleState =
  | 'connected'
  | 'needs_login'
  | 'needs_approval'
  | 'starting'
  | 'disconnected'
  | 'unavailable';

interface TailscaleSnapshot {
  readonly state: TailscaleState;
  /**
   * Whether the tailnet issues HTTPS certificates, which is what publishing
   * this Root to its devices needs. `null` while not connected.
   */
  readonly https: boolean | null;
  readonly expiresAt: number;
}

export function normalizeTailscaleBackendState(
  backendState: string,
): TailscaleState {
  switch (backendState) {
    case 'Running':
      return 'connected';
    case 'NeedsLogin':
      return 'needs_login';
    case 'NeedsMachineAuth':
      return 'needs_approval';
    case 'NoState':
    case 'Starting':
      return 'starting';
    case 'Stopped':
      return 'disconnected';
    default:
      return 'unavailable';
  }
}

@Injectable()
export class SystemService {
  private tailscaleCache: TailscaleSnapshot | undefined;

  constructor(
    @Inject(RUNTIME_PATHS) private readonly paths: RuntimePaths,
    @InjectDrizzle() private readonly database: Database,
    private readonly identityService: IdentityService,
    private readonly tailscaleService: TailscaleService,
    private readonly setupService: SetupService,
  ) {}

  async getReadiness() {
    const [directories, database, migrations] = await Promise.all([
      this.checkDirectories(),
      Promise.resolve(this.checkDatabase()),
      Promise.resolve(this.checkMigrations()),
    ]);
    const identity = this.checkIdentity();
    const checks = { directories, database, migrations, identity };

    return {
      status: Object.values(checks).every((state) => state === 'ready')
        ? ('ready' as const)
        : ('not_ready' as const),
      checks,
    };
  }

  async getStatus() {
    const [readiness, tailscale] = await Promise.all([
      this.getReadiness(),
      this.getTailscale(),
    ]);

    return {
      initialization: 'ready' as const,
      configuration: this.setupService.getState().configuration,
      database:
        readiness.checks.database === 'ready' &&
        readiness.checks.migrations === 'ready'
          ? ('ready' as const)
          : ('unavailable' as const),
      storage: readiness.checks.directories,
      identity: readiness.checks.identity,
      connectivity: 'unknown' as const,
      tailscale: tailscale.state,
      tailnetHttps: tailscale.https,
    };
  }

  getInfo() {
    const identity = this.identityService.getIdentity();

    return {
      cubicle: {
        name: identity.name,
        id: identity.cubicleId,
      },
      root: {
        id: identity.serverId,
      },
      version: CUBIK_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      runtime: {
        platform: process.platform,
        architecture: process.arch,
        uptimeSeconds: Math.floor(process.uptime()),
      },
    };
  }

  async getResources() {
    const [data, storage] = await Promise.all([
      this.getFilesystemUsage(this.paths.dataDir),
      this.getFilesystemUsage(this.paths.storageRoot),
    ]);
    const hostTotalBytes = totalmem();
    const rawConstrainedBytes = process.constrainedMemory();
    const constrainedBytes =
      rawConstrainedBytes > 0 && rawConstrainedBytes < hostTotalBytes
        ? rawConstrainedBytes
        : undefined;
    const totalBytes = constrainedBytes ?? hostTotalBytes;
    const availableBytes = Math.min(process.availableMemory(), totalBytes);
    const cpu = process.cpuUsage();

    return {
      scope: 'container-visible' as const,
      cpu: {
        scope: 'process' as const,
        userMicroseconds: cpu.user,
        systemMicroseconds: cpu.system,
      },
      memory: {
        scope: constrainedBytes
          ? ('container-limit' as const)
          : ('host-visible' as const),
        totalBytes,
        availableBytes,
        usedBytes: Math.max(0, totalBytes - availableBytes),
        processRssBytes: process.memoryUsage.rss(),
      },
      storage: {
        scope: 'mounted-filesystems' as const,
        data,
        persistent: storage,
      },
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }

  private async checkDirectories(): Promise<Availability> {
    try {
      await Promise.all(
        this.paths.requiredDirectories.map(async (path) => {
          const metadata = await stat(path);
          if (!metadata.isDirectory()) {
            throw new Error('Path is not a directory');
          }
          await access(path, constants.R_OK | constants.W_OK | constants.X_OK);
        }),
      );
      return 'ready';
    } catch {
      return 'unavailable';
    }
  }

  private checkDatabase(): Availability {
    try {
      this.database.$client.prepare('SELECT 1').get();
      return 'ready';
    } catch {
      return 'unavailable';
    }
  }

  private checkMigrations(): Availability {
    try {
      const result = this.database.$client
        .prepare('SELECT count(*) AS count FROM __drizzle_migrations')
        .get() as { count: number };
      return result.count > 0 ? 'ready' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  private checkIdentity(): Availability {
    try {
      this.identityService.getIdentity();
      return 'ready';
    } catch {
      return 'unavailable';
    }
  }

  private async getTailscale(): Promise<TailscaleSnapshot> {
    const now = Date.now();
    if (this.tailscaleCache && this.tailscaleCache.expiresAt > now) {
      return this.tailscaleCache;
    }

    let state: TailscaleState;
    let https: boolean | null = null;
    try {
      const status = await this.tailscaleService.getStatus();
      state = normalizeTailscaleBackendState(status.BackendState);
      // Only a connected machine knows whether it may have a certificate.
      if (state === 'connected') https = (status.CertDomains ?? []).length > 0;
    } catch {
      state = 'unavailable';
    }

    this.tailscaleCache = {
      state,
      https,
      expiresAt: now + TAILSCALE_STATUS_CACHE_MS,
    };
    return this.tailscaleCache;
  }

  private async getFilesystemUsage(path: string) {
    const filesystem = await statfs(path);
    const totalBytes = filesystem.blocks * filesystem.bsize;
    const freeBytes = filesystem.bfree * filesystem.bsize;

    return {
      totalBytes,
      usedBytes: Math.max(0, totalBytes - freeBytes),
      availableBytes: filesystem.bavail * filesystem.bsize,
    };
  }
}
