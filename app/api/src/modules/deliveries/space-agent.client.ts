import { request, type IncomingMessage } from 'node:http';
import type { Readable } from 'node:stream';

import { z } from 'zod';

import {
  indexedFileSchema,
  type IndexedFile,
} from '../control/control.protocol';
import { DeliveryError, type FailureKind } from './deliveries.schema';

/** Where a Space's agent answers on this machine, and the secret it asks for. */
export interface SpaceAgent {
  /** `http://<address>:7000`, on the Spaces' own Docker network. */
  url: string;
  token: string;
}

/** A file as the Space is told to keep it. */
export interface IncomingOffer {
  path: string;
  sha256: string;
  size: number;
}

export type IncomingStatus =
  { state: 'stored'; path: string } | { state: 'partial'; offset: number };

export type FileAgentOperation =
  | { action: 'move'; path: string; folder: string; name: string }
  | { action: 'trash'; path: string; key: string; deletedAt: number }
  | { action: 'restore'; key: string };

export interface FileAgentResult {
  path: string;
  sizeBytes: number;
  modifiedAt: number;
  deletedAt?: number;
}

/** The Space's side of a delivery, whatever stands behind it. */
export interface IncomingTarget {
  status(id: string, offer: IncomingOffer): Promise<IncomingStatus>;
  append(
    id: string,
    offset: number,
    size: number,
    body: Readable,
  ): Promise<number>;
  commit(id: string, offer: IncomingOffer): Promise<{ path: string }>;
  /** Drops what arrived of a delivery that will not go on. */
  discard(id: string): Promise<void>;
}

/** How long a Space may stay silent in the middle of a delivery. */
const IDLE_MS = 60_000;
const MAX_ANSWER_BYTES = 16_384;
const MAX_INDEX_ANSWER_BYTES = 64 * 1024 * 1024;

/**
 * What the Space's answer means for trying again. A Space that refuses where
 * the file would go will refuse it again; bytes that went wrong on the way
 * are sent once more.
 */
const KIND_BY_CODE: Record<string, FailureKind> = {
  path_invalid: 'permanent',
  path_symlink: 'permanent',
  path_not_folder: 'permanent',
  name_taken: 'permanent',
  transfer_invalid: 'permanent',
  checksum_invalid: 'permanent',
  size_invalid: 'permanent',
};

/**
 * Talks to the agent of a Space on this machine, which is the one that
 * writes into its folder (see `space/incoming.ts`). The token travels only
 * in the request to it, and never in an error.
 */
export class SpaceAgentClient implements IncomingTarget {
  constructor(private readonly agent: SpaceAgent) {}

  async status(id: string, offer: IncomingOffer): Promise<IncomingStatus> {
    const query = new URLSearchParams({
      path: offer.path,
      sha256: offer.sha256,
      size: String(offer.size),
    });
    const body = await this.call('GET', `/incoming/${id}?${query}`);

    if (body.state === 'stored' && typeof body.path === 'string') {
      return { state: 'stored', path: body.path };
    }
    if (body.state === 'partial' && Number.isSafeInteger(body.offset)) {
      return { state: 'partial', offset: body.offset as number };
    }

    throw new DeliveryError('space_answer_invalid', 'retry');
  }

  async listIndex(): Promise<IndexedFile[]> {
    const body = await this.call('GET', '/index', {
      maxAnswerBytes: MAX_INDEX_ANSWER_BYTES,
    });
    const parsed = z.array(indexedFileSchema).safeParse(body.files);

    if (!parsed.success) {
      throw new DeliveryError('space_answer_invalid', 'retry');
    }

    return parsed.data;
  }

  async append(
    id: string,
    offset: number,
    size: number,
    source: Readable,
  ): Promise<number> {
    const body = await this.call('PUT', `/incoming/${id}`, {
      headers: {
        'content-type': 'application/octet-stream',
        'x-cubik-offset': String(offset),
        'x-cubik-size': String(size),
      },
      source,
    });

    if (!Number.isSafeInteger(body.offset)) {
      throw new DeliveryError('space_answer_invalid', 'retry');
    }

    return body.offset as number;
  }

  async commit(id: string, offer: IncomingOffer): Promise<{ path: string }> {
    const body = await this.call('POST', `/incoming/${id}/commit`, {
      headers: { 'content-type': 'application/json' },
      json: offer,
    });

    if (typeof body.path !== 'string') {
      throw new DeliveryError('space_answer_invalid', 'retry');
    }

    return { path: body.path };
  }

  async discard(id: string): Promise<void> {
    await this.call('DELETE', `/incoming/${id}`);
  }

  async operate(operation: FileAgentOperation): Promise<FileAgentResult> {
    const body = await this.call('POST', '/files/operate', {
      headers: { 'content-type': 'application/json' },
      json: operation,
    });
    if (
      typeof body.path !== 'string' ||
      !Number.isSafeInteger(body.sizeBytes) ||
      !Number.isSafeInteger(body.modifiedAt)
    ) {
      throw new DeliveryError('space_answer_invalid', 'retry');
    }
    return {
      path: body.path,
      sizeBytes: body.sizeBytes as number,
      modifiedAt: body.modifiedAt as number,
      ...(Number.isSafeInteger(body.deletedAt)
        ? { deletedAt: body.deletedAt as number }
        : {}),
    };
  }

  async readRange(input: {
    path: string;
    start: number;
    end: number;
    size: number;
    modifiedAt: number;
  }): Promise<{ stream: IncomingMessage; sha256: string }> {
    const query = new URLSearchParams({
      path: input.path,
      start: String(input.start),
      end: String(input.end),
      size: String(input.size),
      modifiedAt: String(input.modifiedAt),
    });

    return new Promise((resolve, reject) => {
      const outgoing = request(new URL(`/content?${query}`, this.agent.url), {
        method: 'GET',
        headers: { authorization: `Bearer ${this.agent.token}` },
      });
      outgoing.setTimeout(IDLE_MS, () => outgoing.destroy());
      outgoing.once('response', (response) => {
        const checksum = response.headers['x-cubik-sha256'];
        if (
          response.statusCode !== 200 ||
          typeof checksum !== 'string' ||
          !/^[a-f0-9]{64}$/.test(checksum)
        ) {
          void readAnswer(response).then(
            (body) => reject(answerError(response.statusCode ?? 0, body)),
            () => reject(new DeliveryError('space_answer_invalid', 'retry')),
          );
          return;
        }
        resolve({ stream: response, sha256: checksum });
      });
      outgoing.once('error', () =>
        reject(new DeliveryError('space_unreachable', 'waiting')),
      );
      outgoing.end();
    });
  }

  async generatePreview(input: {
    path: string;
    variant: 'thumb' | 'medium';
    size: number;
    modifiedAt: number;
  }): Promise<{
    stream: IncomingMessage;
    sha256: string;
    width: number;
    height: number;
    size: number;
  }> {
    const query = new URLSearchParams({
      path: input.path,
      variant: input.variant,
      size: String(input.size),
      modifiedAt: String(input.modifiedAt),
    });
    return new Promise((resolve, reject) => {
      const outgoing = request(new URL(`/preview?${query}`, this.agent.url), {
        method: 'GET',
        headers: { authorization: `Bearer ${this.agent.token}` },
      });
      outgoing.setTimeout(IDLE_MS, () => outgoing.destroy());
      outgoing.once('response', (response) => {
        const sha256 = response.headers['x-cubik-sha256'];
        const width = Number(response.headers['x-cubik-width']);
        const height = Number(response.headers['x-cubik-height']);
        const size = Number(response.headers['content-length']);
        if (
          response.statusCode !== 200 ||
          typeof sha256 !== 'string' ||
          !/^[a-f0-9]{64}$/.test(sha256) ||
          !Number.isSafeInteger(width) ||
          width <= 0 ||
          !Number.isSafeInteger(height) ||
          height <= 0 ||
          !Number.isSafeInteger(size) ||
          size < 0
        ) {
          void readAnswer(response).then(
            (body) => reject(answerError(response.statusCode ?? 0, body)),
            () => reject(new DeliveryError('space_answer_invalid', 'retry')),
          );
          return;
        }
        resolve({ stream: response, sha256, width, height, size });
      });
      outgoing.once('error', () =>
        reject(new DeliveryError('space_unreachable', 'waiting')),
      );
      outgoing.end();
    });
  }

  /**
   * One request to the agent. Resolves with its JSON when it says 200,
   * throws a `DeliveryError` with its `code` otherwise. A Space that does
   * not answer is one that is not there yet.
   */
  private call(
    method: 'GET' | 'PUT' | 'POST' | 'DELETE',
    path: string,
    {
      headers = {},
      json,
      source,
      maxAnswerBytes = MAX_ANSWER_BYTES,
    }: {
      headers?: Record<string, string>;
      json?: unknown;
      source?: Readable;
      maxAnswerBytes?: number;
    } = {},
  ): Promise<Record<string, unknown>> {
    const payload = json === undefined ? undefined : JSON.stringify(json);

    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (error: Error | null, body?: Record<string, unknown>) => {
        if (settled) return;
        settled = true;
        if (error) reject(error);
        else resolve(body ?? {});
      };
      const outgoing = request(new URL(path, this.agent.url), {
        method,
        headers: {
          ...headers,
          authorization: `Bearer ${this.agent.token}`,
          ...(payload === undefined
            ? {}
            : { 'content-length': Buffer.byteLength(payload) }),
        },
      });

      outgoing.setTimeout(IDLE_MS, () =>
        outgoing.destroy(new Error('The Space went quiet')),
      );
      outgoing.once('response', (response) => {
        void readAnswer(response, maxAnswerBytes).then(
          (body) => {
            // An early refusal: the rest of the file is not wanted.
            if (response.statusCode !== 200 && source) {
              source.unpipe(outgoing);
              source.destroy();
              outgoing.destroy();
            }
            settle(
              response.statusCode === 200
                ? null
                : answerError(response.statusCode ?? 0, body),
              body,
            );
          },
          () => settle(new DeliveryError('space_answer_invalid', 'retry')),
        );
      });
      outgoing.once('error', (error: NodeJS.ErrnoException) => {
        source?.destroy();
        settle(
          source && error.code !== 'ECONNREFUSED'
            ? // Cut in the middle: what arrived stays, the rest comes later.
              new DeliveryError('transfer_interrupted', 'retry')
            : new DeliveryError('space_unreachable', 'waiting'),
        );
      });

      if (!source) {
        outgoing.end(payload);
        return;
      }

      source.once('error', () => {
        outgoing.destroy();
        settle(new DeliveryError('transfer_interrupted', 'retry'));
      });
      source.pipe(outgoing);
    });
  }
}

async function readAnswer(
  response: IncomingMessage,
  maxBytes: number = MAX_ANSWER_BYTES,
): Promise<Record<string, unknown>> {
  let text = '';

  for await (const chunk of response) {
    text += String(chunk);
    if (text.length > maxBytes) throw new Error('Answer too large');
  }

  const body: unknown = JSON.parse(text);

  return typeof body === 'object' && body !== null
    ? (body as Record<string, unknown>)
    : {};
}

function answerError(
  status: number,
  body: Record<string, unknown>,
): DeliveryError {
  // An agent from before deliveries answers every one of their routes with a
  // bare 404. Its Space is rebuilt with the current image when the Root
  // starts; until then the file waits, without using up its attempts.
  if (status === 404 && body.code === undefined) {
    return new DeliveryError('space_outdated', 'waiting');
  }

  const code =
    typeof body.code === 'string' && /^[a-z_]{1,64}$/.test(body.code)
      ? body.code
      : 'space_failed';

  return new DeliveryError(code, KIND_BY_CODE[code] ?? 'retry');
}
