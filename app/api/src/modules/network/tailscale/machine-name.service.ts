import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

import { readFile, rename, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

import { InitializerConfigService } from '../../../config/initializer/initializer.config';
import type { Caller } from '../caller.service';
import {
  MACHINE_NAME_PATTERN,
  type MachineName,
  type MachineNameProblem,
} from './machine-name';
import { TailscaleService } from './tailscale.service';

const POLL_MS = 250;

const STATUS_BY_PROBLEM: Record<MachineNameProblem, HttpStatus> = {
  not_editable: HttpStatus.CONFLICT,
  local_only: HttpStatus.FORBIDDEN,
  name_not_applied: HttpStatus.GATEWAY_TIMEOUT,
};

/** The UI words the failure from `code`; `message` is for whoever debugs it. */
export class MachineNameException extends HttpException {
  constructor(
    readonly code: MachineNameProblem,
    message: string = code,
  ) {
    super({ code, message }, STATUS_BY_PROBLEM[code]);
  }
}

/**
 * How this machine is called in the tailnet, and the way to change it.
 *
 * The Root may read Tailscale but not change it: with that power, a flaw in
 * the Root would be a flaw in the private network. So the name travels as a
 * request. The Root writes it to a file, and the Tailscale container, which
 * accepts nothing else from it, reads the file and applies it.
 */
@Injectable()
export class MachineNameService {
  private readonly file: string;
  private readonly applyTimeoutMs: number;

  constructor(
    config: InitializerConfigService,
    private readonly tailscaleService: TailscaleService,
  ) {
    this.file = config.get('TAILSCALE_NAME_FILE', { infer: true });
    // The other side looks at the file every couple of seconds, and before
    // the sign-in it starts Tailscale again to take the name.
    this.applyTimeoutMs =
      4 * config.get('TAILSCALE_TIMEOUT_MS', { infer: true });
  }

  async get(): Promise<MachineName> {
    const [name, dnsName, chosen] = await Promise.all([
      this.readName(),
      this.readDnsName(),
      this.wasChosen(),
    ]);

    return { name, dnsName, editable: this.file !== '', chosen };
  }

  /** Resolves once Tailscale has the name. `name` is already a valid one. */
  async set(name: string, caller: Caller): Promise<MachineName> {
    // The name is part of the address the others reach this machine by, so it
    // is not something another machine of the tailnet gets to change.
    if (caller.via !== 'local') throw new MachineNameException('local_only');
    if (!this.file) throw new MachineNameException('not_editable');

    // Whole or not at all: the other side may read it at any moment.
    const draft = `${this.file}.tmp`;

    await writeFile(draft, `${name}\n`);
    await rename(draft, this.file);

    const deadline = Date.now() + this.applyTimeoutMs;

    while ((await this.readName()) !== name) {
      if (Date.now() >= deadline) {
        throw new MachineNameException('name_not_applied');
      }

      await sleep(POLL_MS);
    }

    return this.get();
  }

  private readName(): Promise<string | null> {
    return this.tailscaleService.getHostname().catch(() => null);
  }

  /** The file is there once a name was asked for from the dashboard. */
  private async wasChosen(): Promise<boolean> {
    if (!this.file) return false;

    try {
      return MACHINE_NAME_PATTERN.test(
        (await readFile(this.file, 'utf8')).trim(),
      );
    } catch {
      return false;
    }
  }

  private async readDnsName(): Promise<string | null> {
    try {
      const status = await this.tailscaleService.getStatus();
      const dnsName = status.Self?.DNSName?.trim()
        .replace(/\.+$/, '')
        .toLowerCase();

      return (status.BackendState === 'Running' && dnsName) || null;
    } catch {
      return null;
    }
  }
}
