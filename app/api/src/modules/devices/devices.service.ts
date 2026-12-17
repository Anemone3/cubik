import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';

import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';

import type { Database } from '../../db/database';
import { deviceEndpoints, devices, networkSettings } from '../../db/schema';
import type { Caller } from '../network/caller.service';
import {
  findNode,
  type Tailnet,
  type TailnetNode,
} from '../network/tailscale/tailnet';
import { TailscaleService } from '../network/tailscale/tailscale.service';
import { SetupService } from '../setup/setup.service';
import {
  ROOT_DEVICE_KIND,
  type Device,
  type DeviceProblem,
  type RegisterDevice,
} from './devices.schema';

const NETWORK_PROVIDER = 'tailscale';

const STATUS_BY_PROBLEM: Partial<Record<DeviceProblem, HttpStatus>> = {
  not_a_root: HttpStatus.CONFLICT,
  tailscale_not_connected: HttpStatus.SERVICE_UNAVAILABLE,
  device_not_in_tailnet: HttpStatus.NOT_FOUND,
  device_not_found: HttpStatus.NOT_FOUND,
};

/** The UI words the failure from `code`; `message` is for whoever debugs it. */
export class DeviceException extends HttpException {
  constructor(
    readonly code: DeviceProblem,
    message: string = code,
  ) {
    super({ code, message }, STATUS_BY_PROBLEM[code] ?? HttpStatus.BAD_REQUEST);
  }
}

/**
 * The phones and computers of the cubicle. The Root keeps who they are;
 * Tailscale says which of them are connected, so that part is never stored.
 */
@Injectable()
export class DevicesService {
  private readonly removedListeners = new Set<(deviceId: string) => void>();

  onRemoved(listener: (deviceId: string) => void): void {
    this.removedListeners.add(listener);
  }

  constructor(
    @InjectDrizzle() private readonly database: Database,
    private readonly setupService: SetupService,
    private readonly tailscaleService: TailscaleService,
  ) {}

  async list(): Promise<Device[]> {
    const rows = this.database
      .select({ device: devices, endpoint: deviceEndpoints })
      .from(devices)
      .leftJoin(deviceEndpoints, eq(deviceEndpoints.deviceId, devices.id))
      // The Root has a row of its own, as the sender of what is uploaded at
      // the machine. It is not one of the devices it lists.
      .where(and(isNull(devices.revokedAt), ne(devices.kind, ROOT_DEVICE_KIND)))
      .orderBy(asc(devices.createdAt), asc(devices.id))
      .all();

    // Listing must work with Tailscale down: who the devices are is still known.
    const tailnet = await this.tailscaleService.getTailnet().catch(() => null);
    const seen = new Set<string>();

    return rows.flatMap(({ device, endpoint }) => {
      if (seen.has(device.id)) return [];
      seen.add(device.id);

      const node = tailnet?.peers.find(
        (peer) => peer.nodeId === endpoint?.externalNodeId,
      );

      return [
        {
          id: device.id,
          kind: device.kind,
          name: device.name,
          createdAt: device.createdAt,
          online: tailnet?.connected ? (node?.online ?? false) : null,
          lastSeenAt: node?.lastSeenAt ?? device.lastSeenAt,
          os: node?.os ?? null,
          tailnetName: node?.dnsName || null,
          address: node?.addresses[0] ?? endpoint?.address ?? null,
          userLogin: node?.userLogin ?? null,
        },
      ];
    });
  }

  /**
   * Adds a device to the cubicle, or refreshes it when the same machine asks
   * again: a device is the machine Tailscale knows, not the name it was given.
   *
   * Which machine it is depends on how the call arrived. Through Tailscale it
   * is the caller itself, by the address Tailscale reports. At the machine it
   * is the one named in `tailnetAddress`, which is how the owner adds a device
   * by hand.
   */
  async register(input: RegisterDevice, caller: Caller): Promise<Device> {
    const ownerId = this.setupService.getOwnerId();

    if (!ownerId) throw new DeviceException('not_a_root');

    const address =
      caller.via === 'tailnet' ? caller.address : input.tailnetAddress;

    if (!address) {
      throw new DeviceException(
        caller.via === 'tailnet'
          ? 'device_not_in_tailnet'
          : 'tailnet_address_required',
      );
    }

    const tailnet = await this.readTailnet();
    const self = tailnet.self;

    if (!tailnet.connected || !self) {
      throw new DeviceException('tailscale_not_connected');
    }
    if (findNode([self], address)) {
      throw new DeviceException('device_is_this_root');
    }

    const node = findNode(tailnet.peers, address);

    if (!node) throw new DeviceException('device_not_in_tailnet');

    const id = this.save(
      ownerId,
      input,
      node,
      this.ensureNetwork(tailnet, self),
    );
    const device = (await this.list()).find((entry) => entry.id === id);

    if (!device) throw new DeviceException('device_not_found');

    return device;
  }

  /** Takes the device off the list. It can ask to be added again. */
  remove(id: string): void {
    const result = this.database
      .update(devices)
      .set({ revokedAt: Date.now() })
      .where(and(eq(devices.id, id), isNull(devices.revokedAt)))
      .run();

    if (result.changes === 0) throw new DeviceException('device_not_found');

    for (const listener of this.removedListeners) listener(id);
  }

  private async readTailnet(): Promise<Tailnet> {
    try {
      return await this.tailscaleService.getTailnet();
    } catch {
      throw new DeviceException('tailscale_not_connected');
    }
  }

  /** Returns the id of the device, new or already known. */
  private save(
    ownerId: string,
    input: RegisterDevice,
    node: TailnetNode,
    networkId: number,
  ): string {
    const now = Date.now();
    const address = node.addresses[0] ?? node.dnsName;

    return this.database.transaction((transaction) => {
      const known = transaction
        .select({ id: devices.id, endpointId: deviceEndpoints.id })
        .from(deviceEndpoints)
        .innerJoin(devices, eq(devices.id, deviceEndpoints.deviceId))
        .where(
          and(
            eq(deviceEndpoints.networkId, networkId),
            eq(deviceEndpoints.externalNodeId, node.nodeId),
            isNull(devices.revokedAt),
          ),
        )
        .get();

      if (known) {
        transaction
          .update(devices)
          .set({ kind: input.kind, name: input.name, lastSeenAt: now })
          .where(eq(devices.id, known.id))
          .run();
        transaction
          .update(deviceEndpoints)
          .set({ address, lastSeenAt: now })
          .where(eq(deviceEndpoints.id, known.endpointId))
          .run();

        return known.id;
      }

      const id = randomUUID();

      transaction
        .insert(devices)
        .values({
          id,
          userId: ownerId,
          kind: input.kind,
          name: input.name,
          createdAt: now,
          lastSeenAt: now,
        })
        .run();
      transaction
        .insert(deviceEndpoints)
        .values({
          deviceId: id,
          networkId,
          address,
          externalNodeId: node.nodeId,
          lastSeenAt: now,
        })
        .run();

      return id;
    });
  }

  /** The row that stands for this tailnet. Created the first time it is needed. */
  private ensureNetwork(tailnet: Tailnet, self: TailnetNode): number {
    const scope = tailnet.name ?? 'default';
    const existing = this.database
      .select({ id: networkSettings.id })
      .from(networkSettings)
      .where(
        and(
          eq(networkSettings.provider, NETWORK_PROVIDER),
          eq(networkSettings.scope, scope),
        ),
      )
      .get();

    if (existing) return existing.id;

    return this.database
      .insert(networkSettings)
      .values({
        provider: NETWORK_PROVIDER,
        scope,
        baseUrl: `https://${self.dnsName || self.addresses[0]}/`,
      })
      .returning({ id: networkSettings.id })
      .get().id;
  }
}
