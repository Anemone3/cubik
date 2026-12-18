import assert from 'node:assert/strict';
import test from 'node:test';

const pick = (module, name) => module[name] ?? module.default[name];
const DeliveriesController = pick(
  await import('../../dist/modules/deliveries/deliveries.controller.js'),
  'DeliveriesController',
);

test('Un miembro releva listar, la revisión, reintentar y descartar a su Root', async () => {
  const calls = [];
  const controller = new DeliveriesController(
    {
      list: () => assert.fail('the member must not read its local database'),
      getRevision: () => assert.fail('the member has no deliveries of its own'),
      retry: () => assert.fail('the member must not retry locally'),
      discard: () => assert.fail('the member must not discard locally'),
    },
    { resolve: async () => ({ via: 'local' }) },
    { getState: () => ({ role: 'member' }) },
    {
      requestRoot: async (path, init) => {
        calls.push([path, init?.method ?? 'GET']);
        return { status: 200, body: { ok: true } };
      },
    },
  );

  assert.deepEqual(await controller.list({ headers: {} }), { ok: true });
  assert.deepEqual(await controller.revision({ headers: {} }), { ok: true });
  assert.deepEqual(
    await controller.retry({ headers: {} }, 'f4f21795-1598-4e0a-b444-37afdaa23d95'),
    { ok: true },
  );
  assert.deepEqual(
    await controller.discard({ headers: {} }, 'f4f21795-1598-4e0a-b444-37afdaa23d95'),
    { ok: true },
  );
  assert.deepEqual(calls, [
    ['/deliveries', 'GET'],
    ['/deliveries/revision', 'GET'],
    ['/deliveries/f4f21795-1598-4e0a-b444-37afdaa23d95/retry', 'POST'],
    ['/deliveries/f4f21795-1598-4e0a-b444-37afdaa23d95', 'DELETE'],
  ]);
});
