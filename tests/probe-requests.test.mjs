import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { createProbeSession } from '../skills/frontend-review/scripts/probe-session.mjs'
import { probeRequests } from '../skills/frontend-review/scripts/probe-requests.mjs'

const runtime = resolveChromium(process.cwd())
const url = new URL('http://127.0.0.1:49197/')
const buggy = `
  <form><input type="url"><button>Fetch table</button></form>
  <div role="alert">Ready</div><pre></pre><output></output>
  <button type="button" id="again">Reload table</button>
  <script>
    async function read() {
      const r = await fetch(document.querySelector('input').value)
      document.querySelector('pre').textContent = await r.text()
      document.querySelector('output').textContent = ''
    }
    document.querySelector('form').onsubmit = e => {
      e.preventDefault()
      read().catch(() => document.querySelector('output').textContent='Offline')
    }
    document.querySelector('#again').onclick = read
  </script>
`
const protectedSearch = `
  <label>Filter<input type="search"></label><p></p><output></output>
  <script>
    let generation=0
    document.querySelector('input').oninput = async e => {
      const token=++generation
      try {
        const response=await fetch('/look-up?q='+encodeURIComponent(e.target.value))
        if(!response.ok) throw Error()
        const [item]=await response.json()
        if (generation!==token) return
        document.querySelector('p').textContent=item.name
        document.querySelector('output').textContent=''
      }catch{
        if(generation===token) document.querySelector('output').textContent='Could not load'
      }
    }
  </script>
`
const forbidden = '<form method="post"><input type="url"><button>Import</button></form>'
const inert = '<input type="search" oninput="document.querySelector(\'p\').textContent=this.value"><p></p>'

test(
  'offline request probes require observable controls and distinguish guarded updates',
  {
    skip: !runtime && 'Playwright or Chromium unavailable',
    timeout: 60000,
  },
  async () => {
    const { chromium, executablePath } = runtime
    const browser = await chromium.launch({
      executablePath,
      chromiumSandbox: process.platform === 'win32',
      headless: true,
    })
    const run = async (body) => {
      const replay = new Map([[url.href, { contentType: 'text/html', body }]])
      const ctx = createProbeSession({ browser, url, replay })
      try {
        const result = await probeRequests(ctx)
        assert.ok(ctx.pages <= 12)
        return result
      } finally {
        await ctx.close()
      }
    }
    try {
      const [bad, good, unsafe, reflection] = await Promise.all(
        [buggy, protectedSearch, forbidden, inert].map(run)
      )
      assert.equal(bad.ordering.tested, 4)
      assert.equal(bad.ordering.details.cases.find((c) => c.name === 'aba').stale, true)
      assert.deepEqual(
        bad.ordering.findings.map((f) => f.code),
        ['STALE_RESULT', 'STALE_ERROR']
      )
      assert.deepEqual(
        bad.resilience.findings.map((f) => f.code),
        ['HTTP_ERROR_AS_DATA', 'REFRESH_UNHANDLED']
      )
      assert.equal(bad.resilience.details.cases.find((c) => c.name === 'offline-retry').retry, 'observed')
      assert.equal(good.ordering.tested, 4)
      assert.ok(good.resilience.details.cases.some((c) => c.status === 503))
      for (const result of [good, unsafe, reflection]) {
        assert.deepEqual(result.ordering.findings, [])
        assert.deepEqual(result.resilience.findings, [])
      }
      for (const result of [unsafe, reflection]) {
        assert.equal(result.ordering.tested + result.resilience.tested, 0)
      }
    } finally {
      await browser.close()
    }
  }
)
