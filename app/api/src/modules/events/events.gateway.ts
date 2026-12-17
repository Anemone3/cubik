import type { OnModuleDestroy } from '@nestjs/common';
import {
  WebSocketGateway,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
} from '@nestjs/websockets';

import { EventsService } from './events.service';

/** What this needs from a socket. The one of `ws` fits. */
export interface EventsClient {
  readyState: number;
  send(data: string): void;
  ping(): void;
  terminate(): void;
  close(code?: number, reason?: string): void;
  on(event: 'pong', listener: () => void): unknown;
}

/** What this needs from the request that opened the socket. */
export interface EventsRequest {
  headers: { origin?: string; host?: string };
}

const OPEN = 1;
const POLICY_VIOLATION = 1008;
// Under the minute a proxy waits before closing a connection that says nothing.
const HEARTBEAT_MS = 25_000;

/**
 * The live channel of the dashboard: connection states and notices of change,
 * from the Root to whoever is looking. It only speaks. Whatever changes
 * something stays a call over HTTP.
 */
@WebSocketGateway({ path: '/events' })
export class EventsGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  private readonly clients = new Map<
    EventsClient,
    { alive: boolean; unsubscribe: () => void }
  >();
  private heartbeat: NodeJS.Timeout | undefined;

  constructor(private readonly events: EventsService) {}

  handleConnection(client: EventsClient, request: EventsRequest): void {
    if (!isSameOrigin(request.headers.origin, request.headers.host)) {
      client.close(POLICY_VIOLATION, 'origin');
      return;
    }

    const entry = { alive: true, unsubscribe: () => {} };

    // Before subscribing: the states known so far are sent right then.
    this.clients.set(client, entry);
    client.on('pong', () => {
      entry.alive = true;
    });
    entry.unsubscribe = this.events.subscribe((event) => {
      if (client.readyState === OPEN) client.send(JSON.stringify(event));
    });

    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_MS);
      this.heartbeat.unref();
    }
  }

  handleDisconnect(client: EventsClient): void {
    this.clients.get(client)?.unsubscribe();
    this.clients.delete(client);

    if (this.clients.size === 0) this.stopHeartbeat();
  }

  onModuleDestroy(): void {
    this.stopHeartbeat();

    for (const client of this.clients.keys()) {
      this.handleDisconnect(client);
      client.terminate();
    }
  }

  /**
   * Keeps the connection from looking idle, and lets go of a client that did
   * not answer the previous beat: its browser is gone without saying so.
   */
  private beat(): void {
    for (const [client, entry] of this.clients) {
      if (!entry.alive) {
        this.handleDisconnect(client);
        client.terminate();
        continue;
      }

      entry.alive = false;
      client.ping();
    }
  }

  private stopHeartbeat(): void {
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
  }
}

/**
 * A browser lets any page open a socket to any address, and says which page
 * it was in `Origin`. Only the dashboard itself may listen: the page must come
 * from the host it is calling. A client that is not a browser sends no Origin.
 */
export function isSameOrigin(
  origin: string | undefined,
  host: string | undefined,
): boolean {
  if (!origin) return true;

  try {
    return new URL(origin).hostname === new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
}
