import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'vite'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('Solo avisa de HTTPS cuando el Root confirma que está desactivado', async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { default: TailscaleLink } = await vite.ssrLoadModule(
    '/src/features/pairing/components/TailscaleLink.vue',
  )
  const render = (props) => renderToString(h(TailscaleLink, { state: 'connected', ...props }))

  for (const props of [{}, { https: undefined }, { https: null }, { https: true }]) {
    assert.match(await render(props), /Tailscale está conectado/)
  }
  assert.match(await render({ https: false }), /Falta activar HTTPS en Tailscale/)
})
