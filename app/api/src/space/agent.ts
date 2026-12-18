import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type { IncomingFiles } from './incoming';
import {
  FileOperationError,
  type SpaceFileOperations,
} from './file-operations';
import type { IndexedFile } from '../modules/control/control.protocol';
import { routeIncoming } from './incoming-routes';
import { RangeReadError, type RangeRead } from './range';
import {
  PreviewGenerationError,
  type GeneratedPreview,
  type PreviewVariant,
} from './preview';

/** What the agent of a Space needs to answer. */
export interface AgentOptions {
  /** The secret the Root presents. Empty means nobody gets in. */
  token: string;
  incoming: IncomingFiles;
  readUsage: () => Promise<unknown>;
  readIndex: () => Promise<IndexedFile[]>;
  readRange?: (input: {
    path: string;
    start: number;
    end: number;
    size: number;
    modifiedAt: number;
  }) => Promise<RangeRead>;
  generatePreview?: (
    path: string,
    variant: PreviewVariant,
    size: number,
    modifiedAt: number,
  ) => Promise<GeneratedPreview>;
  fileOperations?: SpaceFileOperations;
}

/**
 * Whether a request carries the Space's token. Compared in constant time, so
 * the answer says nothing about how much of a guess was right.
 */
export function isAuthorized(token: string, header: string | undefined) {
  const expected = Buffer.from(`Bearer ${token}`);
  const received = Buffer.from(header ?? '');

  return (
    token.length > 0 &&
    received.length === expected.length &&
    timingSafeEqual(received, expected)
  );
}

/**
 * The HTTP side of a Space's agent. Kept apart from the process that starts
 * it, so what runs in the container is what the tests run.
 *
 * Only `/health` answers without the token. Everything that touches the
 * folder comes after the check, and no answer ever carries the token.
 */
export function createAgentHandler({
  token,
  incoming,
  readUsage,
  readIndex,
  readRange,
  generatePreview,
  fileOperations,
}: AgentOptions): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      response.end(JSON.stringify(body));
    };

    // Liveness only: it says nothing about the folder, so it needs no token.
    if (request.url === '/health' && request.method === 'GET') {
      return send(200, { status: 'ok' });
    }
    if (!isAuthorized(token, request.headers.authorization)) {
      return send(401, { code: 'unauthorized', error: 'unauthorized' });
    }
    if (
      request.method === 'POST' &&
      request.url === '/files/operate' &&
      fileOperations
    ) {
      return void readJsonBody(request)
        .then(
          async (input) => {
            const action = input.action;
            if (action === 'move') {
              return fileOperations.move(
                typeof input.path === 'string' ? input.path : '',
                typeof input.folder === 'string' ? input.folder : '',
                typeof input.name === 'string' ? input.name : '',
              );
            }
            if (action === 'trash') {
              return fileOperations.trash(
                typeof input.path === 'string' ? input.path : '',
                typeof input.key === 'string' ? input.key : '',
                Number(input.deletedAt),
              );
            }
            if (action === 'restore') {
              return fileOperations.restore(
                typeof input.key === 'string' ? input.key : '',
              );
            }
            throw new FileOperationError('operation_invalid');
          },
          () => Promise.reject(new FileOperationError('operation_invalid')),
        )
        .then(
          (result) => send(200, result),
          (error: unknown) => {
            const code =
              error instanceof FileOperationError
                ? error.code
                : 'operation_failed';
            send(
              code === 'file_not_found' || code === 'trash_not_found'
                ? 404
                : code === 'name_taken' ||
                    code === 'trash_conflict' ||
                    code === 'file_changed'
                  ? 409
                  : code === 'move_unsupported'
                    ? 501
                    : 400,
              { code, error: 'refused' },
            );
          },
        );
    }
    // Files the Root delivers into this Space. See space/incoming.ts.
    if (routeIncoming(request, response, incoming)) return;
    if (
      request.method === 'GET' &&
      request.url?.startsWith('/content?') &&
      readRange
    ) {
      const url = new URL(request.url, 'http://space');
      const input = {
        path: url.searchParams.get('path') ?? '',
        start: Number(url.searchParams.get('start')),
        end: Number(url.searchParams.get('end')),
        size: Number(url.searchParams.get('size')),
        modifiedAt: Number(url.searchParams.get('modifiedAt')),
      };
      return void readRange(input).then(
        ({ bytes, sha256 }) => {
          response.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(bytes.length),
            'X-Cubik-Sha256': sha256,
            'Cache-Control': 'no-store',
          });
          response.end(bytes);
        },
        (error: unknown) =>
          send(
            error instanceof RangeReadError && error.code === 'range_invalid'
              ? 416
              : error instanceof RangeReadError &&
                  (error.code === 'path_invalid' ||
                    error.code === 'path_symlink')
                ? 400
                : 409,
            {
              code:
                error instanceof RangeReadError ? error.code : 'read_failed',
              error: 'refused',
            },
          ),
      );
    }
    if (
      request.method === 'GET' &&
      request.url?.startsWith('/preview?') &&
      generatePreview
    ) {
      const url = new URL(request.url, 'http://space');
      const path = url.searchParams.get('path') ?? '';
      const variant = url.searchParams.get('variant');
      const size = Number(url.searchParams.get('size'));
      const modifiedAt = Number(url.searchParams.get('modifiedAt'));
      if (
        (variant !== 'thumb' && variant !== 'medium') ||
        !Number.isSafeInteger(size) ||
        !Number.isSafeInteger(modifiedAt)
      ) {
        return send(400, { code: 'variant_invalid', error: 'refused' });
      }
      return void generatePreview(path, variant, size, modifiedAt).then(
        ({ bytes, sha256, width, height }) => {
          response.writeHead(200, {
            'Content-Type': 'image/webp',
            'Content-Length': String(bytes.length),
            'X-Cubik-Sha256': sha256,
            'X-Cubik-Width': String(width),
            'X-Cubik-Height': String(height),
            'Cache-Control': 'no-store',
          });
          response.end(bytes);
        },
        (error: unknown) => {
          const code =
            error instanceof PreviewGenerationError
              ? error.code
              : 'preview_failed';
          send(
            code === 'preview_timeout'
              ? 504
              : code === 'preview_input_too_large' ||
                  code === 'preview_pixels_exceeded'
                ? 413
                : code === 'not_an_image'
                  ? 415
                  : 400,
            { code, error: 'refused' },
          );
        },
      );
    }
    if (request.method !== 'GET') {
      return send(405, { code: 'method', error: 'method' });
    }
    if (request.url === '/usage') {
      return void readUsage().then(
        (current) => send(200, current),
        () => send(500, { code: 'usage', error: 'usage' }),
      );
    }
    if (request.url === '/index') {
      return void readIndex().then(
        (files) => send(200, { files }),
        () => send(500, { code: 'index', error: 'index' }),
      );
    }

    return send(404, { code: 'not_found', error: 'not_found' });
  };
}

async function readJsonBody(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request) {
    text += String(chunk);
    if (text.length > 16_384) throw new Error('body_too_large');
  }
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('body_invalid');
  }
  return value as Record<string, unknown>;
}
