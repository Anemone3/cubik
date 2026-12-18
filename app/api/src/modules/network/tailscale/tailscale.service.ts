import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

import { get, request, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { request as secureRequest } from 'node:https';
import { connect as connectTls } from 'node:tls';

import {
  tailscalePrefsSchema,
  tailscaleStatusSchema,
  type TailscaleStatus,
} from './tailscale.schema';
import { InitializerConfigService } from '../../../config/initializer/initializer.config';
import { readTailnet, tailnetStatusSchema, type Tailnet } from './tailnet';

const MAX_RESPONSE_LENGTH = 1_048_576;

/** Why a tunnel through tailscaled's proxy could not be opened. */
export class TunnelError extends Error {
  constructor(
    readonly code:
      'tunnel_timeout' | 'tunnel_failed' | 'tunnel_refused' | 'tls_failed',
    message: string,
    cause?: Error,
  ) {
    super(message, cause ? { cause } : undefined);
    this.name = 'TunnelError';
  }
}

/** What another machine of the tailnet answered. `body` is `null` when it was not JSON. */
export interface TailnetResponse {
  status: number;
  body: unknown;
}

@Injectable()
export class TailscaleService {
  private readonly logger = new Logger(TailscaleService.name);

  constructor(private readonly config: InitializerConfigService) {}

  async getStatus(): Promise<TailscaleStatus> {
    try {
      const response = await this.request('/localapi/v0/status?peers=false');

      return tailscaleStatusSchema.parse(response);
    } catch (error) {
      this.logger.warn(error instanceof Error ? error.message : String(error));

      throw new ServiceUnavailableException('Tailscale is unavailable');
    }
  }

  /**
   * The name this machine asked Tailscale for. It is a preference, so it is
   * known before signing in too. `null` when none was asked.
   */
  async getHostname(): Promise<string | null> {
    try {
      const prefs = tailscalePrefsSchema.parse(
        await this.request('/localapi/v0/prefs'),
      );

      return prefs.Hostname?.trim() || null;
    } catch (error) {
      this.logger.warn(error instanceof Error ? error.message : String(error));

      throw new ServiceUnavailableException('Tailscale is unavailable');
    }
  }

  /**
   * Every machine of the private network and whether it is connected right
   * now. Tailscale is the one that knows, so nothing here comes from a client.
   */
  async getTailnet(): Promise<Tailnet> {
    try {
      return readTailnet(
        tailnetStatusSchema.parse(await this.request('/localapi/v0/status')),
      );
    } catch (error) {
      this.logger.warn(error instanceof Error ? error.message : String(error));

      throw new ServiceUnavailableException('Tailscale is unavailable');
    }
  }

  /**
   * Calls another machine of the tailnet. This process is not on that network
   * itself: tailscaled is, and it lends an HTTP proxy to reach it.
   *
   * `https:` is how a Root publishes itself, with a certificate for its
   * Tailscale name, which is checked. `http:` is for a machine that exposes a
   * port directly; Tailscale still encrypts between the two.
   *
   * Rejects when nothing answers. Any answer resolves, whatever its status.
   */
  requestJson(
    url: URL,
    init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
  ): Promise<TailnetResponse> {
    const proxy = new URL(
      this.config.get('TAILNET_PROXY_URL', { infer: true }),
    );
    const timeout = this.config.get('TAILSCALE_TIMEOUT_MS', { infer: true });
    const signal = AbortSignal.timeout(timeout);
    const payload =
      init.body === undefined ? undefined : JSON.stringify(init.body);
    const options = {
      method: init.method ?? 'GET',
      headers: {
        host: url.host,
        accept: 'application/json',
        ...(payload === undefined
          ? {}
          : {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
            }),
      },
      signal,
    };

    return new Promise((resolve, reject) => {
      const onResponse = (response: IncomingMessage) => {
        const read = async (): Promise<TailnetResponse> => {
          const text = await readBody(response);
          let body: unknown = null;

          try {
            body = JSON.parse(text);
          } catch {
            // Not JSON: the status is all there is to say.
          }

          return { status: response.statusCode ?? 0, body };
        };

        void read().then(resolve, reject);
      };

      if (url.protocol !== 'https:') {
        const outgoing = request(
          {
            ...options,
            host: proxy.hostname,
            port: proxy.port || 80,
            // The whole URL as the path is how a proxy is told where to go.
            path: url.href,
          },
          onResponse,
        );

        outgoing.once('error', reject);
        outgoing.end(payload);
        return;
      }

      // TLS cannot be handed to the proxy: it only opens a tunnel, and the
      // conversation inside it is with the other machine.
      const port = url.port || '443';
      const tunnel = request({
        host: proxy.hostname,
        port: proxy.port || 80,
        method: 'CONNECT',
        path: `${url.hostname}:${port}`,
        signal,
      });

      tunnel.once('error', reject);
      tunnel.once('connect', (answer, socket) => {
        if (answer.statusCode !== 200) {
          socket.destroy();
          reject(new Error(`Tailnet proxy answered ${answer.statusCode}`));
          return;
        }

        const outgoing = secureRequest(
          {
            ...options,
            host: url.hostname,
            port,
            path: `${url.pathname}${url.search}`,
            // No `agent`: with one, even `false`, Node ignores
            // `createConnection` and looks the name up in DNS, where a
            // Tailscale name does not exist.
            createConnection: () =>
              connectTls({ socket, servername: url.hostname }),
          },
          onResponse,
        );

        outgoing.once('error', reject);
        outgoing.end(payload);
      });
      tunnel.end();
    });
  }

  /**
   * A connection to another machine of the tailnet, for a conversation that
   * is not one JSON request: a file that streams, or a WebSocket. It goes
   * through tailscaled's proxy as a tunnel, and for `https:` and `wss:` the
   * certificate is checked against the machine's Tailscale name before it
   * is handed over.
   *
   * Only opening it is bounded in time. Whoever uses it decides how long it
   * may stay quiet.
   */
  openTunnel(url: URL): Promise<Socket> {
    const proxy = new URL(
      this.config.get('TAILNET_PROXY_URL', { infer: true }),
    );
    const timeout = this.config.get('TAILSCALE_TIMEOUT_MS', { infer: true });
    const secure = url.protocol === 'https:' || url.protocol === 'wss:';
    const port = url.port || (secure ? '443' : '80');

    return new Promise((resolve, reject) => {
      // Once the proxy answers, the connection is no longer the request's:
      // destroying the request would leave it open. What has to go is the
      // TLS over it, when there is one, and the connection itself.
      let connection: Socket | null = null;
      let secured: Socket | null = null;
      let settled = false;
      const finish = (error: TunnelError | null, result?: Socket) => {
        if (settled) return;

        settled = true;
        clearTimeout(timer);

        if (error) {
          tunnel.destroy();
          secured?.destroy();
          connection?.destroy();
          reject(error);
        } else {
          resolve(result as Socket);
        }
      };
      const timer = setTimeout(
        () =>
          finish(
            new TunnelError(
              'tunnel_timeout',
              'The tailnet proxy did not answer in time',
            ),
          ),
        timeout,
      );
      const tunnel = request({
        host: proxy.hostname,
        port: proxy.port || 80,
        method: 'CONNECT',
        path: `${url.hostname}:${port}`,
      });

      tunnel.once('error', (error) =>
        finish(new TunnelError('tunnel_failed', error.message, error)),
      );
      tunnel.once('connect', (answer, socket) => {
        // Too late: whoever asked was already told it failed.
        if (settled) {
          socket.destroy();
          return;
        }

        connection = socket;

        if (answer.statusCode !== 200) {
          finish(
            new TunnelError(
              'tunnel_refused',
              `Tailnet proxy answered ${answer.statusCode}`,
            ),
          );
          return;
        }
        if (!secure) {
          finish(null, socket);
          return;
        }

        // Checked against the system's authorities and the machine's own
        // Tailscale name, which is what its certificate is issued for.
        const tls = connectTls({ socket, servername: url.hostname });
        const failed = (error: Error) =>
          finish(new TunnelError('tls_failed', error.message, error));

        secured = tls;
        tls.once('error', failed);
        tls.once('secureConnect', () => {
          tls.removeListener('error', failed);
          finish(null, tls);
        });
      });
      tunnel.end();
    });
  }

  /** Where this Root answers inside the tailnet: HTTPS on its Tailscale name. */
  async getBaseUrl(): Promise<string> {
    const status = await this.getStatus();

    const dnsName = status.Self?.DNSName?.trim()
      .replace(/\.+$/, '')
      .toLowerCase();

    if (status.BackendState !== 'Running' || !dnsName) {
      throw new ServiceUnavailableException('Tailscale is not connected');
    }

    const url = new URL(`https://${dnsName}/`);

    if (
      url.hostname !== dnsName ||
      url.pathname !== '/' ||
      url.search ||
      url.hash ||
      url.port ||
      url.username ||
      url.password
    ) {
      throw new ServiceUnavailableException('Invalid Tailscale DNS name');
    }

    return url.href;
  }

  /**
   * The interactive login URL tailscaled is waiting on, or null when there is
   * none. Meant for the local setup flow only: status responses never carry it.
   */
  async getLoginUrl(): Promise<string | null> {
    const status = await this.getStatus();

    if (status.BackendState === 'Running' || !status.AuthURL) {
      return null;
    }

    try {
      const url = new URL(status.AuthURL);

      return url.protocol === 'https:' ? url.href : null;
    } catch {
      return null;
    }
  }

  private request(path: string): Promise<unknown> {
    const socketPath = this.config.get('TAILSCALE_SOCKET', { infer: true });

    const timeout = this.config.get('TAILSCALE_TIMEOUT_MS', { infer: true });

    return new Promise((resolve, reject) => {
      const localApi = get(
        {
          socketPath,
          path,
          headers: {
            host: 'local-tailscaled.sock',
          },
          signal: AbortSignal.timeout(timeout),
        },
        (response) => {
          const readResponse = async (): Promise<unknown> => {
            if (response.statusCode !== 200) {
              response.destroy();

              throw new Error(`LocalAPI HTTP ${response.statusCode}`);
            }

            return JSON.parse(await readBody(response)) as unknown;
          };

          void readResponse().then(resolve, reject);
        },
      );

      localApi.once('error', reject);
    });
  }
}

async function readBody(response: IncomingMessage): Promise<string> {
  response.setEncoding('utf8');

  let body = '';

  for await (const chunk of response) {
    body += String(chunk);

    if (body.length > MAX_RESPONSE_LENGTH) {
      response.destroy();

      throw new Error('Response too large');
    }
  }

  return body;
}
