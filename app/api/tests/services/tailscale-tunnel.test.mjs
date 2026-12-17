import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import {
  createServer as createTlsServer,
  getCACertificates,
  setDefaultCACertificates,
} from 'node:tls';

const tailscaleModule =
  await import('../../dist/modules/network/tailscale/tailscale.service.js');
const TailscaleService =
  tailscaleModule.TailscaleService ?? tailscaleModule.default.TailscaleService;

const ROOT_NAME = 'cubik-root.tailnet.invalid';
const fixture = (name) =>
  readFileSync(join(import.meta.dirname, '../fixtures/tls', name), 'utf8');

// The test authority is trusted the way a real one is, by being among the
// defaults: the service passes no authority of its own, so what is checked
// here is what it checks in production.
setDefaultCACertificates([...getCACertificates('default'), fixture('ca.pem')]);

function serviceFor(proxyPort, timeout = 2000) {
  return new TailscaleService({
    get(name) {
      if (name === 'TAILNET_PROXY_URL') return `http://127.0.0.1:${proxyPort}`;
      if (name === 'TAILSCALE_TIMEOUT_MS') return timeout;
      throw new Error(`Unexpected configuration key: ${name}`);
    },
  });
}

/**
 * A stand-in for tailscaled's proxy. It says what it was asked for, answers
 * `status`, and then either joins the tunnel to `forwardTo` or hands the
 * connection to `onTunnel`.
 */
async function withProxy({ status = 200, forwardTo, onTunnel }, run) {
  const sockets = new Set();
  const seen = { target: null, ended: 0 };
  const proxy = createServer();

  proxy.on('connect', (request, socket) => {
    sockets.add(socket);
    seen.target = request.url;
    // Half-open, as an HTTP server keeps them: the other side going away
    // shows as the end of what it sends.
    socket.once('end', () => seen.ended++);
    socket.write(`HTTP/1.1 ${status} Whatever\r\n\r\n`);

    if (status !== 200) return;
    if (forwardTo) {
      const upstream = connect(forwardTo, '127.0.0.1');

      sockets.add(upstream);
      socket.pipe(upstream).pipe(socket);
      upstream.once('error', () => socket.destroy());
      socket.once('error', () => upstream.destroy());
      socket.once('close', () => upstream.destroy());
      return;
    }

    onTunnel?.(socket);
  });

  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));

  try {
    await run(proxy.address().port, seen);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => proxy.close(resolve));
  }
}

/** A machine answering TLS with `cert`, which echoes what it is sent. */
async function withTlsServer(cert, run) {
  const seen = { servername: null };
  const server = createTlsServer(
    {
      cert: fixture(`${cert}.pem`),
      key: fixture(`${cert}-key.pem`),
      // Seen at the start of the handshake, also when the client then
      // refuses the certificate.
      SNICallback: (servername, done) => {
        seen.servername = servername;
        done(null, undefined);
      },
    },
    (socket) => {
      socket.on('error', () => undefined);
      socket.pipe(socket);
    },
  );

  server.on('tlsClientError', () => undefined);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    await run(server.address().port, seen);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('El túnel del canal de control pasa por el proxy al puerto pedido', async () => {
  await withProxy({}, async (proxyPort, seen) => {
    const plain = await serviceFor(proxyPort).openTunnel(
      new URL(`ws://${ROOT_NAME}:3000/control`),
    );

    assert.equal(seen.target, `${ROOT_NAME}:3000`);
    plain.destroy();
  });
});

test('Con wss el túnel habla TLS con el nombre del Root y acepta solo su certificado', async () => {
  // The Root's certificate, for its name: the connection comes back
  // checked, after asking for that name.
  await withTlsServer('root', async (tlsPort, server) => {
    await withProxy({ forwardTo: tlsPort }, async (proxyPort, seen) => {
      const socket = await serviceFor(proxyPort).openTunnel(
        new URL(`wss://${ROOT_NAME}/api/control`),
      );

      try {
        assert.equal(seen.target, `${ROOT_NAME}:443`);
        assert.equal(socket.authorized, true);
        assert.equal(socket.getPeerCertificate().subject.CN, ROOT_NAME);

        // And it carries bytes both ways.
        const echoed = new Promise((resolve) => socket.once('data', resolve));

        socket.write('hola');
        assert.equal(String(await echoed), 'hola');
        // The name it asked for, which is how the Root picks its certificate.
        assert.equal(server.servername, ROOT_NAME);
      } finally {
        socket.destroy();
      }
    });
  });

  // A valid certificate from a trusted authority, but for another machine.
  await withTlsServer('other', async (tlsPort, server) => {
    await withProxy({ forwardTo: tlsPort }, async (proxyPort) => {
      await assert.rejects(
        serviceFor(proxyPort).openTunnel(
          new URL(`wss://${ROOT_NAME}/api/control`),
        ),
        (error) => {
          assert.equal(error.code, 'tls_failed');
          assert.equal(error.cause.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
          return true;
        },
      );
      assert.equal(server.servername, ROOT_NAME);
    });
  });

  // The right name, from an authority nobody trusts.
  await withTlsServer('impostor', async (tlsPort) => {
    await withProxy({ forwardTo: tlsPort }, async (proxyPort) => {
      await assert.rejects(
        serviceFor(proxyPort).openTunnel(new URL(`https://${ROOT_NAME}/api`)),
        (error) => {
          assert.equal(error.code, 'tls_failed');
          assert.equal(error.cause.code, 'UNABLE_TO_VERIFY_LEAF_SIGNATURE');
          return true;
        },
      );
    });
  });
});

test('Si el TLS no termina a tiempo, el túnel se cierra y no queda colgado', async () => {
  // The proxy opens the tunnel, and nothing behind it ever answers.
  // It reads what arrives, so that the other side going away is seen.
  await withProxy(
    { onTunnel: (socket) => socket.resume() },
    async (proxyPort, seen) => {
      const started = Date.now();

      await assert.rejects(
        serviceFor(proxyPort, 300).openTunnel(
          new URL(`wss://${ROOT_NAME}/api/control`),
        ),
        { code: 'tunnel_timeout' },
      );
      assert.ok(Date.now() - started >= 250);

      // The connection the proxy gave was let go, not left open.
      const deadline = Date.now() + 2_000;

      while (seen.ended === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(seen.ended, 1);
    },
  );
});

test('El túnel falla con su código si el proxy no lo abre', async () => {
  await withProxy({ status: 403 }, async (proxyPort) => {
    await assert.rejects(
      serviceFor(proxyPort).openTunnel(new URL(`https://${ROOT_NAME}/api`)),
      { code: 'tunnel_refused', message: 'Tailnet proxy answered 403' },
    );
  });

  // Nobody listening where the proxy should be.
  const closed = createServer();

  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));

  const port = closed.address().port;

  await new Promise((resolve) => closed.close(resolve));
  await assert.rejects(
    serviceFor(port).openTunnel(new URL(`https://${ROOT_NAME}/api`)),
    { code: 'tunnel_failed' },
  );
});
