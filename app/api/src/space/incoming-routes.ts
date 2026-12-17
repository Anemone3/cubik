import type { IncomingMessage, ServerResponse } from 'node:http';

import { IncomingError, type IncomingFiles } from './incoming';

const ROUTE = /^\/incoming\/([^/?]+)(\/commit)?$/;
/** A commit only says where the file goes and what it is. */
const MAX_JSON_BYTES = 4096;

/**
 * The agent's side of a delivery, over HTTP. Only the machine's own Cubik
 * calls it, with the Space's token, which is checked before this runs.
 *
 * - `GET /incoming/:id?path&sha256&size`: stored already, or from which byte
 * - `PUT /incoming/:id` with `X-Cubik-Offset` and `X-Cubik-Size`: the next bytes
 * - `POST /incoming/:id/commit` with `{ path, sha256, size }`: give it its name
 * - `DELETE /incoming/:id`: drop what arrived, the delivery will not go on
 *
 * Answers `false` when the request is not one of these.
 */
export function routeIncoming(
  request: IncomingMessage,
  response: ServerResponse,
  incoming: IncomingFiles,
): boolean {
  const url = new URL(request.url ?? '/', 'http://space');
  const match = ROUTE.exec(url.pathname);

  if (!match) return false;

  // Never decoded: a transfer id is plain hex and dashes, and anything else is
  // refused by `IncomingFiles` as it arrived.
  const id = match[1];
  const commit = match[2] !== undefined;
  const answer = (work: Promise<unknown>) =>
    void work.then(
      (body) => send(response, 200, body),
      (error: unknown) => {
        // An aborted upload leaves nobody to answer.
        if (response.destroyed) return;
        if (error instanceof IncomingError) {
          send(response, error.status, {
            code: error.code,
            message: error.code,
            ...(error.offset === undefined ? {} : { offset: error.offset }),
          });
          return;
        }
        send(response, 500, { code: 'incoming_failed', message: 'failed' });
      },
    );

  if (!commit && request.method === 'GET') {
    answer(
      incoming.status(id, {
        path: url.searchParams.get('path') ?? '',
        sha256: url.searchParams.get('sha256') ?? '',
        size: toSize(url.searchParams.get('size')),
      }),
    );
    return true;
  }
  if (!commit && request.method === 'PUT') {
    answer(
      incoming
        .append(
          id,
          toSize(header(request, 'x-cubik-offset')),
          toSize(header(request, 'x-cubik-size')),
          request,
        )
        .then((offset) => ({ offset })),
    );
    return true;
  }
  if (!commit && request.method === 'DELETE') {
    answer(incoming.discard(id).then(() => ({})));
    return true;
  }
  if (commit && request.method === 'POST') {
    answer(
      readJson(request).then((body) =>
        incoming.commit(id, {
          path: typeof body.path === 'string' ? body.path : '',
          sha256: typeof body.sha256 === 'string' ? body.sha256 : '',
          size: toSize(body.size),
        }),
      ),
    );
    return true;
  }

  send(response, 405, { code: 'method', message: 'method' });
  return true;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  if (response.headersSent) {
    response.end();
    return;
  }

  response.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name];

  return Array.isArray(value) ? value[0] : value;
}

/** A whole number of bytes, or `-1`, which every check refuses. */
function toSize(value: unknown): number {
  const text = typeof value === 'number' ? String(value) : value;

  return typeof text === 'string' && /^\d{1,16}$/.test(text)
    ? Number(text)
    : -1;
}

async function readJson(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  let text = '';

  for await (const chunk of request) {
    text += String(chunk);

    if (text.length > MAX_JSON_BYTES) {
      throw new IncomingError('path_invalid');
    }
  }

  try {
    const body: unknown = JSON.parse(text);

    return typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
