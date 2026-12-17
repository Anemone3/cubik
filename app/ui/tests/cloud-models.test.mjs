import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

test('La configuración de la nube sabe qué falta y cuándo copia', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { DEFAULT_CLOUD_SYNC, describeSchedule, missingFields, parseLimit } =
    await vite.ssrLoadModule('/src/features/cloud/cloud.models.ts')
  const { CLOUD_PROVIDERS } = await vite.ssrLoadModule('/src/features/cloud/cloud.providers.ts')
  const keys = (fields) => fields.map((field) => field.key)
  const [drive, mega] = CLOUD_PROVIDERS

  assert.deepEqual(keys(missingFields(drive, {})), ['clientId', 'clientSecret'])
  assert.deepEqual(keys(missingFields(drive, { clientId: 'id', clientSecret: '  ' })), [
    'clientSecret',
  ])
  // The two-step code is only for accounts that have it.
  assert.deepEqual(keys(missingFields(mega, { email: 'a@b.c', password: 'x' })), [])

  assert.equal(describeSchedule(DEFAULT_CLOUD_SYNC), 'Desactivada')
  assert.equal(
    describeSchedule({ ...DEFAULT_CLOUD_SYNC, enabled: true }),
    'Una vez al día, a las 03:00',
  )
  assert.equal(
    describeSchedule({ ...DEFAULT_CLOUD_SYNC, enabled: true, frequency: 'every6h' }),
    'Cada 6 horas',
  )

  // Empty is "no limit". Anything that is not a whole positive number is refused.
  assert.equal(parseLimit('  '), null)
  assert.equal(parseLimit(' 250 '), 250)
  for (const typed of ['0', '-5', '1.5', '12 MB', '1e3']) {
    assert.equal(parseLimit(typed), undefined, typed)
  }
})
