import { WebSocketGateway, type OnGatewayConnection } from '@nestjs/websockets';

import { MAX_MESSAGE_BYTES } from './control.protocol';
import { ControlHub, type HubRequest, type HubSocket } from './control.hub';

/**
 * Where the other computers of the cubicle open their control channel:
 * `/control` (`/api/control` through the dashboard's nginx, which is how
 * Tailscale Serve reaches it). Everything else happens in `ControlHub`.
 */
@WebSocketGateway({ path: '/control', maxPayload: MAX_MESSAGE_BYTES })
export class ControlGateway implements OnGatewayConnection {
  constructor(private readonly hub: ControlHub) {}

  handleConnection(socket: HubSocket, request: HubRequest): void {
    void this.hub.accept(socket, request);
  }
}
