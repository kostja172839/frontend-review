import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { inspectMobile, snapshotActions } from '../skills/frontend-review/scripts/mobile-panels.mjs'
import { verifyPaths } from '../skills/frontend-review/scripts/mobile-replay.mjs'

const runtime = resolveChromium(process.cwd())
const opts = { skip: !runtime && 'Requires Playwright and local Chromium', timeout: 24000 }
let engine
after(async () => engine?.close())

async function sample(t, wide, narrow) {
  engine ??= await runtime.chromium.launch({
    executablePath: runtime.executablePath, chromiumSandbox: process.platform === 'win32',
  })
  const url = new URL('http://127.0.0.1:49197/')
  const page = await engine.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  t.after(() => page.close())
  await page.context().route('**/*', (route) => route.abort())
  const prefix = '<!doctype html><meta name="viewport" content="width=device-width"><base href="' + url + '"><body>'
  await page.setContent(prefix + wide)
  const desktop = await snapshotActions(page)
  await page.setContent(prefix + narrow)
  const { details } = await inspectMobile(page, desktop, await snapshotActions(page))
  const events = []
  const browser = {
    async newContext(options) {
      const context = await engine.newContext(options)
      context.on('console', (m) => { if (m.text().startsWith('probe-')) events.push(m.text()) })
      return context
    },
  }
  async function check(html = narrow, report = details) {
    const replay = new Map([[url.href, { body: prefix + html, contentType: 'text/html' }]])
    await verifyPaths({ browser, url, replay, desktop, details: report })
    assert.doesNotMatch(JSON.stringify(report), /private|widgets|account|127\.0\.0|probe-/i)
    return report.paths.map((p) => p.replay)
  }
  return { details, events, check }
}

test('replays a two-step disclosure in fresh contexts without activating the final control', opts, async (t) => {
  const end = '<button title="Private" onclick="console.log(\'probe-final\')">Go</button>'
  const html =
    '<button aria-haspopup="menu" onclick="panel.hidden=false">View</button>' +
    '<div id=panel role=menu hidden><div role=menuitem>Widgets</div></div>' +
    '<div id=box title="Panel of widgets" style="overflow:hidden;width:1px"><div style="padding-left:12px;width:210px">' +
    end + '</div></div><script>panel.firstElementChild.onpointerup=e=>{' +
    'console.log("probe-"+e.pointerType); box.style.width="230px"; panel.hidden=true}</script>'
  const { details, events, check } = await sample(t, end, html)
  assert.equal(details.paths.length, 1)
  assert.equal(details.paths[0].via.length, 2)
  assert.deepEqual(await check(), [{ narrow: 'reachable', touch: 'reachable' }])
  assert.deepEqual(events.sort(), ['probe-mouse', 'probe-touch'])
  assert.deepEqual(details.replay, { checked: 1, total: 1, toggles: 'dom', target: 'hit-test', limited: false })
  const saved = JSON.parse(JSON.stringify(details))
  assert.deepEqual(await check(html, saved), [undefined])
  assert.equal(saved.replay.checked, 0)
  assert.equal(events.length, 2)
})

test('changed controls and a changed opener caption do not prove a path', opts, async (t) => {
  const end = '<button onclick="console.log(\'probe-final\')">Private</button>'
  const html =
    '<button aria-controls="panel" onclick="console.log(\'probe-open\');panel.hidden=false">Options</button>' +
    '<nav hidden id=panel>' + end + '</nav>'
  const { check, events } = await sample(t, end, html)
  const unknown = [{ narrow: 'inconclusive', touch: 'inconclusive' }]
  assert.deepEqual(await check(html.replace('Options', 'Widgets')), unknown)
  assert.deepEqual(await check(html.replace('Options', 'Delete account')), unknown)
  assert.deepEqual(events, [])
  assert.deepEqual(await check(html.replace('Private', 'Other')), unknown)
  assert.deepEqual(events, ['probe-open', 'probe-open'])
  const overlay = '<style>@media (pointer:coarse){nav:after{content:"";position:fixed;inset:0}}</style>'
  assert.deepEqual(await check(html + overlay), [{ narrow: 'reachable', touch: 'unreachable' }])
  assert.ok(!events.includes('probe-final'))
})

test('passive scrolling rechecks the exact destination and never follows a link', opts, async (t) => {
  const a = '<a href="/private">Read</a>'
  const b = '<div style="height:3000px"></div><a href="/private">More</a>'
  const { check } = await sample(t, a, b)
  assert.deepEqual(await check(), [{ narrow: 'reachable', touch: 'reachable' }])
  assert.deepEqual(await check(b.replace('/private', '/other')), [{ narrow: 'inconclusive', touch: 'inconclusive' }])
})

test('no recorded entry or unsupported transitions stay explicitly unverified', async () => {
  const url = new URL('http://127.0.0.1:49197/')
  const details = { paths: [{ method: 'search-hash', desktop: 's', via: [] }] }
  const browser = { async newContext() { throw Error('Must not start a session') } }
  for (const replay of [new Map(), new Map([[url.href, {}]])]) {
    await verifyPaths({ browser, url, replay, desktop: [{ selector: 's' }], details })
    assert.equal(details.replay.checked, 0)
    assert.equal(details.replay.limited, true)
    assert.equal(details.paths[0].replay, undefined)
  }
})
