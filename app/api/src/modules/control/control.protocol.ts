import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { HOST_OPERATING_SYSTEMS } from '../../config/initializer/schema/schema-env';
import {
  announcedSpaceSchema,
  FAILURE_KINDS,
  problemCodeSchema,
} from '../deliveries/deliveries.schema';

/**
 * The control channel between a computer and its Root. The computer always
 * opens it, so it needs no open port: a WebSocket to the Root's `/control`.
 *
 * Every message is `{ type, id, data }` and is answered with
 * `{ type: 'ack', id }`, carrying `data` or an `error` with a `code`.
 */
export const CONTROL_PROTOCOL = 1;
/** A ping from the Root this often. Silence for longer means the other side is gone. */
export const HEARTBEAT_MS = 30_000;
/** Control messages are small. A file never travels here. */
export const MAX_MESSAGE_BYTES = 256 * 1024;
/** How long an answer may take before the message counts as lost. */
export const ACK_TIMEOUT_MS = 10_000;

export const envelopeSchema = z.object({
  type: z.string().min(1).max(64),
  id: z.string().min(1).max(64),
  data: z.unknown().optional(),
  error: z
    .object({ code: problemCodeSchema, message: z.string().max(500) })
    .optional(),
});

export type Envelope = z.infer<typeof envelopeSchema>;

/** PC → Root, first thing: who is speaking and what it has. */
export const helloSchema = z.object({
  protocol: z.number().int(),
  os: z.enum(HOST_OPERATING_SYSTEMS),
  spaces: z.array(announcedSpaceSchema).max(100),
});

export type Hello = z.infer<typeof helloSchema>;

/**
 * Root → PC, the answer to `file.failed`. `finished` says the Root gave up on
 * the file, so the PC can drop what arrived of it.
 */
export const fileFailedAckSchema = z.object({ finished: z.boolean() });

/** Root → PC, the answer to `hello`. */
export const helloAckSchema = z.object({
  deviceId: z.uuid(),
  heartbeatMs: z.number().int().positive(),
});

/** PC → Root: kept and checked. */
export const fileStoredSchema = z.object({
  transferId: z.uuid(),
  /** The attempt of the offer this answers. */
  attempt: z.uuid(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  path: z.string().min(1).max(1024),
});

/** Root → PC: remove bytes left by a delivery the sender discarded. */
export const deliveryDiscardSchema = z.object({
  transferId: z.uuid(),
  spaceId: z.string().regex(/^[a-f0-9]{12}$/),
});

export const fileOperationSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('move'),
    spaceId: z.string().regex(/^[a-f0-9]{12}$/),
    path: z.string().min(1).max(4096),
    folder: z.string().max(4096),
    name: z.string().min(1).max(255),
  }),
  z.object({
    action: z.literal('trash'),
    spaceId: z.string().regex(/^[a-f0-9]{12}$/),
    path: z.string().min(1).max(4096),
    key: z.string().regex(/^[a-f0-9]{64}$/),
    deletedAt: z.number().int().positive(),
  }),
  z.object({
    action: z.literal('restore'),
    spaceId: z.string().regex(/^[a-f0-9]{12}$/),
    key: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);

/** PC → Root: it did not work this time, and how to go on. */
export const fileFailedSchema = z.object({
  transferId: z.uuid(),
  attempt: z.uuid(),
  code: problemCodeSchema,
  kind: z.enum(FAILURE_KINDS),
});

/** Why the other side refused a message. `code` is what travels. */
export class ControlError extends Error {
  constructor(
    readonly code: string,
    message: string = code,
  ) {
    super(message);
  }
}

/** What this needs from a socket. The one of `ws` fits. */
export interface ControlSocket {
  readyState: number;
  send(data: string, callback?: (error?: Error) => void): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  on(event: 'message', listener: (data: unknown) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
}

const OPEN = 1;
/** WebSocket close codes. */
export const CLOSE_POLICY = 1008;
export const CLOSE_UNSUPPORTED = 1003;

type Handler = (message: { type: string; data: unknown }) => Promise<unknown>;

/**
 * One side of the control channel over an open socket: sends messages and
 * waits for their `ack`, and answers what arrives with the handler's result,
 * or with its error. A message that is not an envelope ends the connection:
 * the other side is not speaking this protocol.
 */
export class ControlPeer {
  private readonly pending = new Map<
    string,
    {
      resolve: (data: unknown) => void;
      reject: (error: ControlError) => void;
      timer: NodeJS.Timeout;
    }
  >();
  private closed = false;

  constructor(
    readonly socket: ControlSocket,
    private readonly handler: Handler,
    private readonly ackTimeoutMs: number = ACK_TIMEOUT_MS,
  ) {
    socket.on('message', (data) => this.receive(data));
    socket.on('close', () => this.end());
  }

  get open(): boolean {
    return !this.closed && this.socket.readyState === OPEN;
  }

  /** Sends a message. Resolves with what the `ack` carries. */
  request(type: string, data: unknown): Promise<unknown> {
    if (!this.open) return Promise.reject(new ControlError('disconnected'));

    const id = randomUUID();

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new ControlError('ack_timeout'));
      }, this.ackTimeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ type, id, data }), (error) => {
        if (!error) return;

        clearTimeout(timer);
        this.pending.delete(id);
        reject(new ControlError('disconnected'));
      });
    });
  }

  close(code: number, reason: string): void {
    this.socket.close(code, reason);
    this.end();
  }

  private receive(raw: unknown): void {
    let envelope: Envelope;

    try {
      envelope = envelopeSchema.parse(JSON.parse(String(raw)));
    } catch {
      this.close(CLOSE_UNSUPPORTED, 'invalid_message');
      return;
    }

    if (envelope.type === 'ack') {
      const waiting = this.pending.get(envelope.id);

      if (!waiting) return;

      clearTimeout(waiting.timer);
      this.pending.delete(envelope.id);

      if (envelope.error) waiting.reject(new ControlError(envelope.error.code));
      else waiting.resolve(envelope.data);
      return;
    }

    void this.handler({ type: envelope.type, data: envelope.data }).then(
      (data) => this.reply({ type: 'ack', id: envelope.id, data }),
      (error: unknown) => {
        const code =
          error instanceof ControlError ||
          (error instanceof Error &&
            'code' in error &&
            typeof error.code === 'string')
            ? (error as { code: string }).code
            : 'failed';

        this.reply({
          type: 'ack',
          id: envelope.id,
          // Only a code: an error's text may say things about this machine.
          error: {
            code: problemCodeSchema.safeParse(code).success ? code : 'failed',
            message: 'refused',
          },
        });
      },
    );
  }

  private reply(message: Envelope): void {
    if (this.open) this.socket.send(JSON.stringify(message));
  }

  /** Nothing waiting will be answered any more. */
  private end(): void {
    if (this.closed) return;

    this.closed = true;

    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new ControlError('disconnected'));
    }
    this.pending.clear();
  }
}

const INDEX_PATH_MAX_BYTES = 255;
// eslint-disable-next-line no-control-regex
const INDEX_PATH_CONTROL = /[\u0000-\u001f\u007f]/;

export function isIndexPath(path: string): boolean {
  return (
    path.length > 0 &&
    !path.startsWith('/') &&
    !path.includes('\\') &&
    !INDEX_PATH_CONTROL.test(path) &&
    path
      .split('/')
      .every(
        (part) =>
          part !== '' &&
          part !== '.' &&
          part !== '..' &&
          !part.startsWith('.cubik-') &&
          Buffer.byteLength(part) <= INDEX_PATH_MAX_BYTES,
      )
  );
}

export const indexPathSchema = z.string().max(4096).refine(isIndexPath);

/** One regular file as a Space agent sees it. */
export const indexedFileSchema = z.object({
  path: indexPathSchema,
  sizeBytes: z.number().int().nonnegative(),
  modifiedAt: z.number().int().nonnegative(),
});

export type IndexedFile = z.infer<typeof indexedFileSchema>;

export const indexChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), file: indexedFileSchema }),
  z.object({ kind: z.literal('delete'), path: indexPathSchema }),
]);

export type IndexChange = z.infer<typeof indexChangeSchema>;

/** PC → Root: one durable, ordered change set for one Space. */
export const indexDeltaSchema = z.object({
  spaceId: z.string().regex(/^[a-f0-9]{12}$/),
  epoch: z.uuid(),
  cursor: z.number().int().positive(),
  full: z.boolean(),
  complete: z.boolean().default(true),
  changes: z.array(indexChangeSchema).max(50_000),
});

export type IndexDelta = z.infer<typeof indexDeltaSchema>;

/** Root → PC: the last cursor durably applied for this Space. */
export const indexDeltaAckSchema = z.object({
  cursor: z.number().int().nonnegative(),
});

/** Root → PC: send one indexed block back to this Root over HTTP. */
export const filePullSchema = z
  .object({
    pullId: z.uuid(),
    fileId: z.string().min(1).max(4096),
    spaceId: z.string().regex(/^[a-f0-9]{12}$/),
    path: indexPathSchema,
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    size: z.number().int().nonnegative(),
    modifiedAt: z.number().int().nonnegative(),
  })
  .refine((value) => value.end > value.start && value.end <= value.size);

export type FilePullMessage = z.infer<typeof filePullSchema>;

/** Root → PC: generate one image preview and return it over HTTP. */
export const filePreviewSchema = z.object({
  requestId: z.uuid(),
  fileId: z.string().min(1).max(4096),
  spaceId: z.string().regex(/^[a-f0-9]{12}$/),
  path: indexPathSchema,
  variant: z.enum(['thumb', 'medium']),
  size: z.number().int().nonnegative(),
  modifiedAt: z.number().int().nonnegative(),
});

export type FilePreviewMessage = z.infer<typeof filePreviewSchema>;
