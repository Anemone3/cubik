import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import type { Database } from '../../db/database';
import { devices as deviceRows } from '../../db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { CallerService, type CallerSource } from '../network/caller.service';
import {
  DeliveryError,
  type DeliveryOffer,
} from '../deliveries/deliveries.schema';
import {
  DeliveriesService,
  type RemoteDestinations,
} from '../deliveries/deliveries.service';
import { deviceOfCaller } from '../deliveries/delivery-jobs';
import { DevicesService } from '../devices/devices.service';
import { MemberSpacesStore } from '../deliveries/member-spaces.store';
import {
  FileContentService,
  type FilePull,
} from '../files/file-content.service';
import { FilesException, FilesService } from '../files/files.service';
import type {
  FileAgentOperation,
  FileAgentResult,
} from '../deliveries/space-agent.client';
import {
  FilePreviewService,
  type PreviewRequest,
} from '../files/file-preview.service';
import {
  CLOSE_POLICY,
  CONTROL_PROTOCOL,
  ControlError,
  ControlPeer,
  fileFailedSchema,
  fileStoredSchema,
  HEARTBEAT_MS,
  helloSchema,
  indexDeltaSchema,
  type ControlSocket,
} from './control.protocol';

/** What this needs from a socket on the Root's side. The one of `ws` fits. */
export interface HubSocket extends ControlSocket {
  ping(): void;
  on(event: 'message', listener: (data: unknown) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'pong', listener: () => void): unknown;
}

/** What this needs from the request that opened the socket. */
export type HubRequest = CallerSource & {
  headers: CallerSource['headers'] & { origin?: string };
};

interface Session {
  deviceId: string;
  peer: ControlPeer;
  socket: HubSocket;
  greeted: boolean;
  alive: boolean;
}

/** A closing code of this application's own range: a newer channel took its place. */
const CLOSE_REPLACED = 4000;

/**
 * The Root's end of the control channels: one per computer of the cubicle,
 * known by its Tailscale address and never by what it says it is.
 *
 * Until a computer says `hello` nothing else it says is heard. Its hello
 * tells the Root which Spaces it has, and makes whatever waited for it due.
 * The Root offers it files (`file.available`) and hears back how each went
 * (`file.stored`, `file.failed`). A ping every 30 s lets go of a computer
 * that left without saying so.
 */
@Injectable()
export class ControlHub
  implements RemoteDestinations, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ControlHub.name);
  private readonly sessions = new Map<string, Session>();
  private heartbeat: NodeJS.Timeout | undefined;

  heartbeatMs = HEARTBEAT_MS;
  /** How long a computer has to say hello once connected. */
  helloTimeoutMs = 10_000;
  ackTimeoutMs: number | undefined;

  constructor(
    @InjectDrizzle() private readonly database: Database,
    private readonly callerService: CallerService,
    private readonly deliveries: DeliveriesService,
    private readonly memberSpaces: MemberSpacesStore,
    private readonly files?: FilesService,
    private readonly devices?: DevicesService,
    private readonly content?: FileContentService,
    private readonly previews?: FilePreviewService,
  ) {}

  onModuleInit(): void {
    this.deliveries.attachRemote(this);
    this.files?.attachConnectivity(this);
    this.content?.attachRemote(this);
    this.previews?.attachRemote(this);
    this.devices?.onRemoved((deviceId) => this.revoke(deviceId));
    this.heartbeat = setInterval(() => this.beat(), this.heartbeatMs);
    this.heartbeat.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.heartbeat);

    for (const session of this.sessions.values()) session.socket.terminate();
    this.sessions.clear();
  }

  /** A computer opened a channel. Who it is decides whether it stays. */
  async accept(socket: HubSocket, request: HubRequest): Promise<void> {
    // Only a computer's Cubik opens this. A page in a browser says which page
    // it is, and no page has anything to do here.
    if (request.headers.origin) {
      socket.close(CLOSE_POLICY, 'origin');
      return;
    }

    let session: Session | null = null;
    let identify!: (session: Session | null) => void;
    // Messages may arrive before Tailscale has said who this is. They wait.
    const ready = new Promise<Session | null>((resolve) => {
      identify = resolve;
    });
    const peer = new ControlPeer(
      socket,
      async (message) => {
        const current = await ready;

        if (!current) throw new ControlError('device_not_registered');

        return this.handle(current, message);
      },
      this.ackTimeoutMs,
    );

    socket.on('pong', () => {
      if (session) session.alive = true;
    });
    socket.on('close', () => {
      if (session) this.drop(session);
    });

    const caller = await this.callerService.resolve(request).catch(() => null);
    const deviceId = caller ? deviceOfCaller(this.database, caller) : null;

    session = deviceId
      ? { deviceId, peer, socket, greeted: false, alive: true }
      : null;
    identify(session);

    const identified = session;

    if (!identified) {
      peer.close(CLOSE_POLICY, 'device_not_registered');
      return;
    }
    // Gone while Tailscale was asked: there is nothing to keep.
    if (!peer.open) return;

    // The same computer again: its old channel is one it no longer uses.
    const previous = this.sessions.get(identified.deviceId);

    if (previous) {
      this.sessions.delete(identified.deviceId);
      previous.peer.close(CLOSE_REPLACED, 'replaced');
      // Closing a replaced channel takes nothing with it (see `drop`), so
      // what it was receiving is let go here. Otherwise an answer lost with
      // the old channel would hold its file until the lease runs out, and
      // then count as a failed attempt. It waits for this channel's hello.
      this.deliveries.deviceOffline(identified.deviceId);
    }
    this.sessions.set(identified.deviceId, identified);

    setTimeout(() => {
      if (!identified.greeted && identified.peer.open) {
        identified.peer.close(CLOSE_POLICY, 'hello_required');
      }
    }, this.helloTimeoutMs).unref();
  }

  isConnected(deviceId: string): boolean {
    const session = this.sessions.get(deviceId);

    return session !== undefined && session.greeted && session.peer.open;
  }

  /**
   * Tells a computer there is a file for it. Resolves when it took the offer;
   * how it went arrives later, as its own message.
   */
  async offer(deviceId: string, offer: DeliveryOffer): Promise<void> {
    const session = this.sessions.get(deviceId);

    if (!session || !this.isConnected(deviceId)) {
      throw new DeliveryError('disconnected', 'waiting');
    }

    try {
      await session.peer.request('file.available', offer);
    } catch (error) {
      const code = error instanceof ControlError ? error.code : 'failed';

      // Not heard: the computer may well be gone. Refused: it is there, and
      // said no, which is tried again like any failed attempt.
      throw new DeliveryError(
        code,
        code === 'disconnected' || code === 'ack_timeout' ? 'waiting' : 'retry',
      );
    }
  }

  async discard(
    deviceId: string,
    transferId: string,
    spaceId: string,
  ): Promise<void> {
    const session = this.sessions.get(deviceId);
    if (!session || !this.isConnected(deviceId)) return;

    await session.peer
      .request('file.discard', { transferId, spaceId })
      .catch(() => undefined);
  }

  async pull(deviceId: string, pull: FilePull): Promise<void> {
    const session = this.sessions.get(deviceId);
    if (!session || !this.isConnected(deviceId)) {
      throw new DeliveryError('owner_offline', 'waiting');
    }
    try {
      await session.peer.request('file.pull', pull);
    } catch (error) {
      throw new DeliveryError(
        error instanceof ControlError ? error.code : 'pull_failed',
        'retry',
      );
    }
  }

  async preview(deviceId: string, request: PreviewRequest): Promise<void> {
    const session = this.sessions.get(deviceId);
    if (!session || !this.isConnected(deviceId)) {
      throw new DeliveryError('owner_offline', 'waiting');
    }
    try {
      await session.peer.request('file.preview', request);
    } catch (error) {
      throw new DeliveryError(
        error instanceof ControlError ? error.code : 'preview_failed',
        'retry',
      );
    }
  }

  async operate(
    deviceId: string,
    operation: FileAgentOperation & { spaceId: string },
  ): Promise<FileAgentResult> {
    const session = this.sessions.get(deviceId);
    if (!session || !this.isConnected(deviceId)) {
      throw new ControlError('owner_offline');
    }
    try {
      const answer = await session.peer.request('file.operation', operation);
      if (
        !answer ||
        typeof answer !== 'object' ||
        typeof (answer as FileAgentResult).path !== 'string' ||
        !Number.isSafeInteger((answer as FileAgentResult).sizeBytes) ||
        !Number.isSafeInteger((answer as FileAgentResult).modifiedAt)
      ) {
        throw new ControlError('owner_answer_invalid');
      }
      return answer as FileAgentResult;
    } catch (error) {
      const code =
        error instanceof ControlError ? error.code : 'operation_failed';
      throw new ControlError(code === 'type_unknown' ? 'owner_outdated' : code);
    }
  }

  private async handle(
    session: Session,
    { type, data }: { type: string; data: unknown },
  ): Promise<unknown> {
    if (!this.isActive(session.deviceId)) {
      session.peer.close(CLOSE_POLICY, 'device_revoked');
      throw new ControlError('device_not_registered');
    }
    if (type === 'hello') return this.hello(session, data);
    if (!session.greeted) throw new ControlError('hello_required');

    if (type === 'file.stored') {
      const stored = fileStoredSchema.safeParse(data);

      if (!stored.success) throw new ControlError('message_invalid');

      await this.translate(() =>
        this.deliveries.complete(session.deviceId, stored.data),
      );
      return {};
    }
    if (type === 'file.failed') {
      const failed = fileFailedSchema.safeParse(data);

      if (!failed.success) throw new ControlError('message_invalid');

      // Whether the Root gave up on it: then the computer drops its bytes.
      return { finished: this.deliveries.fail(session.deviceId, failed.data) };
    }
    if (type === 'index.delta') {
      const delta = indexDeltaSchema.safeParse(data);

      if (!delta.success) throw new ControlError('message_invalid');
      if (!this.files) throw new ControlError('index_unavailable');

      try {
        return await this.files.applyDelta(session.deviceId, delta.data);
      } catch (error) {
        if (error instanceof FilesException) {
          throw new ControlError(error.code);
        }
        throw error;
      }
    }

    throw new ControlError('type_unknown');
  }

  private async hello(session: Session, data: unknown): Promise<unknown> {
    const hello = helloSchema.safeParse(data);

    if (!hello.success) throw new ControlError('message_invalid');
    if (hello.data.protocol !== CONTROL_PROTOCOL) {
      // Answered first, so the other side knows why it is let go.
      setImmediate(() =>
        session.peer.close(CLOSE_POLICY, 'protocol_unsupported'),
      );
      throw new ControlError('protocol_unsupported');
    }

    await this.memberSpaces.replace(session.deviceId, hello.data.spaces);
    this.files?.storagesChanged();

    const first = !session.greeted;

    session.greeted = true;
    this.files?.connectionChanged();
    // After the answer to hello has gone out: offers come after it.
    if (first) {
      setImmediate(() => {
        if (this.sessions.get(session.deviceId) === session) {
          this.deliveries.deviceOnline(session.deviceId);
        }
      });
    }

    return { deviceId: session.deviceId, heartbeatMs: this.heartbeatMs };
  }

  private async translate(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (error instanceof DeliveryError) throw new ControlError(error.code);
      throw error;
    }
  }

  private drop(session: Session): void {
    // A channel that was already replaced takes nothing with it.
    if (this.sessions.get(session.deviceId) !== session) return;

    this.sessions.delete(session.deviceId);
    this.deliveries.deviceOffline(session.deviceId);
    this.files?.connectionChanged();
    this.logger.log(`Computer ${session.deviceId} left the control channel`);
  }

  private isActive(deviceId: string): boolean {
    return Boolean(
      this.database
        .select({ id: deviceRows.id })
        .from(deviceRows)
        .where(and(eq(deviceRows.id, deviceId), isNull(deviceRows.revokedAt)))
        .get(),
    );
  }

  private revoke(deviceId: string): void {
    const session = this.sessions.get(deviceId);

    this.files?.connectionChanged();
    if (!session) return;

    this.sessions.delete(deviceId);
    session.peer.close(CLOSE_POLICY, 'device_revoked');
    this.deliveries.deviceOffline(deviceId);
  }

  /** Lets go of a computer that did not answer the previous ping. */
  private beat(): void {
    for (const session of this.sessions.values()) {
      if (!session.alive) {
        session.socket.terminate();
        this.drop(session);
        continue;
      }

      session.alive = false;
      session.socket.ping();
    }
  }
}
