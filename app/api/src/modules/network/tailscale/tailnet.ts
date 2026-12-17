import { z } from 'zod';

const nodeSchema = z.object({
  ID: z.string(),
  HostName: z.string().optional(),
  DNSName: z.string().optional(),
  OS: z.string().optional(),
  TailscaleIPs: z.array(z.string()).nullish(),
  Online: z.boolean().optional(),
  LastSeen: z.string().optional(),
  UserID: z.number().optional(),
});

/** What LocalAPI answers to `status` when peers are asked for. */
export const tailnetStatusSchema = z.object({
  BackendState: z.string(),
  Self: nodeSchema.nullish(),
  Peer: z.record(z.string(), nodeSchema).nullish(),
  User: z
    .record(z.string(), z.object({ LoginName: z.string().optional() }))
    .nullish(),
  CurrentTailnet: z.object({ Name: z.string().optional() }).nullish(),
});

type TailnetStatus = z.infer<typeof tailnetStatusSchema>;

/** One machine of the private network, as Tailscale itself describes it. */
export interface TailnetNode {
  /** Tailscale's own id for the machine. It survives renames and new addresses. */
  nodeId: string;
  machineName: string;
  /** Full MagicDNS name, lower case, without the trailing dot. Empty when it has none. */
  dnsName: string;
  os: string | null;
  addresses: readonly string[];
  online: boolean;
  /** `null` when Tailscale does not say. */
  lastSeenAt: number | null;
  /** The account that signed the machine in. */
  userLogin: string | null;
}

export interface Tailnet {
  /** `false` while this machine is not signed in: the rest is then empty. */
  connected: boolean;
  name: string | null;
  self: TailnetNode | null;
  peers: readonly TailnetNode[];
}

export function readTailnet(status: TailnetStatus): Tailnet {
  const users = status.User ?? {};
  const toNode = (node: z.infer<typeof nodeSchema>): TailnetNode => {
    const lastSeen = node.LastSeen ? Date.parse(node.LastSeen) : NaN;

    return {
      nodeId: node.ID,
      machineName: node.HostName ?? '',
      dnsName: normalizeAddress(node.DNSName ?? ''),
      os: node.OS || null,
      addresses: node.TailscaleIPs ?? [],
      online: node.Online ?? false,
      // Tailscale reports the year 1 for "no value".
      lastSeenAt: lastSeen > 0 ? lastSeen : null,
      userLogin:
        (node.UserID !== undefined && users[String(node.UserID)]?.LoginName) ||
        null,
    };
  };

  const connected = status.BackendState === 'Running';

  return {
    connected,
    name: status.CurrentTailnet?.Name || null,
    self: connected && status.Self ? toNode(status.Self) : null,
    peers: connected ? Object.values(status.Peer ?? {}).map(toNode) : [],
  };
}

/**
 * The machine `address` names, or `undefined`. It may be a tailnet address
 * (100.x), a full MagicDNS name or only its first label, the way people type it.
 */
export function findNode(
  nodes: readonly TailnetNode[],
  address: string,
): TailnetNode | undefined {
  const wanted = normalizeAddress(address);
  if (wanted === '') return undefined;

  return nodes.find(
    (node) =>
      node.addresses.includes(wanted) ||
      node.dnsName === wanted ||
      (node.dnsName !== '' && node.dnsName.split('.')[0] === wanted),
  );
}

function normalizeAddress(address: string): string {
  return address
    .trim()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/\.+$/, '')
    .toLowerCase();
}
