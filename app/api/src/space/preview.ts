import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type PreviewVariant = 'thumb' | 'medium';

export interface GeneratedPreview {
  bytes: Buffer;
  sha256: string;
  width: number;
  height: number;
}

export class PreviewGenerationError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_RSS_BYTES = 512 * 1024 * 1024;
const RSS_CHECK_MS = 100;

/** One isolated Sharp job, bounded by wall clock, V8 heap, and observed RSS. */
export function generatePreview(
  root: string,
  path: string,
  variant: PreviewVariant,
  size: number,
  modifiedAt: number,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  onSpawn?: (pid: number) => void,
  maxRssBytes: number = MAX_RSS_BYTES,
): Promise<GeneratedPreview> {
  return new Promise((resolve, reject) => {
    const worker = fork(
      join(__dirname, 'preview-worker.js'),
      [root, path, variant, String(size), String(modifiedAt)],
      {
        execArgv: ['--max-old-space-size=128'],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        serialization: 'advanced',
      },
    );
    if (worker.pid) onSpawn?.(worker.pid);
    let settled = false;
    const exited = once(worker, 'exit').then(() => undefined);

    const finish = async (
      error: Error | null,
      result?: GeneratedPreview,
    ): Promise<void> => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(memoryTimer);
      worker.removeAllListeners('message');
      worker.removeAllListeners('error');
      if (worker.connected) worker.disconnect();
      if (!worker.killed) worker.kill('SIGKILL');
      await exited;
      if (error) reject(error);
      else resolve(result!);
    };

    const timer = setTimeout(
      () => void finish(new PreviewGenerationError('preview_timeout')),
      timeoutMs,
    );
    timer.unref();
    const memoryTimer = setInterval(() => {
      if (!worker.pid || settled) return;
      void readRss(worker.pid).then((rss) => {
        if (rss > maxRssBytes) {
          void finish(new PreviewGenerationError('preview_memory_exceeded'));
        }
      });
    }, RSS_CHECK_MS);
    memoryTimer.unref();

    worker.once('message', (message: unknown) => {
      if (!message || typeof message !== 'object') {
        void finish(new PreviewGenerationError('preview_failed'));
        return;
      }
      const answer = message as {
        ok?: boolean;
        code?: string;
        bytes?: Buffer;
        width?: number;
        height?: number;
      };
      if (!answer.ok || !Buffer.isBuffer(answer.bytes)) {
        void finish(
          new PreviewGenerationError(answer.code ?? 'preview_failed'),
        );
        return;
      }
      void finish(null, {
        bytes: answer.bytes,
        sha256: createHash('sha256').update(answer.bytes).digest('hex'),
        width: answer.width!,
        height: answer.height!,
      });
    });
    worker.once(
      'error',
      () => void finish(new PreviewGenerationError('preview_failed')),
    );
    worker.once('exit', () => {
      if (!settled) void finish(new PreviewGenerationError('preview_failed'));
    });
  });
}

async function readRss(pid: number): Promise<number> {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
  const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
  return match ? Number(match[1]) * 1024 : 0;
}
