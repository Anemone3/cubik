import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

import { get } from 'node:http';

import {
  tailscaleStatusSchema,
  type TailscaleStatus,
} from './tailscale.schema';
import { InitializerConfigService } from '../../../config/initializer/initializer.config';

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
      const request = get(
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

            response.setEncoding('utf8');

            let body = '';

            for await (const chunk of response) {
              body += String(chunk);

              if (body.length > 1_048_576) {
                response.destroy();

                throw new Error('Response too large');
              }
            }

            return JSON.parse(body) as unknown;
          };

          void readResponse().then(resolve, reject);
        },
      );

      request.once('error', reject);
    });
  }
}
