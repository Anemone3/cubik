import { Injectable } from '@nestjs/common';

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { InitializerConfigService } from '../../config/initializer/initializer.config';

/** Who is making a request, as far as the Root can actually know. */
export type Caller =
  /** From this same machine: the local dashboard, or a call straight to the Root. */
  | { via: 'local' }
  /** Through Tailscale Serve, which is what says who it is. */
  | {
      via: 'tailnet';
      /** The caller's address inside the tailnet. `null` when Serve gave none. */
      address: string | null;
      /** The Tailscale account. `null` for a machine that belongs to no person. */
      login: string | null;
    };

/** What a request has to offer to be told apart. Fastify's request fits. */
export interface CallerSource {
  socket: { remoteAddress?: string };
  headers: Record<string, string | string[] | undefined>;
}

const GATEWAY_CACHE_MS = 30_000;

/**
 * Tells a call that came through Tailscale from one made at the machine.
 *
 * Tailscale Serve writes who the caller is in headers, and replaces any the
 * caller sent itself. That only holds for what went through Serve, so the
 * headers count on one condition: the request reached the Root from the
 * gateway (the dashboard's nginx), on the door that only Serve can reach, which
 * nginx marks. A request that gets to the Root any other way is local, whatever
 * its headers claim.
 */
@Injectable()
export class CallerService {
  private readonly gatewayHost: string;
  private gateway: {
    addresses: ReadonlySet<string>;
    expiresAt: number;
  } | null = null;

  constructor(config: InitializerConfigService) {
    this.gatewayHost = config.get('TRUSTED_GATEWAY_HOST', { infer: true });
  }

  async resolve(source: CallerSource): Promise<Caller> {
    const remote = normalize(source.socket.remoteAddress ?? '');

    if (
      header(source, 'x-cubik-entry') !== 'tailnet' ||
      !(await this.gatewayAddresses()).has(remote)
    ) {
      return { via: 'local' };
    }

    // Serve puts the caller first. Anything after it was added on the way.
    const address = normalize(
      (header(source, 'x-forwarded-for') ?? '').split(',')[0],
    );

    return {
      via: 'tailnet',
      address: isIP(address) ? address : null,
      login: header(source, 'tailscale-user-login') || null,
    };
  }

  /**
   * The gateway's addresses right now. Asked again every so often: a container
   * that is created again comes back with another address.
   */
  private async gatewayAddresses(): Promise<ReadonlySet<string>> {
    if (!this.gatewayHost) return new Set();
    if (this.gateway && this.gateway.expiresAt > Date.now()) {
      return this.gateway.addresses;
    }

    let addresses: ReadonlySet<string>;

    try {
      const found = await lookup(this.gatewayHost, { all: true });

      addresses = new Set(found.map((entry) => normalize(entry.address)));
    } catch {
      // No gateway to be found means nothing is trusted.
      addresses = new Set();
    }

    this.gateway = { addresses, expiresAt: Date.now() + GATEWAY_CACHE_MS };

    return addresses;
  }
}

function header(source: CallerSource, name: string): string | undefined {
  const value = source.headers[name];

  return (Array.isArray(value) ? value[0] : value)?.trim();
}

/** `::ffff:172.18.0.4` and `172.18.0.4` are the same machine. */
function normalize(address: string): string {
  return address.trim().replace(/^::ffff:/i, '');
}
