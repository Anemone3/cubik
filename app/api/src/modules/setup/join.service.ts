import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';

import {
  request,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { z } from 'zod';

import { IdentityService } from '../identity/identity.service';
import type { Caller } from '../network/caller.service';
import {
  findNode,
  type Tailnet,
  type TailnetNode,
} from '../network/tailscale/tailnet';
import { TailscaleService } from '../network/tailscale/tailscale.service';
import { RootLinkStore } from './root-link.store';
import type {
  JoinProblem,
  JoinRoot,
  LeaveResult,
  RootLinkStatus,
  SetupState,
} from './setup.schema';
import { SetupService } from './setup.service';

// Where a Root listens when the address does not say: the dashboard, which
// forwards /api to the Root, and the Root's API itself.
const DASHBOARD_PORT = 8080;
const API_PORT = 3000;

export const JOIN_RELAY_TIMEOUTS = Symbol('JOIN_RELAY_TIMEOUTS');
export interface JoinRelayTimeouts {
  bodyIdleMs: number;
  answerMs: number;
}
const DEFAULT_RELAY_TIMEOUTS: JoinRelayTimeouts = {
  bodyIdleMs: 30_000,
  answerMs: 600_000,
};

const GATEWAY_ERRORS: ReadonlySet<number> = new Set([
  HttpStatus.BAD_GATEWAY,
  HttpStatus.SERVICE_UNAVAILABLE,
  HttpStatus.GATEWAY_TIMEOUT,
]);

// Only what joining needs from another Cubik's answers.
const remoteInfoSchema = z.object({
  cubicle: z.object({ id: z.uuid(), name: z.string().min(1) }),
  root: z.object({ id: z.uuid() }),
});
const remoteStateSchema = z.object({
  configuration: z.enum(['pending', 'ready']),
  role: z.enum(['root', 'member']).nullable(),
});
const remoteDeviceSchema = z.object({ id: z.uuid() });

type RemoteInfo = z.infer<typeof remoteInfoSchema>;

const STATUS_BY_PROBLEM: Partial<Record<JoinProblem, HttpStatus>> = {
  already_configured: HttpStatus.CONFLICT,
  tailscale_not_connected: HttpStatus.CONFLICT,
  root_not_configured: HttpStatus.CONFLICT,
  root_offline: HttpStatus.BAD_GATEWAY,
  root_unreachable: HttpStatus.BAD_GATEWAY,
  not_a_cubik_root: HttpStatus.BAD_GATEWAY,
  registration_refused: HttpStatus.BAD_GATEWAY,
  not_a_member: HttpStatus.NOT_FOUND,
  local_only: HttpStatus.FORBIDDEN,
};

/** The UI words the failure from `code`; `message` is for whoever debugs it. */
export class JoinException extends HttpException {
  constructor(
    readonly code: JoinProblem,
    message: string = code,
  ) {
    super({ code, message }, STATUS_BY_PROBLEM[code] ?? HttpStatus.BAD_REQUEST);
  }
}

/**
 * Makes this machine a member of the cubicle of a Root that lives somewhere
 * else. The person only gives the Root's address: everything else is checked
 * against Tailscale, which is the one that knows who is on the private network.
 */
@Injectable()
export class JoinService {
  private readonly logger = new Logger(JoinService.name);

  constructor(
    private readonly setupService: SetupService,
    private readonly identityService: IdentityService,
    private readonly tailscaleService: TailscaleService,
    private readonly rootLink: RootLinkStore,
    @Optional()
    @Inject(JOIN_RELAY_TIMEOUTS)
    private readonly relayTimeouts: JoinRelayTimeouts = DEFAULT_RELAY_TIMEOUTS,
  ) {}

  async join(input: JoinRoot): Promise<SetupState> {
    if (this.setupService.getState().configuration === 'ready') {
      throw new JoinException('already_configured');
    }

    const typed = parseRootUrl(input.rootUrl);
    const tailnet = await this.readTailnet();
    const self = tailnet.self;

    if (!tailnet.connected || !self) {
      throw new JoinException('tailscale_not_connected');
    }
    if (findNode([self], typed.hostname)) {
      throw new JoinException('root_is_this_machine');
    }

    // The address must be a machine of this same private network. Anything
    // else is never called, wherever it points.
    const root = findNode(tailnet.peers, typed.hostname);

    if (!root) throw new JoinException('root_not_in_tailnet');
    if (!root.online) throw new JoinException('root_offline');

    const { apiUrl, info } = await this.findApi(root, typed);

    if (info.root.id === this.identityService.getIdentity().serverId) {
      throw new JoinException('root_is_this_machine');
    }

    await this.requireConfiguredRoot(apiUrl);

    const deviceId = await this.register(apiUrl, input.deviceName, self);

    await this.rootLink.save({
      version: 1,
      apiUrl,
      cubicleId: info.cubicle.id,
      cubicleName: info.cubicle.name,
      rootId: info.root.id,
      deviceId,
      deviceName: input.deviceName,
      joinedAt: Date.now(),
    });
    this.logger.log(`Joined the cubicle at ${apiUrl}`);

    return this.setupService.getState();
  }

  /**
   * Undoes the join: this machine stops being a member and can be set up
   * again, as a Root or as a member of another one. Its own Spaces, their
   * folders and its Tailscale session are not touched.
   *
   * Only from the machine itself: nobody on the private network gets to take
   * another machine out of its cubicle.
   *
   * The Root is asked to take this machine off its devices, but leaving does
   * not depend on its answer. A Root that is gone for good must not keep its
   * members.
   */
  async leave(caller: Caller): Promise<LeaveResult> {
    if (caller.via !== 'local') throw new JoinException('local_only');

    const link = this.rootLink.get();

    if (!link) throw new JoinException('not_a_member');

    const removedFromRoot = await this.tailscaleService
      .requestJson(new URL(`${link.apiUrl}/devices/${link.deviceId}`), {
        method: 'DELETE',
      })
      .then(
        // Not found means the Root had already taken it off.
        (response) =>
          response.status === HttpStatus.NO_CONTENT ||
          response.status === HttpStatus.NOT_FOUND,
        () => false,
      );

    await this.rootLink.clear();
    this.logger.log(
      `Left the cubicle at ${link.apiUrl}${removedFromRoot ? '' : ' (the Root was not told)'}`,
    );

    return { state: this.setupService.getState(), removedFromRoot };
  }

  /** Asks Tailscale and the Root again each time: this is a live answer. */
  async getLink(): Promise<RootLinkStatus> {
    const link = this.rootLink.get();

    if (!link) throw new JoinException('not_a_member');

    const [tailnet, reachable] = await Promise.all([
      this.tailscaleService.getTailnet().catch(() => null),
      this.tailscaleService
        .requestJson(new URL(`${link.apiUrl}/system/health`))
        .then(
          (response) => response.status === HttpStatus.OK,
          () => false,
        ),
    ]);

    return {
      cubicleName: link.cubicleName,
      rootUrl: link.apiUrl,
      deviceName: link.deviceName,
      joinedAt: link.joinedAt,
      tailscaleConnected: tailnet?.connected ?? false,
      rootOnline: tailnet?.connected
        ? (findNode(tailnet.peers, new URL(link.apiUrl).hostname)?.online ??
          false)
        : null,
      reachable,
    };
  }

  /**
   * Calls the Root this machine joined, at the address the link holds. Only a
   * member has one, and the address is never the caller's to choose.
   *
   * Rejects when the Root does not answer. Any answer of its own resolves,
   * whatever its status.
   */
  async requestRoot(
    path: string,
    init: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown } = {},
  ): ReturnType<TailscaleService['requestJson']> {
    const link = this.rootLink.get();

    if (!link) throw new JoinException('not_a_member');

    const response = await this.call(new URL(`${link.apiUrl}${path}`), init);

    // The Root's dashboard saying that nothing answered behind it.
    if (GATEWAY_ERRORS.has(response.status)) {
      throw new JoinException('root_unreachable');
    }

    return response;
  }

  async openRootContent(
    path: string,
    range?: string,
    forwarded: Record<string, string> = {},
  ): Promise<IncomingMessage> {
    const link = this.rootLink.get();
    if (!link) throw new JoinException('not_a_member');
    const url = new URL(`${link.apiUrl}${path}`);
    let tunnel;
    try {
      tunnel = await this.tailscaleService.openTunnel(url);
    } catch {
      throw new JoinException('root_unreachable');
    }

    return new Promise((resolve, reject) => {
      const outgoing = request(
        {
          method: 'GET',
          host: url.hostname,
          path: `${url.pathname}${url.search}`,
          headers: {
            host: url.host,
            ...forwarded,
            ...(range ? { range } : {}),
          },
          createConnection: () => tunnel,
        },
        resolve,
      );
      outgoing.once('error', () =>
        reject(new JoinException('root_unreachable')),
      );
      outgoing.end();
    });
  }

  /**
   * Relays one tus request from this member's local API to its Root. The body
   * stays a stream, so a piece is never accumulated in the member's memory.
   * The tunnel itself identifies this computer to the Root through Tailscale.
   */
  async relayUpload(
    incoming: IncomingMessage,
    outgoing: ServerResponse,
  ): Promise<void> {
    const link = this.rootLink.get();
    if (!link) {
      this.writeRelayProblem(outgoing, 'not_a_member');
      return;
    }

    const url = new URL(`${link.apiUrl}${incoming.url ?? '/uploads'}`);
    let tunnel;
    try {
      tunnel = await this.tailscaleService.openTunnel(url);
    } catch {
      this.writeRelayProblem(outgoing, 'root_unreachable');
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      let answer: IncomingMessage | undefined;
      let requestToRoot: ReturnType<typeof request>;

      const close = (problem?: {
        status: HttpStatus;
        code: 'root_unreachable' | 'root_answer_invalid';
      }) => {
        if (settled) return;
        settled = true;
        requestToRoot.destroy();
        answer?.destroy();
        tunnel.destroy();

        if (
          problem &&
          !outgoing.destroyed &&
          !outgoing.headersSent &&
          !outgoing.writableEnded
        ) {
          outgoing.writeHead(problem.status, {
            'content-type': 'application/json',
          });
          outgoing.end(
            JSON.stringify({ code: problem.code, message: problem.code }),
          );
        } else if (problem && !outgoing.destroyed && !outgoing.writableEnded) {
          outgoing.destroy();
        }
        resolve();
      };
      const unavailable = () =>
        close({
          status: HttpStatus.SERVICE_UNAVAILABLE,
          code: 'root_unreachable',
        });

      requestToRoot = request(
        {
          method: incoming.method,
          host: url.hostname,
          path: `${url.pathname}${url.search}`,
          headers: relayRequestHeaders(incoming.headers, url.host),
          createConnection: () => tunnel,
        },
        (rootAnswer) => {
          answer = rootAnswer;
          const headers = relayResponseHeaders(rootAnswer.headers);
          const location = firstHeader(rootAnswer.headers.location);

          if (location !== undefined) {
            const local = localUploadLocation(location);

            if (local === null) {
              close({
                status: HttpStatus.BAD_GATEWAY,
                code: 'root_answer_invalid',
              });
              return;
            }
            headers.location = local;
          }

          if (outgoing.destroyed || outgoing.writableEnded) {
            close();
            return;
          }
          outgoing.writeHead(
            rootAnswer.statusCode ?? HttpStatus.BAD_GATEWAY,
            headers,
          );
          rootAnswer.once('aborted', unavailable);
          rootAnswer.once('error', unavailable);
          rootAnswer.pipe(outgoing);
        },
      );

      requestToRoot.setTimeout(this.relayTimeouts.bodyIdleMs, unavailable);
      requestToRoot.once('error', unavailable);
      incoming.once('aborted', unavailable);
      incoming.once('error', unavailable);
      incoming.once('end', () => {
        requestToRoot.setTimeout(this.relayTimeouts.answerMs, unavailable);
      });
      // The browser is gone or was answered: there is nobody to tell.
      outgoing.once('error', () => close());
      outgoing.once('close', () => close());
      outgoing.once('finish', () => close());
      incoming.pipe(requestToRoot);
    });
  }

  private writeRelayProblem(
    response: ServerResponse,
    code: 'not_a_member' | 'root_unreachable',
  ): void {
    if (response.headersSent || response.writableEnded) return;
    response.writeHead(HttpStatus.SERVICE_UNAVAILABLE, {
      'content-type': 'application/json',
    });
    response.end(JSON.stringify({ code, message: code }));
  }

  private async readTailnet(): Promise<Tailnet> {
    try {
      return await this.tailscaleService.getTailnet();
    } catch {
      throw new JoinException('tailscale_not_connected');
    }
  }

  /**
   * Finds where the Root's API answers. A Root publishes itself with HTTPS on
   * its Tailscale name, with the API under /api, so that comes first. One that
   * runs outside Docker exposes its ports instead, and people copy the address
   * they open the dashboard with as often as the API's own, so both are tried.
   */
  private async findApi(
    root: TailnetNode,
    typed: URL,
  ): Promise<{ apiUrl: string; info: RemoteInfo }> {
    const host = hostOf(root);
    // A certificate is for a name. A machine without one has nothing to publish.
    const published = root.dnsName ? [`https://${root.dnsName}/api`] : [];
    const direct = typed.port
      ? [`http://${host}:${typed.port}`, `http://${host}:${typed.port}/api`]
      : [`http://${host}:${DASHBOARD_PORT}/api`, `http://${host}:${API_PORT}`];
    const candidates =
      typed.protocol === 'https:'
        ? published
        : // A port typed on purpose means that port.
          typed.port
          ? direct
          : [...published, ...direct];
    let answered = false;

    for (const apiUrl of candidates) {
      try {
        const response = await this.tailscaleService.requestJson(
          new URL(`${apiUrl}/system/info`),
        );

        // A gateway error is the proxy, or the dashboard's nginx, saying that
        // nothing answered behind it.
        if (GATEWAY_ERRORS.has(response.status)) continue;

        const info = remoteInfoSchema.safeParse(response.body);

        answered = true;

        if (response.status === HttpStatus.OK && info.success) {
          return { apiUrl, info: info.data };
        }
      } catch {
        // Nothing listens there: the next address may.
      }
    }

    throw new JoinException(answered ? 'not_a_cubik_root' : 'root_unreachable');
  }

  /** A cubicle without an owner cannot take devices, and a member is not a Root. */
  private async requireConfiguredRoot(apiUrl: string): Promise<void> {
    const response = await this.call(new URL(`${apiUrl}/setup/state`));
    const state = remoteStateSchema.safeParse(response.body);

    if (response.status !== HttpStatus.OK || !state.success) {
      throw new JoinException('not_a_cubik_root');
    }
    if (state.data.role === 'member') {
      throw new JoinException('not_a_cubik_root', 'That machine is a member');
    }
    if (state.data.configuration !== 'ready') {
      throw new JoinException('root_not_configured');
    }
  }

  /** The Root lists this machine among its devices and says what it calls it. */
  private async register(
    apiUrl: string,
    name: string,
    self: TailnetNode,
  ): Promise<string> {
    const response = await this.call(new URL(`${apiUrl}/devices`), {
      method: 'POST',
      body: { kind: 'pc', name, tailnetAddress: hostOf(self) },
    });
    const device = remoteDeviceSchema.safeParse(response.body);

    if (response.status !== HttpStatus.CREATED || !device.success) {
      throw new JoinException(
        'registration_refused',
        `The Root answered ${response.status}: ${JSON.stringify(response.body)}`,
      );
    }

    return device.data.id;
  }

  private async call(
    url: URL,
    init?: { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown },
  ): ReturnType<TailscaleService['requestJson']> {
    try {
      return await this.tailscaleService.requestJson(url, init);
    } catch {
      throw new JoinException('root_unreachable');
    }
  }
}

function parseRootUrl(input: string): URL {
  // An address typed without a scheme is still an address.
  const typed = /^[a-z][a-z0-9+.-]*:\/\//i.test(input)
    ? input
    : `http://${input}`;
  let url: URL;

  try {
    url = new URL(typed);
  } catch {
    throw new JoinException('url_invalid');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new JoinException('url_invalid');
  }
  if (url.username || url.password) throw new JoinException('url_invalid');

  return url;
}

/** The name Tailscale gave the machine, or its address when it has no name. */
function hostOf(node: TailnetNode): string {
  if (node.dnsName) return node.dnsName;

  const address = node.addresses[0] ?? '';

  return address.includes(':') ? `[${address}]` : address;
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function relayRequestHeaders(
  headers: IncomingHttpHeaders,
  host: string,
): IncomingHttpHeaders {
  const connectionHeaders = new Set(
    firstHeader(headers.connection)
      ?.split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean) ?? [],
  );

  return {
    ...Object.fromEntries(
      Object.entries(headers).filter(([name, value]) => {
        const lower = name.toLowerCase();

        return (
          value !== undefined &&
          !HOP_BY_HOP.has(lower) &&
          !connectionHeaders.has(lower) &&
          lower !== 'x-cubik-entry' &&
          lower !== 'forwarded' &&
          lower !== 'x-real-ip' &&
          !lower.startsWith('x-forwarded-') &&
          !lower.startsWith('tailscale-')
        );
      }),
    ),
    host,
  };
}

function relayResponseHeaders(
  headers: IncomingHttpHeaders,
): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name, value]) => value !== undefined && !HOP_BY_HOP.has(name),
    ),
  ) as Record<string, string | string[]>;
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** A relative Location resolves under `/api/uploads` in the local dashboard. */
function localUploadLocation(location: string): string | null {
  try {
    const path = new URL(location, 'http://root.invalid/uploads').pathname;
    const match = /^\/uploads\/([a-f0-9]{32})$/.exec(path);

    return match ? `uploads/${match[1]}` : null;
  } catch {
    return null;
  }
}
