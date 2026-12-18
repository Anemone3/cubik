import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

import { request, type IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import WebSocket from 'ws';

import { InitializerConfigService } from '../../config/initializer/initializer.config';
import {
  DeliveryError,
  deliveryOfferSchema,
  type AnnouncedSpace,
  type DeliveryOffer,
} from '../deliveries/deliveries.schema';
import { failureOf } from '../deliveries/deliveries.service';
import {
  receiveDelivery,
  type DeliverySource,
} from '../deliveries/delivery-receiver';
import {
  SpaceAgentClient,
  type IncomingTarget,
  type SpaceAgent,
} from '../deliveries/space-agent.client';
import { TailscaleService } from '../network/tailscale/tailscale.service';
import { FilesService } from '../files/files.service';
import { RootLinkStore } from '../setup/root-link.store';
import { SpaceException, SpacesService } from '../spaces/spaces.service';
import {
  CONTROL_PROTOCOL,
  ControlError,
  ControlPeer,
  deliveryDiscardSchema,
  fileOperationSchema,
  fileFailedAckSchema,
  filePreviewSchema,
  filePullSchema,
  HEARTBEAT_MS,
  indexDeltaAckSchema,
  MAX_MESSAGE_BYTES,
  type Hello,
} from './control.protocol';

/** How long reading from the Root may stay quiet in the middle of a file. */
const DOWNLOAD_IDLE_MS = 60_000;
const MAX_RETRY_MS = 60_000;

/** A file being received, and the attempt of the Root's latest offer of it. */
interface Receiving {
  attempt: string;
  work: Promise<void>;
}

/**
 * A member's end of the control channel: it opens a WebSocket to its Root
 * and keeps it open, so the Root can reach a computer that has no open port.
 *
 * It says hello with this computer's Spaces, again whenever they change, and
 * takes the files the Root offers (`file.available`): reads them from the
 * Root with `Range`, through Tailscale, hands them to the Space's agent,
 * which checks and keeps them, and answers `file.stored` or `file.failed`.
 *
 * A channel that drops is opened again, a little later each time it fails.
 * A Root that has not pinged for a while is taken as gone. On a Root, and on
 * a machine that left its cubicle, nothing is opened.
 */
@Injectable()
export class ControlClient implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ControlClient.name);
  /** Files being received now, by transfer, so an offer made twice is taken once. */
  private readonly receiving = new Map<string, Receiving>();
  private socket: WebSocket | null = null;
  private peer: ControlPeer | null = null;
  /**
   * The channel once the Root answered its hello, or `null` when it refused
   * it. Until then the Root hears nothing else, so reports wait for this.
   */
  private greeted: Promise<ControlPeer | null> = Promise.resolve(null);
  private connecting = false;
  private failures = 0;
  private retryAt = 0;
  private lastHeard = 0;
  private lastSpacesCheck = 0;
  private announced: string | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly stopWatchingSpaces: () => void;
  private spaceAnnouncement: Promise<void> = Promise.resolve();
  /**
   * A Space that was just made or changed is still starting when it is
   * announced. Until this moment every look asks again, so the Root hears
   * that it is ready within seconds and not at the next check.
   */
  private spacesSettleUntil = 0;

  superviseMs = 5_000;
  /** Without a ping from the Root for this long, the channel is dead. */
  silenceMs = HEARTBEAT_MS * 2.5;
  spacesCheckMs = 60_000;
  spacesSettleMs = 30_000;
  baseRetryMs = 1_000;

  constructor(
    private readonly rootLink: RootLinkStore,
    private readonly tailscaleService: TailscaleService,
    private readonly spacesService: SpacesService,
    private readonly config: InitializerConfigService,
    private readonly files?: FilesService,
  ) {
    this.stopWatchingSpaces =
      this.spacesService.onChanged?.(() => {
        this.spacesSettleUntil = Date.now() + this.spacesSettleMs;
        if (!this.peer?.open) return;
        this.spaceAnnouncement = this.spaceAnnouncement
          .then(async () => {
            if (await this.greeted) await this.sayHello(false);
          })
          .catch((error: unknown) =>
            this.logger.warn(`Space announcement: ${errorText(error)}`),
          );
      }) ?? (() => undefined);
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.supervise().catch((error: unknown) =>
        this.logger.warn(errorText(error)),
      );
    }, this.superviseMs);
    this.timer.unref();
    void this.supervise().catch(() => undefined);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    this.stopWatchingSpaces();
    this.socket?.terminate();
    this.socket = null;
    this.peer = null;
  }

  get connected(): boolean {
    return this.peer?.open ?? false;
  }

  /** Waits for what is being received now. For tests. */
  async idle(): Promise<void> {
    while (this.receiving.size > 0) {
      await Promise.all([...this.receiving.values()].map(({ work }) => work));
    }
  }

  /**
   * Looks at the channel once: opens it if it should be open and is not,
   * closes it if this machine is no longer a member, and says hello again
   * when its Spaces changed.
   */
  async supervise(now: number = Date.now()): Promise<void> {
    const link = this.rootLink.get();

    if (!link) {
      if (this.socket) this.disconnect('left');
      return;
    }
    if (this.peer?.open) {
      if (now - this.lastHeard > this.silenceMs) {
        this.logger.warn('The Root stopped answering; reconnecting');
        this.socket?.terminate();
        return;
      }
      if (
        now - this.lastSpacesCheck >= this.spacesCheckMs ||
        now < this.spacesSettleUntil
      ) {
        this.lastSpacesCheck = now;
        await this.sayHello(false);
      }
      return;
    }
    if (this.connecting || this.socket || now < this.retryAt) return;

    await this.connect(new URL(`${link.apiUrl}/control`));
  }

  private async connect(api: URL): Promise<void> {
    const url = new URL(api);

    url.protocol = api.protocol === 'https:' ? 'wss:' : 'ws:';
    this.connecting = true;

    let tunnel: Socket;

    try {
      tunnel = await this.tailscaleService.openTunnel(url);
    } catch (error) {
      this.connecting = false;
      this.scheduleRetry(errorText(error));
      return;
    }

    let socket: WebSocket;

    try {
      socket = new WebSocket(url, {
        createConnection: () => tunnel,
        maxPayload: MAX_MESSAGE_BYTES,
        handshakeTimeout: this.config.get('TAILSCALE_TIMEOUT_MS', {
          infer: true,
        }),
      });
    } catch (error) {
      tunnel.destroy();
      this.connecting = false;
      this.scheduleRetry(errorText(error));
      return;
    }

    this.socket = socket;
    socket.on('ping', () => {
      this.lastHeard = Date.now();
    });
    socket.once('open', () => {
      this.connecting = false;
      this.lastHeard = Date.now();
      const peer = new ControlPeer(socket, (message) => this.handle(message));

      this.peer = peer;
      this.announced = null;
      // The hello below describes the Spaces as they are now.
      this.lastSpacesCheck = Date.now();
      this.greeted = this.sayHello(true).then((said) => (said ? peer : null));
    });
    socket.on('error', (error) => {
      this.logger.warn(`Control channel: ${error.message}`);
    });
    socket.once('close', (code) => {
      this.connecting = false;
      if (this.socket === socket) {
        this.socket = null;
        this.peer = null;
        this.scheduleRetry(`closed with ${code}`);
      }
    });
  }

  /**
   * Tells the Root which Spaces this computer has. The first time on a new
   * channel always; later only when something changed. Answers whether the
   * Root took it.
   */
  private async sayHello(first: boolean): Promise<boolean> {
    const peer = this.peer;

    if (!peer) return false;

    let spaces: AnnouncedSpace[];

    try {
      spaces = (await this.spacesService.list()).map((space) => ({
        id: space.id,
        name: space.name,
        allowedKinds: space.allowedKinds,
        maxBytes: space.maxBytes,
        maxFiles: space.maxFiles,
        maxFileBytes: space.maxFileBytes,
        state: space.state,
        availableBytes: space.usage?.availableBytes ?? null,
      }));
    } catch {
      // Docker is not answering. Better none than none said at all.
      if (!first) return true;
      spaces = [];
    }

    const hello: Hello = {
      protocol: CONTROL_PROTOCOL,
      os: this.config.get('CUBIK_HOST_OS', { infer: true }),
      spaces,
    };
    // Free room moves all the time; only a change in the Spaces is news.
    const summary = JSON.stringify(
      spaces.map(({ availableBytes: _free, ...space }) => space),
    );

    if (!first && summary === this.announced) {
      await this.syncIndex(peer).catch((error: unknown) =>
        this.logger.warn(`Index sync: ${errorText(error)}`),
      );
      return true;
    }

    try {
      await peer.request('hello', hello);
      this.announced = summary;
      this.failures = 0;
      await this.syncIndex(peer).catch((error: unknown) =>
        this.logger.warn(`Index sync: ${errorText(error)}`),
      );
      return true;
    } catch (error) {
      const code = error instanceof ControlError ? error.code : 'failed';

      this.logger.warn(`The Root refused hello: ${code}`);
      peer.close(1000, 'hello');
      return false;
    }
  }

  private async syncIndex(peer: ControlPeer): Promise<void> {
    if (!this.files) return;

    await this.files.syncLocal(async (delta) => {
      const answer = indexDeltaAckSchema.safeParse(
        await peer.request('index.delta', delta),
      );

      if (!answer.success) throw new ControlError('message_invalid');
      return answer.data;
    });
  }

  private handle({
    type,
    data,
  }: {
    type: string;
    data: unknown;
  }): Promise<unknown> {
    if (type === 'file.discard') {
      const discarded = deliveryDiscardSchema.safeParse(data);
      if (!discarded.success) {
        return Promise.reject(new ControlError('message_invalid'));
      }
      return this.agentOf(discarded.data.spaceId)
        .then((agent) =>
          this.targetFor(agent).discard(discarded.data.transferId),
        )
        .then(() => ({}));
    }
    if (type === 'file.operation') {
      const operation = fileOperationSchema.safeParse(data);
      if (!operation.success) {
        return Promise.reject(new ControlError('message_invalid'));
      }
      const { spaceId, ...agentOperation } = operation.data;
      return this.agentOf(spaceId).then((agent) =>
        new SpaceAgentClient(agent).operate(agentOperation),
      );
    }
    if (type === 'file.preview') {
      const preview = filePreviewSchema.safeParse(data);
      if (!preview.success)
        return Promise.reject(new ControlError('message_invalid'));
      void this.sendPreview(preview.data).catch((error: unknown) =>
        this.logger.warn(`File preview: ${errorText(error)}`),
      );
      return Promise.resolve({});
    }
    if (type === 'file.pull') {
      const pull = filePullSchema.safeParse(data);
      if (!pull.success)
        return Promise.reject(new ControlError('message_invalid'));
      void this.sendPull(pull.data).catch((error: unknown) =>
        this.logger.warn(`File pull: ${errorText(error)}`),
      );
      return Promise.resolve({});
    }
    if (type !== 'file.available') {
      return Promise.reject(new ControlError('type_unknown'));
    }

    const offer = deliveryOfferSchema.safeParse(data);

    if (!offer.success) {
      return Promise.reject(new ControlError('message_invalid'));
    }
    const { transferId, attempt } = offer.data;
    const current = this.receiving.get(transferId);

    // Offered again while it is arriving: the one under way answers, and for
    // this offer, which is the attempt the Root is waiting to hear about.
    if (current) {
      current.attempt = attempt;
    } else {
      const entry: Receiving = { attempt, work: Promise.resolve() };

      entry.work = this.receive(offer.data, entry).finally(() =>
        this.receiving.delete(transferId),
      );
      this.receiving.set(transferId, entry);
    }

    return Promise.resolve({});
  }

  private async sendPreview(preview: {
    requestId: string;
    spaceId: string;
    path: string;
    variant: 'thumb' | 'medium';
    size: number;
    modifiedAt: number;
  }): Promise<void> {
    const link = this.rootLink.get();
    if (!link) throw new ControlError('not_a_member');
    const url = new URL(`${link.apiUrl}/files/previews/${preview.requestId}`);
    let generated: Awaited<ReturnType<SpaceAgentClient['generatePreview']>>;
    try {
      generated = await new SpaceAgentClient(
        await this.agentOf(preview.spaceId),
      ).generatePreview({
        path: preview.path,
        variant: preview.variant,
        size: preview.size,
        modifiedAt: preview.modifiedAt,
      });
    } catch (error) {
      const code = problemCode(error);
      if (
        ![
          'not_an_image',
          'preview_input_too_large',
          'preview_pixels_exceeded',
          'preview_timeout',
          'preview_memory_exceeded',
        ].includes(code)
      )
        throw error;
      await this.putPreview(url, { 'x-cubik-error': code });
      return;
    }
    await this.putPreview(
      url,
      {
        'content-length': String(generated.size),
        'x-cubik-sha256': generated.sha256,
        'x-cubik-width': String(generated.width),
        'x-cubik-height': String(generated.height),
      },
      generated.stream,
    );
  }

  private async putPreview(
    url: URL,
    headers: Record<string, string>,
    stream?: IncomingMessage,
  ): Promise<void> {
    const tunnel = await this.tailscaleService.openTunnel(url);
    await new Promise<void>((resolve, reject) => {
      const outgoing = request(
        {
          method: 'PUT',
          host: url.hostname,
          path: url.pathname,
          headers: {
            host: url.host,
            'content-type': 'application/octet-stream',
            ...headers,
          },
          createConnection: () => tunnel,
        },
        (response) => {
          response.resume();
          response.once('end', () =>
            response.statusCode === 204 ||
            response.statusCode === 413 ||
            response.statusCode === 415 ||
            response.statusCode === 504
              ? resolve()
              : reject(new ControlError('preview_refused')),
          );
        },
      );
      outgoing.setTimeout(DOWNLOAD_IDLE_MS, () => outgoing.destroy());
      outgoing.once('error', reject);
      if (stream) {
        stream.once('error', reject);
        stream.pipe(outgoing);
      } else outgoing.end();
    });
  }

  private async sendPull(pull: {
    pullId: string;
    spaceId: string;
    path: string;
    start: number;
    end: number;
    size: number;
    modifiedAt: number;
  }): Promise<void> {
    const link = this.rootLink.get();
    if (!link) throw new ControlError('not_a_member');
    const agent = new SpaceAgentClient(await this.agentOf(pull.spaceId));
    const range = await agent.readRange(pull);
    const url = new URL(`${link.apiUrl}/files/pulls/${pull.pullId}`);
    const tunnel = await this.tailscaleService.openTunnel(url);

    await new Promise<void>((resolve, reject) => {
      const outgoing = request(
        {
          method: 'PUT',
          host: url.hostname,
          path: url.pathname,
          headers: {
            host: url.host,
            'content-type': 'application/octet-stream',
            'content-length': String(pull.end - pull.start),
            'x-cubik-sha256': range.sha256,
          },
          createConnection: () => tunnel,
        },
        (response) => {
          response.resume();
          response.once('end', () =>
            response.statusCode === 204
              ? resolve()
              : reject(new ControlError('pull_refused')),
          );
        },
      );
      outgoing.setTimeout(DOWNLOAD_IDLE_MS, () => outgoing.destroy());
      outgoing.once('error', reject);
      range.stream.once('error', reject);
      range.stream.pipe(outgoing);
    });
  }

  /** Takes one file into one of this computer's Spaces and says how it went. */
  private async receive(offer: DeliveryOffer, entry: Receiving): Promise<void> {
    let target: IncomingTarget | null = null;
    let report: { type: 'file.stored' | 'file.failed'; data: object };

    try {
      target = this.targetFor(await this.agentOf(offer.spaceId));

      const stored = await receiveDelivery(
        offer,
        this.sourceFor(offer),
        target,
      );

      report = { type: 'file.stored', data: stored };
    } catch (error) {
      report = { type: 'file.failed', data: failureOf(error) };
    }

    // Only once the Root answered this channel's hello: before it, it would
    // refuse the report. Lost when the channel is down, which is harmless:
    // the Root lets the attempt go, offers the file again after the next
    // hello, and a file already kept is then found by its hash at once.
    const peer = await this.greeted;
    const answer = await peer
      ?.request(report.type, {
        transferId: offer.transferId,
        attempt: entry.attempt,
        ...report.data,
      })
      .catch(() => null);

    if (peer && report.type === 'file.stored') {
      await this.syncIndex(peer).catch(() => undefined);
    }

    // The Root gave up on it: what arrived would stay in the folder for good.
    if (
      report.type === 'file.failed' &&
      target &&
      fileFailedAckSchema.safeParse(answer).data?.finished === true
    ) {
      await target.discard(offer.transferId).catch(() => undefined);
    }
  }

  /** The Space's side of a delivery. A seam for tests. */
  protected targetFor(agent: SpaceAgent): IncomingTarget {
    return new SpaceAgentClient(agent);
  }

  /** The file in the Root's mailbox, read from its byte `offset`. */
  protected sourceFor(offer: DeliveryOffer): DeliverySource {
    return {
      open: async (offset) => {
        const link = this.rootLink.get();

        if (!link) throw new DeliveryError('not_a_member', 'permanent');

        const url = new URL(
          `${link.apiUrl}/deliveries/${offer.transferId}/content`,
        );
        const response = await this.download(url, offset);
        const expected = offset === 0 ? [200, 206] : [206];

        if (!expected.includes(response.statusCode ?? 0)) {
          response.destroy();
          throw new DeliveryError(
            response.statusCode === 410 || response.statusCode === 404
              ? 'transfer_not_pending'
              : 'root_answer_invalid',
            response.statusCode === 410 || response.statusCode === 404
              ? 'permanent'
              : 'retry',
          );
        }
        // The hash the Root has for it must be the one it was offered with.
        if (response.headers['x-cubik-sha256'] !== offer.sha256) {
          response.destroy();
          throw new DeliveryError('checksum_mismatch', 'retry');
        }

        return response;
      },
    };
  }

  private async download(url: URL, offset: number): Promise<IncomingMessage> {
    let tunnel: Socket;

    try {
      tunnel = await this.tailscaleService.openTunnel(url);
    } catch {
      throw new DeliveryError('root_unreachable', 'retry');
    }

    return new Promise<IncomingMessage>((resolve, reject) => {
      const outgoing = request(
        {
          method: 'GET',
          host: url.hostname,
          path: `${url.pathname}${url.search}`,
          headers: {
            host: url.host,
            range: `bytes=${offset}-`,
            accept: 'application/octet-stream',
          },
          createConnection: () => tunnel,
        },
        (response) => {
          // From here a quiet Root ends the stream, which the Space sees as
          // a cut and keeps what arrived.
          response.socket.setTimeout(DOWNLOAD_IDLE_MS, () =>
            response.destroy(new Error('The Root went quiet')),
          );
          resolve(response);
        },
      );

      outgoing.setTimeout(DOWNLOAD_IDLE_MS, () =>
        outgoing.destroy(new Error('The Root went quiet')),
      );
      outgoing.once('error', () =>
        reject(new DeliveryError('root_unreachable', 'retry')),
      );
      outgoing.end();
    });
  }

  private async agentOf(spaceId: string): Promise<SpaceAgent> {
    try {
      return await this.spacesService.getAgent(spaceId);
    } catch (error) {
      if (error instanceof SpaceException && error.code === 'space_not_found') {
        throw new DeliveryError('space_not_found', 'permanent');
      }
      throw new DeliveryError('space_unavailable', 'waiting');
    }
  }

  private disconnect(reason: string): void {
    const socket = this.socket;

    this.socket = null;
    this.peer = null;
    this.announced = null;
    socket?.close(1000, reason);
  }

  private scheduleRetry(reason: string): void {
    this.failures++;
    this.retryAt =
      Date.now() +
      Math.min(this.baseRetryMs * 2 ** (this.failures - 1), MAX_RETRY_MS);
    this.logger.debug(`Control channel down (${reason}); retrying later`);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function problemCode(error: unknown): string {
  return error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : '';
}
