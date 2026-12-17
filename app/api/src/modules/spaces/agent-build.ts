import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';

/** What a Space's container runs. Root and Spaces share one image. */
export const AGENT_ENTRY = join(__dirname, '../../space/main.js');

/** `require("./x")` and `require("../x")`, as the compiler writes them. */
const RELATIVE_REQUIRE = /\brequire\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g;

/**
 * A fingerprint of the code a Space's agent runs: its entry and every file of
 * this project it loads, hashed together. A container never changes image,
 * so a Space made by an older Cubik keeps its older agent until its container
 * is made again; this is how the Root tells.
 *
 * Relative project imports are discovered automatically. The worker launched
 * by filename (`preview-worker.js`) and `sharp/package.json` are added
 * explicitly, so changing preview code or the installed Sharp version rebuilds
 * old Space containers too.
 */
export async function readAgentBuild(
  entry: string = AGENT_ENTRY,
): Promise<string> {
  const base = dirname(dirname(entry));
  const files = new Map<string, Buffer>();
  const pending = [resolve(entry)];
  const appRoot = dirname(dirname(dirname(entry)));
  for (const extra of [
    resolve(dirname(entry), 'preview-worker.js'),
    resolve(appRoot, 'node_modules/sharp/package.json'),
  ]) {
    if (await exists(extra)) pending.push(extra);
  }

  while (pending.length > 0) {
    const file = pending.pop() as string;

    if (files.has(file)) continue;

    const content = await readFile(file);

    files.set(file, content);

    for (const [, specifier] of content
      .toString('utf8')
      .matchAll(RELATIVE_REQUIRE)) {
      pending.push(await locate(resolve(dirname(file), specifier)));
    }
  }

  const hash = createHash('sha256');

  // In a fixed order, and with each file's place: moving code changes it too.
  for (const file of [...files.keys()].sort()) {
    hash.update(`${relative(base, file)}\0`);
    hash.update(files.get(file) as Buffer);
    hash.update('\0');
  }

  return hash.digest('hex');
}

/** Where Node finds a relative `require`. */
async function locate(path: string): Promise<string> {
  for (const candidate of [path, `${path}.js`, join(path, 'index.js')]) {
    const found = await readFile(candidate).then(
      () => true,
      () => false,
    );

    if (found) return candidate;
  }

  throw new Error(`The Space's agent loads ${path}, which is not there`);
}

async function exists(path: string): Promise<boolean> {
  return readFile(path).then(
    () => true,
    () => false,
  );
}
