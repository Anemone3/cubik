import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'

test('Los modelos de archivos resumen, filtran y ordenan', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { summarize, filterFiles, sortFiles } = await vite.ssrLoadModule(
    '/src/features/files/files.models.ts',
  )

  const storage = (id, quotaBytes) => ({ id, name: id, quotaBytes })
  const file = (id, storageId, name, kind, sizeBytes, at) => ({
    id,
    storageId,
    name,
    kind,
    sizeBytes,
    uploadedAt: at,
    modifiedAt: at + 1,
    state: 'live',
  })
  const files = [
    file('1', 'a', 'Canción 10.flac', 'audio', 30, 3),
    file('2', 'a', 'Viaje.mp4', 'videos', 500, 1),
    file('3', 'b', 'canción 2.mp3', 'audio', 20, 2),
  ]

  assert.deepEqual(summarize([storage('a', 1000), storage('b', 200)], files), {
    usedBytes: 550,
    capacityBytes: 1200,
    files: 3,
    // The heaviest kind first, and only the kinds that have files.
    byKind: [
      { kind: 'videos', files: 1, bytes: 500 },
      { kind: 'audio', files: 2, bytes: 50 },
    ],
  })
  // One storage without a quota and there is no total to fill.
  assert.equal(summarize([storage('a', 1000), storage('b', null)], files).capacityBytes, null)
  assert.equal(summarize([], []).capacityBytes, null)

  const ids = (list) => list.map((entry) => entry.id)
  const all = { storageId: null, kind: null, query: '' }

  assert.deepEqual(ids(filterFiles(files, all)), ['1', '2', '3'])
  assert.deepEqual(ids(filterFiles(files, { ...all, storageId: 'a' })), ['1', '2'])
  assert.deepEqual(ids(filterFiles(files, { ...all, kind: 'audio' })), ['1', '3'])
  // Without accents and in any case.
  assert.deepEqual(ids(filterFiles(files, { ...all, query: ' CANCION ' })), ['1', '3'])
  assert.deepEqual(ids(filterFiles(files, { storageId: 'b', kind: 'videos', query: '' })), [])

  // Names read as a person reads them: 2 before 10.
  assert.deepEqual(ids(sortFiles(files, 'name')), ['3', '1', '2'])
  assert.deepEqual(ids(sortFiles(files, 'size')), ['2', '1', '3'])
  assert.deepEqual(ids(sortFiles(files, 'uploaded')), ['1', '3', '2'])
  assert.deepEqual(ids(files), ['1', '2', '3'], 'the list handed over is not reordered')
})
