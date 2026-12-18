import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import { DevicesService } from '../devices/devices.service';
import { JoinService } from '../setup/join.service';
import { SetupService } from '../setup/setup.service';
import { RootSpacesService } from '../spaces/root-spaces.service';
import { SpacesService } from '../spaces/spaces.service';
import { SystemService } from '../system/system.service';
import type { ChangedResource, StateEvent } from './events.schema';
import { EventsService } from './events.service';

/**
 * Notices what changes on its own and says so: Tailscale, Docker and the Root
 * of a member do not announce anything, so somebody has to look. It looks once
 * for everybody, only while somebody listens, and speaks only on a change.
 */
@Injectable()
export class EventsWatcher implements OnModuleInit, OnModuleDestroy {
  /**
   * How long to rest between two looks. What depends on another machine goes
   * apart: a Root that is off takes seconds to give up on, and that wait must
   * not hold back what this machine says about itself.
   */
  intervals = { local: 3_000, root: 5_000 };

  private readonly logger = new Logger(EventsWatcher.name);
  /** What each thing looked like the last time. Empty while nobody listens. */
  private readonly seen = new Map<string, string>();
  /** Changes on every start, so a loop of an earlier one knows it is over. */
  private run: object | null = null;

  constructor(
    private readonly events: EventsService,
    private readonly systemService: SystemService,
    private readonly setupService: SetupService,
    private readonly spacesService: SpacesService,
    private readonly devicesService: DevicesService,
    private readonly joinService: JoinService,
    private readonly rootSpacesService: RootSpacesService,
  ) {}

  onModuleInit(): void {
    this.events.onDemand((active) => (active ? this.start() : this.stop()));
  }

  onModuleDestroy(): void {
    this.stop();
  }

  private start(): void {
    const run = (this.run = {});

    this.seen.clear();
    void this.repeat(run, this.intervals.local, () => this.lookAtThisMachine());
    void this.repeat(run, this.intervals.root, () => this.lookAtTheRoot());
  }

  private stop(): void {
    this.run = null;
  }

  private async repeat(
    run: object,
    intervalMs: number,
    look: () => Promise<void>,
  ): Promise<void> {
    while (this.run === run) {
      try {
        await look();
      } catch (error) {
        // One look that fails must not end the watch.
        this.logger.warn(
          error instanceof Error ? error.message : String(error),
        );
      }

      await new Promise<void>((resolve) => {
        setTimeout(resolve, intervalMs).unref();
      });
    }
  }

  private async lookAtThisMachine(): Promise<void> {
    const status = await this.systemService.getStatus();

    this.state({
      type: 'system.status',
      data: { tailscale: status.tailscale, tailnetHttps: status.tailnetHttps },
    });

    await this.notice('system', () => this.systemService.getReadiness());
    await this.notice('setup', () => this.setupService.getState());
    await this.notice('spaces', () => this.spacesService.list());

    // Only a Root keeps devices. Which of them are connected is Tailscale's
    // to say, so the list changes without anybody touching it.
    if (this.setupService.getState().role === 'root') {
      await this.notice('devices', () => this.devicesService.list());
    }
  }

  private async lookAtTheRoot(): Promise<void> {
    if (this.setupService.getState().role !== 'member') return;

    this.state({ type: 'root.link', data: await this.joinService.getLink() });

    await this.notice('root-spaces', () => this.rootSpacesService.list());
    await this.notice('files', async () => {
      const response = await this.joinService.requestRoot('/files/revision');

      return response.body;
    });
    await this.notice('deliveries', async () => {
      const response = await this.joinService.requestRoot(
        '/deliveries/revision',
      );

      return response.body;
    });
  }

  /** A state is said the first time it is known and each time it differs. */
  private state(event: StateEvent): void {
    if (this.remember(event.type, event.data) !== 'same') {
      this.events.publish(event);
    }
  }

  /**
   * A change is said only once there is something to compare with: whoever
   * just arrived read it for itself. Failing to read counts as what it looks
   * like, so "it stopped answering" and "it answers again" are changes too.
   */
  private async notice(
    resource: ChangedResource,
    read: () => unknown,
  ): Promise<void> {
    let value: unknown;

    try {
      value = await read();
    } catch (error) {
      value = {
        failed: error instanceof Error ? error.message : String(error),
      };
    }

    if (this.remember(resource, value) === 'changed') {
      this.events.publish({ type: `${resource}.changed` });
    }
  }

  private remember(key: string, value: unknown): 'first' | 'same' | 'changed' {
    const next = JSON.stringify(value);
    const previous = this.seen.get(key);

    this.seen.set(key, next);

    if (previous === undefined) return 'first';

    return previous === next ? 'same' : 'changed';
  }
}
