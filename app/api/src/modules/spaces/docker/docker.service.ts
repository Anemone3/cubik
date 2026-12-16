import { Injectable } from '@nestjs/common';

import { InitializerConfigService } from '../../../config/initializer/initializer.config';

const REQUEST_TIMEOUT_MS = 15_000;

export class DockerError extends Error {
  constructor(
    /** HTTP status Docker (or the proxy in front of it) answered with. `null` when unreachable. */
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'DockerError';
  }
}

export interface ContainerSummary {
  Names: string[];
}

export interface ContainerDetails {
  State: { Running: boolean; ExitCode: number };
  Config: { Env: string[] | null; Labels: Record<string, string> };
  HostConfig: { Mounts?: { Source: string }[] | null };
  NetworkSettings: {
    Networks: Record<string, { IPAddress: string } | undefined>;
  };
}

/**
 * The few Docker Engine calls a Space needs, and nothing else. It talks to the
 * socket proxy, which refuses every other call and every folder outside the
 * allowed ones.
 *
 * Containers are always addressed by name, never by id: the proxy only lets
 * through names that look like a Space, so this cannot touch anything else
 * running on the machine.
 */
@Injectable()
export class DockerService {
  private readonly baseUrl: string;

  constructor(config: InitializerConfigService) {
    this.baseUrl = config
      .get('DOCKER_API_URL', { infer: true })
      .replace(/\/+$/, '');
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.json('GET', '/version');
      return true;
    } catch {
      return false;
    }
  }

  async createContainer(name: string, spec: object): Promise<void> {
    await this.json(
      'POST',
      `/containers/create?name=${encodeURIComponent(name)}`,
      spec,
    );
  }

  async startContainer(name: string): Promise<void> {
    await this.json('POST', `/containers/${name}/start`);
  }

  async inspectContainer(name: string): Promise<ContainerDetails> {
    return (await this.json(
      'GET',
      `/containers/${name}/json`,
    )) as ContainerDetails;
  }

  /** Stopped containers included: a Space that failed to start still exists. */
  async listContainerNames(labels: readonly string[]): Promise<string[]> {
    const filters = encodeURIComponent(JSON.stringify({ label: labels }));
    const containers = (await this.json(
      'GET',
      `/containers/json?all=1&filters=${filters}`,
    )) as ContainerSummary[];

    // Docker reports names with a leading slash.
    return containers.flatMap((container) =>
      container.Names.slice(0, 1).map((name) => name.replace(/^\//, '')),
    );
  }

  async removeContainer(name: string): Promise<void> {
    await this.json('DELETE', `/containers/${name}?force=1`);
  }

  /** Everything a container that has already stopped printed. */
  async readLogs(name: string): Promise<string> {
    return new Response(await this.followLogs(name)).text();
  }

  /**
   * What the container has printed so far, then whatever it prints next. The
   * stream stays open until the reader cancels it or the container stops.
   */
  async followLogs(name: string): Promise<ReadableStream<Uint8Array>> {
    const response = await this.send(
      'GET',
      `/containers/${name}/logs?follow=1&stdout=1&stderr=1&tail=500`,
    );

    if (!response.body) {
      throw new DockerError(response.status, 'Docker sent no log stream');
    }

    return response.body;
  }

  private async json(
    method: string,
    path: string,
    body?: object,
  ): Promise<unknown> {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const response = await this.send(method, path, body, signal);
    const text = await response.text();

    return text ? (JSON.parse(text) as unknown) : undefined;
  }

  private async send(
    method: string,
    path: string,
    body?: object,
    signal?: AbortSignal,
  ): Promise<Response> {
    let response: Response;

    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (error) {
      throw new DockerError(
        null,
        `Docker is unreachable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (!response.ok) {
      throw new DockerError(
        response.status,
        readMessage(await response.text()),
      );
    }

    return response;
  }
}

/** Docker answers `{"message": "..."}`; the proxy answers plain text. */
function readMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { message?: unknown };

    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // Not JSON: the text itself is the message.
  }

  return text.trim() || 'Docker request failed';
}
