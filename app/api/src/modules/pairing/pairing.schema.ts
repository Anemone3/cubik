export interface PairingPayload {
  version: 1;
  cubicleId: string;
  serverId: string;
  name: string;
  /** The Root inside the tailnet: HTTPS on its Tailscale name. Opens the dashboard. */
  baseUrl: string;
  /** Where the API answers. What a client of Cubik calls. */
  apiUrl: string;
}
