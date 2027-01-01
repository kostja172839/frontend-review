import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { snapshotActions, inspectMobile } from '../skills/frontend-review/scripts/mobile-panels.mjs'
import { varyingLinks } from '../skills/frontend-review/scripts/mobile-repeat.mjs'
import { trackActions } from '../skills/frontend-review/scripts/mobile-evidence.mjs'

const runtime = resolveChromium(process.cwd())
const skip = !runtime && 'Requires Playwright and local Chromium'
let browser
after(async () => browser?.close())

async function compare(t, large, narrow, replay = false) {
  browser ??= await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  t.after(() => page.close())
  const url = 'http://127.0.0.1:32123/'
  const template = '<!doctype html><base href="' + url + '"><body><script>window.unsafe = 0</script>'
  let requests = 0
  await page.context().route('**/*', (r) => {
    requests++
    return r.abort()
  })
  await page.setContent(template + large)
  const desktop = await snapshotActions(page)
  const body = template + narrow
  await page.setContent(body)
  const opts = replay ? { url, replay: new Map([[url, { status: 200, contentType: 'text/html', body }]]) } : {}
  const result = await inspectMobile(page, desktop, await snapshotActions(page), null, null, [], opts)
  assert.equal(await page.evaluate(() => window.unsafe), 0)
  assert.equal(requests, 0)
  assert.doesNotMatch(JSON.stringify(result), /secret|127\.0\.0|private/i)
  return result
}

test('repeated slots need independent same-width variation and a related mobile cohort', () => {
  const links = (names) => names.map((name, i) => ({
    name, href: '/' + name, selector: 'html > :nth-child(2) > :nth-child(' + (i + 1) + ') > :nth-child(1)',
  }))
  const desktop = links(['one', 'two', 'three', 'four', 'stable'])
  const repeat = links(['four', 'one', 'two', 'three', 'stable'])
  const mobile = links(['two', 'one'])
  const tracker = trackActions(desktop, mobile, [])
  assert.deepEqual(varyingLinks(desktop, desktop, mobile, tracker.pending()), [])
  assert.deepEqual(varyingLinks(desktop, repeat, [], tracker.pending()), [])
  assert.deepEqual(varyingLinks(desktop, repeat, links(['other', 'unknown']), tracker.pending()), [])
  tracker.unstable(varyingLinks(desktop, repeat, mobile, tracker.pending()))
  const { details, missing } = tracker.finish()
  assert.deepEqual(missing, [desktop[4].selector])
  assert.equal(details.unstable.length, 2)
  assert.equal(details.recovered, 0)
  assert.equal(details.remaining, 1)
  assert.deepEqual(details.paths, [])
})

test('horizontal access needs an actual hit and user-scrollable ancestors', { skip }, async (t) => {
  const desktop = '<a href="/private">Profile</a>'
  const row = (mode) => '<div style="width:185px;overflow-x:' + mode + '"><div style="width:900px">' +
    '<a style="margin-left:670px" href="/private">Secret</a></div></div>'
  const pass = await compare(t, desktop, row('auto'))
  assert.equal(pass.missing.length, 0)
  assert.equal(pass.details.paths[0].via[0].kind, 'scroll')
  assert.equal((await compare(t, desktop, row('hidden'))).missing.length, 1)
  assert.equal((await compare(t, desktop, row('clip'))).missing.length, 1)
  const overlay = '<div style="position:fixed;inset:0"></div>'
  assert.equal((await compare(t, desktop, row('auto') + overlay)).missing.length, 1)
})

test('only an explicitly linked, non-form checkbox may disclose distant navigation', { skip }, async (t) => {
  const desktop = '<a href="/private">Guide</a>'
  const check = '<div><input hidden type=checkbox id=toggle></div>'
  const label = '<header><label aria-controls=links aria-expanded=false for=toggle>Table of Contents</label></header>'
  const markup = label + '<nav id=links hidden>' + desktop + '</nav>' +
    '<script>toggle.onchange=()=>{links.hidden=false;if(toggle.name)unsafe++}</script>'
  const result = await compare(t, desktop, check + markup)
  assert.equal(result.missing.length, 0)
  assert.equal(result.details.panels[0].kind, 'menu-label')
  assert.equal((await compare(t, desktop, check.replace('hidden', 'hidden name=optIn') + markup)).missing.length, 1)
  assert.equal((await compare(t, desktop, check + markup.replace('aria-controls=links', ''))).missing.length, 1)
})

test('expanded menu in a plain container must expose an enabled reachable counterpart', { skip }, async (t) => {
  const page = '<button aria-expanded="false" onclick="this.ariaExpanded=\'true\';tray.hidden=false">Menu</button>' +
    '<div hidden id=tray><button onclick="unsafe++">Color</button><button disabled>Language</button></div>'
  const result = await compare(t, '<button>Color</button><button>Language</button>', page)
  assert.equal(result.details.recovered, 1)
  assert.equal(result.missing.length, 1)
  assert.equal(result.details.paths[0].via[0].kind, 'aria-expanded')
})

test('a fragment menu requires two matching hidden links and no inline command', { skip }, async (t) => {
  const desktop = '<a href="/private">Guide</a><a href="/secret">Topics</a>'
  const nav = '<nav><a href="#" id="tg">Menu</a><div id="tray" hidden>' + desktop +
    '</div></nav><script>tg.addEventListener("click",()=>tray.hidden=false)</script>'
  const result = await compare(t, desktop, nav, true)
  assert.equal(result.missing.length, 0)
  assert.deepEqual(result.details.paths[0].via.map((s) => s.kind), ['menu', 'scroll'])
  assert.equal((await compare(t, desktop, nav.replace('id="tg"', 'id="tg" onclick="unsafe++"'), true)).missing.length, 2)
  assert.equal((await compare(t, desktop, nav.replace('/private', '/other'), true)).missing.length, 2)
  assert.equal((await compare(t, desktop, nav)).missing.length, 2)
})

test('only verified local fragment search and Escape count as alternate paths', { skip }, async (t) => {
  const search = '<header><input type=search id=box><a href="#">Clear</a>' +
    '<a href="#private">First</a><a href="#secret">Second</a></header>'
  const compact = search + '<style>a{display:none}</style>' +
    '<script>box.addEventListener("input",()=>location.hash=box.value)</script>'
  const result = await compare(t, search, compact, true)
  assert.equal(result.missing.length, 0)
  assert.deepEqual(result.details.paths.map((s) => s.method), ['search-hash', 'search-hash', 'search-escape'])
  const broken = compact.replace('location.hash=box.value', 'location.hash="other"')
  assert.equal((await compare(t, search, broken, true)).missing.length, 3)
  assert.equal((await compare(t, search, '<form>' + compact + '</form>', true)).missing.length, 3)
  const blocked = compact.replace('()=>location.hash=box.value', '()=>{location.hash=box.value;fetch("/save",{method:"POST"}).catch(()=>{})}')
  assert.equal((await compare(t, search, blocked, true)).missing.length, 3)
})

test('passive scrolling verifies a lazy destination, never a lookalike or an offscreen copy', { skip }, async t => {
  const large = '<a href="/about">About</a><a href="/people">People</a>'
  const narrow = '<div style="height:3000px">News</div><script>window.addEventListener("scroll",()=>{' +
    'if(scrollY>750) document.body.insertAdjacentHTML("beforeend",'+
    '\'<a style="position:fixed;top:15px" href="/about">More</a><a style="position:fixed;top:45px" href="/unrelated">Team</a>\')' +
    '})</script>'
  const { details } = await compare(t,large,narrow,true)
  assert.ok(details.scrollSteps >= 2)
  assert.equal(details.paths.length,1)
  assert.equal(details.paths[0].method,'destination')
  assert.equal(details.remaining,1)
})
