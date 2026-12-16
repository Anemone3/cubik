import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

import { get, request, type IncomingMessage } from 'node:http';

import {
  tailscaleStatusSchema,
  type TailscaleStatus,
} from './tailscale.schema';
import { InitializerConfigService } from '../../../config/initializer/initializer.config';
import { readTailnet, tailnetStatusSchema, type Tailnet } from './tailnet';

const MAX_RESPONSE_LENGTH = 1_048_576;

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
   * itself: tailscaled is, and it lends an HTTP proxy to reach it. Plain HTTP
   * only, which Tailscale already encrypts between the two machines.
   *
   * Rejects when nothing answers. Any answer resolves, whatever its status.
   */
  requestJson(
    url: URL,
    init: { method?: 'GET' | 'POST'; body?: unknown } = {},
  ): Promise<TailnetResponse> {
    const proxy = new URL(
      this.config.get('TAILNET_PROXY_URL', { infer: true }),
    );
    const timeout = this.config.get('TAILSCALE_TIMEOUT_MS', { infer: true });
    const payload =
      init.body === undefined ? undefined : JSON.stringify(init.body);

    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          host: proxy.hostname,
          port: proxy.port || 80,
          method: init.method ?? 'GET',
          // The whole URL as the path is how a proxy is told where to go.
          path: url.href,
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
          signal: AbortSignal.timeout(timeout),
        },
        (response) => {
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
        },
      );

      outgoing.once('error', reject);
      outgoing.end(payload);
    });
  }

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
