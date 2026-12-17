import { Injectable, Logger } from '@nestjs/common';

import type { Caller } from '../network/caller.service';
import { SetupService } from '../setup/setup.service';
import type {
  CloudAuthorization,
  CloudAuthorizationState,
  CloudConnectionInput,
  CloudSync,
  CloudUsage,
  CloudView,
  StoredCloud,
} from './cloud.schema';
import { CloudStore } from './cloud.store';
import { CloudException, GoogleDriveClient } from './google-drive.client';

type StoredConnection = NonNullable<StoredCloud['connection']>;

/**
 * The copy of the cubicle in a cloud: which one, how the Root gets in, and
 * when it copies.
 *
 * Everything here is done at the Root's own machine and never from the
 * private network, because it handles the keys to somebody's cloud account.
 * Those keys go in and never come back out: an answer says that a secret is
 * saved, not what it is.
 */
@Injectable()
export class CloudService {
  private readonly logger = new Logger(CloudService.name);
  /**
   * The authorization that is waiting for the person. Kept in memory only: a
   * Root that restarts meanwhile hands out a new code.
   */
  private pending: {
    deviceCode: string;
    expiresAt: number;
    intervalMs: number;
    nextPollAt: number;
  } | null = null;

  constructor(
    private readonly store: CloudStore,
    private readonly setupService: SetupService,
    private readonly google: GoogleDriveClient,
  ) {}

  get(caller: Caller): CloudView {
    this.guard(caller);

    return this.view();
  }

  /**
   * Saves how to reach the provider. The permission Google gave belongs to
   * one client, so changing the client means authorizing again.
   */
  async saveConnection(
    caller: Caller,
    input: CloudConnectionInput,
  ): Promise<CloudView> {
    this.guard(caller);

    if (input.provider !== 'google-drive') {
      throw new CloudException('provider_not_supported');
    }

    const stored = this.store.get();
    const previous = stored.connection;
    const clientId = input.credentials.clientId ?? '';
    // Left out means "the one you have": a saved secret is never sent back.
    const clientSecret =
      input.credentials.clientSecret ||
      (previous?.clientId === clientId ? previous.clientSecret : '');

    if (!clientId || !clientSecret) {
      throw new CloudException('credentials_incomplete');
    }

    const sameClient =
      previous?.clientId === clientId && previous.clientSecret === clientSecret;

    if (!sameClient) this.pending = null;

    await this.store.save({
      ...stored,
      connection: {
        provider: 'google-drive',
        clientId,
        clientSecret,
        remoteFolder: input.remoteFolder,
        ...(sameClient && previous.refreshToken
          ? { refreshToken: previous.refreshToken, account: previous.account }
          : {}),
      },
    });

    return this.view();
  }

  async saveSync(caller: Caller, sync: CloudSync): Promise<CloudView> {
    this.guard(caller);

    await this.store.save({ ...this.store.get(), sync });

    return this.view();
  }

  /** Forgets the provider and takes back the permission it had given. */
  async disconnect(caller: Caller): Promise<CloudView> {
    this.guard(caller);

    const { connection, ...rest } = this.store.get();

    this.pending = null;
    await this.store.save(rest);

    if (connection?.refreshToken) {
      await this.google.revoke(connection.refreshToken);
    }

    return this.view();
  }

  /** Gets the code the person types at Google to let the Root in. */
  async startAuthorization(caller: Caller): Promise<CloudAuthorization> {
    this.guard(caller);

    const connection = this.requireConnection();
    const { deviceCode, ...authorization } =
      await this.google.requestDeviceCode(connection.clientId);
    const intervalMs = authorization.intervalSeconds * 1000;

    this.pending = {
      deviceCode,
      expiresAt: authorization.expiresAt,
      intervalMs,
      nextPollAt: Date.now() + intervalMs,
    };

    return authorization;
  }

  /**
   * Whether the person already typed the code. Safe to ask often: Google is
   * only asked as often as it said it wants to be.
   */
  async checkAuthorization(caller: Caller): Promise<CloudAuthorizationState> {
    this.guard(caller);

    const connection = this.store.get().connection;
    const pending = this.pending;

    if (!connection || !pending) {
      return connection?.refreshToken ? 'connected' : 'none';
    }

    const now = Date.now();

    if (now >= pending.expiresAt) {
      this.pending = null;
      return 'expired';
    }
    if (now < pending.nextPollAt) return 'pending';

    pending.nextPollAt = now + pending.intervalMs;

    const exchange = await this.google.exchangeDeviceCode(
      connection,
      pending.deviceCode,
    );

    if (exchange.status === 'pending') return 'pending';
    if (exchange.status === 'slow_down') {
      pending.intervalMs += 5_000;
      pending.nextPollAt = now + pending.intervalMs;
      return 'pending';
    }

    this.pending = null;

    if (exchange.status !== 'granted') return exchange.status;

    // Which account it was is worth showing, and not worth failing over.
    const account = await this.google.readUsage(exchange.accessToken).then(
      (usage) => usage.account,
      () => undefined,
    );

    await this.store.save({
      ...this.store.get(),
      connection: {
        ...connection,
        refreshToken: exchange.refreshToken,
        ...(account ? { account } : {}),
      },
    });
    this.logger.log('The Root was authorized at Google Drive');

    return 'connected';
  }

  /** Asks Google right now: whose Drive it is and how full. */
  async getUsage(caller: Caller): Promise<CloudUsage> {
    this.guard(caller);

    const connection = this.requireConnection();

    if (!connection.refreshToken) throw new CloudException('not_authorized');

    try {
      return await this.google.readUsage(
        await this.google.refreshAccessToken(
          connection,
          connection.refreshToken,
        ),
      );
    } catch (error) {
      // A permission that is gone is not kept as if it still worked.
      if (
        error instanceof CloudException &&
        error.code === 'authorization_revoked'
      ) {
        const { refreshToken: _gone, account: _was, ...rest } = connection;

        await this.store.save({ ...this.store.get(), connection: rest });
      }

      throw error;
    }
  }

  /**
   * Only at the machine itself, and only once it is set up. It works on a Root
   * and on a member alike: each machine backs up what it holds.
   */
  guard(caller: Caller): void {
    if (caller.via !== 'local') throw new CloudException('local_only');
    if (this.setupService.getState().configuration !== 'ready') {
      throw new CloudException('machine_not_configured');
    }
  }

  private requireConnection(): StoredConnection {
    const connection = this.store.get().connection;

    if (!connection) throw new CloudException('not_configured');

    return connection;
  }

  /** The configuration as it may be shown: without anything secret in it. */
  private view(): CloudView {
    const { sync, connection, repository, runs } = this.store.get();

    return {
      sync,
      hasRecoveryKey: repository !== undefined,
      runs,
      connection: connection
        ? {
            provider: connection.provider,
            remoteFolder: connection.remoteFolder,
            credentials: { clientId: connection.clientId },
            state: connection.refreshToken
              ? 'connected'
              : 'needs_authorization',
            account: connection.account ?? null,
          }
        : null,
    };
  }
}
