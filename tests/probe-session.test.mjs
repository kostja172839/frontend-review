import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createProbeSession } from '../skills/frontend-review/scripts/probe-session.mjs'
import { probeChunks } from '../skills/frontend-review/scripts/probe-chunks.mjs'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { reviewBrowser } from '../skills/frontend-review/scripts/browser.mjs'
const engine = resolveChromium(process.cwd())
const options = { skip: !engine, timeout: 36000 }
async function harness(t) {
  const b = await engine.chromium.launch({
    executablePath: engine.executablePath,
    chromiumSandbox: process.platform === 'win32',
  })
  t.after(() => b.close())
  return b
}
async function host(t, html = '') {
  const requests = []
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url)
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(html)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return { url: new URL('http://127.0.0.1:' + server.address().port + '/'), requests }
}
test(
  'active contexts deny local writes, cross-origin reads and navigations and never carry state',
  options,
  async (t) => {
    const browser = await harness(t),
      local = await host(t),
      remote = await host(t)
    const { url } = local
    const body =
      '<button>Remove account</button><a href="/write">Preview</a><button type="button">Settings</button><form method="post"><button>Preview</button></form>'
    const ctx = createProbeSession({
      browser,
      url,
      replay: new Map([[url.href, { body, contentType: 'text/html' }]]),
    })
    try {
      const p = await ctx.fresh()
      await p.evaluate(async (other) => {
        localStorage.setItem('x', '1')
        await Promise.allSettled([
          fetch('/action', { method: 'PUT' }),
          fetch('/other'),
          fetch(other),
          fetch('/post', { method: 'POST' }),
        ])
      }, remote.url.href)
      const group = p.locator('a,button')
      for (let i = 0; i < 4; i++) assert.equal(await ctx.safe(group.nth(i)), i === 2)
      await p.goto(new URL('/action', url).href).catch(() => {})
      const next = await ctx.fresh()
      assert.equal(p.isClosed(), true)
      assert.equal(await next.evaluate(() => localStorage.getItem('x')), null)
      assert.deepEqual(local.requests, [])
      assert.deepEqual(remote.requests, [])
    } finally {
      await ctx.close()
    }
    await assert.rejects(ctx.fresh())
  }
)
test(
  'only confirmed local lazy imports can fail the chunk probe, with a working fallback as control',
  options,
  async (t) => {
    const browser = await harness(t)
    const url = new URL('http://127.0.0.1:49197/')
    for (const mode of ['broken', 'fallback', 'missing', 'static']) {
      const action =
        mode === 'static'
          ? 'out.textContent="ready"'
          : 'import("./visual.js").then(m=>out.textContent=m.value).catch(err=>{' +
            (mode === 'fallback' ? 'out.textContent="Retry"' : 'document.body.innerHTML="";throw err') +
            '})'
      const body =
        '<main><button type="button">Preview</button><output id="out">Wait</output></main><script>document.querySelector("button").onclick=()=>{' +
        action +
        '}</script>'
      const replay = new Map([[url.href, { body, contentType: 'text/html' }]])
      if (mode !== 'missing')
        replay.set(url.origin + '/visual.js', {
          body: 'export const value="ready"',
          contentType: 'text/javascript',
        })
      const ctx = createProbeSession({ browser, url, replay })
      try {
        const { modules } = await probeChunks(ctx)
        assert.equal(modules.tested, mode === 'static' || mode === 'missing' ? 0 : 1, mode)
        assert.deepEqual(
          modules.findings.map((f) => f.code),
          mode === 'broken' ? ['MODULE_BLANK'] : [],
          mode
        )
        assert.doesNotMatch(JSON.stringify(modules), /visual\.js|49197/)
      } finally {
        await ctx.close()
      }
    }
  }
)
test('loopback actions execute in offline replay, not on the original app server', options, async (t) => {
  const { url, requests } = await host(
    t,
    `<!doctype html><html lang="en"><title>Catalog</title><body><button onclick="fetch('/side-effect').catch(()=>{});document.querySelector('dialog').showModal()">Settings</button><dialog><input type="text"></dialog></body></html>`
  )
  const result = await reviewBrowser({ root: process.cwd() }, {}, { url: url.href, auto: true }, [])
  assert.equal(result.find((x) => x.id === 'dialogs')?.details.runs[0].tested, 1)
  assert.ok(requests.length > 0)
  assert.ok(!requests.some((r) => r.includes('side-effect')))
})
