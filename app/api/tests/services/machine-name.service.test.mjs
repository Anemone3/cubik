import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const load = async (path) => {
  const loaded = await import(path);

  return { ...loaded.default, ...loaded };
};

const { TailscaleService } =
  await load('../../dist/modules/network/tailscale/tailscale.service.js');
const { MachineNameService } =
  await load('../../dist/modules/network/tailscale/machine-name.service.js');
const { machineNameSchema } =
  await load('../../dist/modules/network/tailscale/machine-name.js');

const LOCAL = { via: 'local' };
const DEFAULT_NAME = 'cubik-root';

/**
 * Runs `run` against a MachineNameService and a fake Tailscale. `applies` says
 * whether something plays the Tailscale container, which takes the name from
 * the file; without it Tailscale keeps the name it started with.
 */
async function withTailscale({ applies = true, editable = true }, run) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'cubik-name-')));
  const socketPath = join(scratch, 'tailscaled.sock');
  const nameFile = join(scratch, 'hostname');

  const server = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');

    if (request.url === '/localapi/v0/prefs') {
      const asked =
        applies && existsSync(nameFile)
          ? readFileSync(nameFile, 'utf8').trim()
          : DEFAULT_NAME;

      response.end(JSON.stringify({ Hostname: asked }));
      return;
    }

    response.end(
      JSON.stringify({
        BackendState: 'Running',
        Self: { DNSName: 'Cubik-Root-3.Example.Ts.Net.' },
      }),
    );
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, resolve);
  });

  try {
    const values = {
      TAILSCALE_SOCKET: socketPath,
      TAILSCALE_TIMEOUT_MS: 150,
      TAILSCALE_NAME_FILE: editable ? nameFile : '',
    };
    const config = {
      get(name) {
        if (name in values) return values[name];
        throw new Error(`Unexpected configuration key: ${name}`);
      },
    };

    await run(
      new MachineNameService(config, new TailscaleService(config)),
      nameFile,
    );
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    rmSync(scratch, { recursive: true, force: true });
  }
}

const problemOf = (code) => (error) => error.getResponse().code === code;

test('El nombre del equipo se lee de Tailscale', async () => {
  await withTailscale({}, async (service) => {
    assert.deepEqual(await service.get(), {
      name: DEFAULT_NAME,
      // Tailscale numbered it: another machine had the name.
      dnsName: 'cubik-root-3.example.ts.net',
      editable: true,
      // Nobody picked it: it is the name every install is born with.
      chosen: false,
    });
  });
});

test('El nombre pedido llega a Tailscale por el archivo', async () => {
  await withTailscale({}, async (service, nameFile) => {
    const result = await service.set('laptop-de-ana', LOCAL);

    assert.equal(result.name, 'laptop-de-ana');
    assert.equal(result.chosen, true);
    assert.equal(readFileSync(nameFile, 'utf8'), 'laptop-de-ana\n');
    assert.equal(existsSync(`${nameFile}.tmp`), false);
  });
});

test('El nombre no se cambia desde la red privada', async () => {
  await withTailscale({}, async (service, nameFile) => {
    await assert.rejects(
      service.set('intruso', {
        via: 'tailnet',
        address: '100.64.0.9',
        login: 'ana@example.com',
      }),
      problemOf('local_only'),
    );
    assert.equal(existsSync(nameFile), false);
  });
});

test('Donde nadie aplica el nombre, no se puede cambiar', async () => {
  await withTailscale({ editable: false }, async (service) => {
    assert.equal((await service.get()).editable, false);
    assert.equal((await service.get()).chosen, false);
    await assert.rejects(
      service.set('laptop', LOCAL),
      problemOf('not_editable'),
    );
  });
});

test('Avisa cuando Tailscale no toma el nombre a tiempo', async () => {
  await withTailscale({ applies: false }, async (service, nameFile) => {
    await assert.rejects(
      service.set('laptop', LOCAL),
      problemOf('name_not_applied'),
    );
    // It stays asked for: Tailscale takes it when it gets to it.
    assert.equal(readFileSync(nameFile, 'utf8'), 'laptop\n');
  });
});

test('Solo se acepta un nombre que Tailscale tome tal cual', () => {
  const parse = (name) => machineNameSchema.safeParse({ name });

  assert.equal(parse(' Laptop-1 ').data.name, 'laptop-1');
  assert.equal(parse('a').success, true);
  assert.equal(parse('a'.repeat(63)).success, true);

  for (const name of [
    '',
    'mi laptop',
    '-laptop',
    'laptop-',
    'laptop.casa',
    'ñandú',
    'a'.repeat(64),
  ]) {
    assert.equal(parse(name).success, false, name);
  }
});
