import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

import type {
  CloudAuthorization,
  CloudProblem,
  CloudUsage,
} from './cloud.schema';

const STATUS_BY_PROBLEM: Partial<Record<CloudProblem, HttpStatus>> = {
  local_only: HttpStatus.FORBIDDEN,
  machine_not_configured: HttpStatus.CONFLICT,
  recovery_key_missing: HttpStatus.CONFLICT,
  backup_running: HttpStatus.CONFLICT,
  not_configured: HttpStatus.CONFLICT,
  not_authorized: HttpStatus.CONFLICT,
  authorization_revoked: HttpStatus.CONFLICT,
  provider_refused: HttpStatus.BAD_GATEWAY,
  provider_unreachable: HttpStatus.BAD_GATEWAY,
};

/** The UI words the failure from `code`; `message` is for whoever debugs it. */
export class CloudException extends HttpException {
  constructor(
    readonly code: CloudProblem,
    message: string = code,
  ) {
    super({ code, message }, STATUS_BY_PROBLEM[code] ?? HttpStatus.BAD_REQUEST);
  }
}

/** The pair that names the Root's own OAuth client at Google. */
export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export type DeviceCodeExchange =
  | { status: 'pending' | 'slow_down' | 'denied' | 'expired' }
  | { status: 'granted'; accessToken: string; refreshToken: string };

/** Only what Cubik uploads itself: it never sees the rest of the Drive. */
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const TIMEOUT_MS = 10_000;

/**
 * Talks to Google for the Root. Every call goes out from here: the person
 * authorizes on Google's own page with a code, so nothing of the Root has to
 * be reachable from outside.
 */
@Injectable()
export class GoogleDriveClient {
  /** Where Google answers. Replaceable, so a test can stand in for it. */
  endpoints = {
    deviceCode: 'https://oauth2.googleapis.com/device/code',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    about: 'https://www.googleapis.com/drive/v3/about',
  };

  /** Asks for the code the person types at Google. */
  async requestDeviceCode(
    clientId: string,
  ): Promise<CloudAuthorization & { deviceCode: string }> {
    const { status, body } = await this.post(this.endpoints.deviceCode, {
      client_id: clientId,
      scope: SCOPE,
    });

    if (
      status !== HttpStatus.OK ||
      typeof body.device_code !== 'string' ||
      typeof body.user_code !== 'string'
    ) {
      throw refused(status, body);
    }

    const interval = Number(body.interval);
    const intervalSeconds =
      Number.isFinite(interval) && interval >= 0 ? interval : 5;

    return {
      deviceCode: body.device_code,
      userCode: body.user_code,
      verificationUrl:
        typeof body.verification_url === 'string'
          ? body.verification_url
          : 'https://www.google.com/device',
      expiresAt: Date.now() + (Number(body.expires_in) || 1800) * 1000,
      intervalSeconds,
    };
  }

  /** Asks whether the person already typed the code. */
  async exchangeDeviceCode(
    client: GoogleClient,
    deviceCode: string,
  ): Promise<DeviceCodeExchange> {
    const { status, body } = await this.post(this.endpoints.token, {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      device_code: deviceCode,
      grant_type: DEVICE_GRANT,
    });

    if (
      status === HttpStatus.OK &&
      typeof body.access_token === 'string' &&
      typeof body.refresh_token === 'string'
    ) {
      return {
        status: 'granted',
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
      };
    }

    switch (body.error) {
      case 'authorization_pending':
        return { status: 'pending' };
      case 'slow_down':
        return { status: 'slow_down' };
      case 'access_denied':
        return { status: 'denied' };
      case 'expired_token':
        return { status: 'expired' };
      default:
        throw refused(status, body);
    }
  }

  /** A token to make calls with, from the permission the person gave. */
  async refreshAccessToken(
    client: GoogleClient,
    refreshToken: string,
  ): Promise<string> {
    const { status, body } = await this.post(this.endpoints.token, {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    if (status === HttpStatus.OK && typeof body.access_token === 'string') {
      return body.access_token;
    }
    // The person took the permission back, or Google let it expire.
    if (body.error === 'invalid_grant') {
      throw new CloudException('authorization_revoked');
    }

    throw refused(status, body);
  }

  /** Whose Drive it is and how full. */
  async readUsage(accessToken: string): Promise<CloudUsage> {
    const url = new URL(this.endpoints.about);

    url.searchParams.set(
      'fields',
      'user(emailAddress),storageQuota(limit,usage)',
    );

    const { status, body } = await this.send(url, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    const user = body.user as { emailAddress?: unknown } | undefined;
    const quota = body.storageQuota as
      { limit?: unknown; usage?: unknown } | undefined;

    if (status !== HttpStatus.OK || typeof user?.emailAddress !== 'string') {
      throw refused(status, body);
    }

    return {
      account: user.emailAddress,
      usedBytes: Number(quota?.usage) || 0,
      // Google leaves the limit out for an account that has none.
      totalBytes: quota?.limit === undefined ? null : Number(quota.limit),
    };
  }

  /** Takes the permission back at Google. Never throws: forgetting it here is what matters. */
  async revoke(token: string): Promise<void> {
    await this.post(this.endpoints.revoke, { token }).catch(() => undefined);
  }

  private post(url: string, form: Record<string, string>) {
    return this.send(new URL(url), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
  }

  private async send(
    url: URL,
    init: RequestInit,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;

    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new CloudException(
        'provider_unreachable',
        error instanceof Error ? error.message : String(error),
      );
    }

    const body: unknown = await response.json().catch(() => null);

    return {
      status: response.status,
      body:
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)
          : {},
    };
  }
}

/** Google said no. What it said goes in the message, which holds no secret. */
function refused(
  status: number,
  body: Record<string, unknown>,
): CloudException {
  const error = body.error;
  const reason =
    typeof error === 'string'
      ? error
      : typeof (error as { message?: unknown } | undefined)?.message ===
          'string'
        ? (error as { message: string }).message
        : 'no reason given';

  return new CloudException(
    'provider_refused',
    `Google answered ${status}: ${reason}`,
  );
}
