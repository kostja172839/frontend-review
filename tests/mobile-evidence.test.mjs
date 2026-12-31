import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { snapshotActions, inspectMobile } from '../skills/frontend-review/scripts/mobile-panels.mjs'
import { reviewExitCode } from '../skills/frontend-review/scripts/review.mjs'
const runtime = resolveChromium(process.cwd())
const skip = !runtime && 'Requires Playwright and a local Chromium'
let browser
after(async () => browser?.close())

async function compare(t, large, narrow, opts = {}) {
  browser ??= await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  t.after(() => page.close())
  const requests = []
  await page.context().route('**/*', (r) => {
    requests.push(1)
    return r.abort()
  })
  const prefix = '<!doctype html><base href="http://127.0.0.1/"><body><script>window.executed=0</script>'
  await page.setContent(prefix + large)
  const desktop = await snapshotActions(page)
  await page.setContent(prefix + narrow)
  const result = await inspectMobile(page, desktop, await snapshotActions(page), null, null, [], opts)
  assert.deepEqual(requests, [])
  assert.equal(await page.evaluate(() => window.executed), 0)
  return result
}
test('only campaign parameters may differ, including on an unnamed image link', { skip }, async (t) => {
  const x = await compare(
    t,
    '<a href="/abc?utm_source=abc&doc=1#one">See report</a><a href="/file#card">Contact</a>',
    '<a href="/abc?doc=1&utm_source=def#one"><img alt="" width="44" height="44"></a><a href="/file#card">Call us</a>'
  )
  assert.equal(x.missing.length, 0)
  assert.deepEqual(
    x.details.paths.map((p) => p.method),
    ['destination', 'destination']
  )
  assert.doesNotMatch(JSON.stringify(x), /report|utm_|doc=1|Contact|#card/i)
})
test(
  'same label cannot substitute another destination, disabled, covered or download actions',
  { skip },
  async (t) => {
    const x = await compare(
      t,
      '<a href="/order?item=1">Review</a><a href="/file#text">Read</a><a href="/paper">PDF</a><a href="/app">Demo</a><a href="/edit">Editor</a>',
      '<a href="/order?item=2">Review</a><a href="/file#other">Read</a><a download href="/paper">Save</a><a href="/app" aria-disabled="true">Try</a><div style="position:relative"><a href="/edit">Run</a><div style="position:absolute;inset:0"></div></div>'
    )
    assert.equal(x.missing.length, 5)
    assert.equal(x.details.paths.length, 0)
  }
)
const toolbar = (name, dangerous = '') =>
  '<a tabindex="0" role="button" aria-haspopup="menu" aria-expanded="false" title="View" onclick="panel.hidden=false;this.ariaExpanded=\'true\'">≡</a>' +
  '<div hidden id="panel" role="menu"><div role="menuitem" ' +
  dangerous +
  ' >' +
  name +
  '</div></div>' +
  '<script>panel.firstElementChild.onpointerup=()=>{draw.style.width="240px";panel.hidden=true}</script>' +
  '<div id="draw" title="Panel of widgets" style="overflow:hidden;width:1px"><div style="padding-left:12px;width:210px"><button title="Secret" onclick="executed++">Go</button></div></div>'
test(
  'non-link view popup opens a collapsed panel with independent evidence, never its final action',
  { skip },
  async (t) => {
    const x = await compare(t, '<button title="Secret">Go</button>', toolbar('Widgets'))
    assert.equal(x.missing.length, 0)
    assert.equal(x.details.paths[0].via.length, 2)
    assert.equal(x.details.paths[0].method, 'panel')
    assert.doesNotMatch(JSON.stringify(x), /Secret|Widgets|View/i)
  }
)
test('command or a link in the popup cannot masquerade as a disclosure', { skip }, async (t) => {
  for (const html of [
    toolbar('Delete'),
    toolbar('Widgets', 'aria-label="Pay"'),
    toolbar('Widgets', 'href="/next"'),
    toolbar('Other'),
  ]) {
    const x = await compare(
      t,
      '<button title="Secret">Go</button>',
      html.replace('draw.style.width', 'executed++;draw.style.width')
    )
    assert.equal(x.missing.length, 1)
  }
})
test('a notice is not evidence that an action was recovered', { skip }, async (t) => {
  const large =
    '<section aria-label="Editor"><textarea></textarea><button>History</button><button>Save</button></section><button>Share</button>'
  const x = await compare(
    t,
    large,
    large
      .replace('<section', '<section hidden')
      .replace('<button>Share', '<button style="position:absolute;left:440px">Share') +
      '<p>Editing is not supported on mobile.</p>'
  )
  assert.equal(x.details.remaining, 3)
  assert.equal(x.details.recovered, 0)
  assert.equal(x.details.unresolved.filter((a) => a.reason === 'hidden-mode').length, 2)
  assert.ok(['clipped', 'offscreen'].includes(x.details.unresolved[2].reason))
})

test('strict mode exempts only mobile advisories, including alongside a passing route', () => {
  const info = { id: 'responsive', status: 'info', findings: [{ code: 'MOBILE_ACTION', advisory: true }] }
  assert.equal(reviewExitCode([info, { status: 'pass' }], false, true), 0)
  assert.equal(reviewExitCode([info], true, true), 1)
  for (const status of ['skip', 'info', 'warn', 'fail'])
    assert.equal(reviewExitCode([info, { status }], false, true), 1)
  assert.equal(reviewExitCode([info, { status: 'error' }], false, true), 2)
  assert.equal(
    reviewExitCode(
      [{ ...info, findings: [...info.findings, { code: 'MOBILE_PANEL_CLIPPED' }] }],
      false,
      true
    ),
    1
  )
})
test('an opted-in report shows the route, not help URLs', { skip }, async (t) => {
  const label = 'Help (https://example.org/account)'
  const x = await compare(
    t,
    '<button title="' + label + '">Go</button>',
    toolbar('Widgets').replace('Secret', label),
    { actionLabels: true }
  )
  const [p] = x.details.paths
  assert.deepEqual([...p.via.map((a) => a.label), p.label], ['view', 'widgets', 'help'])
  assert.doesNotMatch(JSON.stringify(x), /example.org|account/)
})
test(
  'an explicitly linked menu label reveals a CSS-only navigation but cannot operate a form',
  { skip },
  async (t) => {
    const html =
      '<style>#m:not(:checked)+nav{display:none}</style><label for=m><svg width=32 height=32><title>Menu</title><rect width=32 height=32 /></svg></label><input hidden type=checkbox id=m><nav><button>Contents</button></nav>'
    const desktop = '<button>Contents</button>'
    const x = await compare(t, desktop, html)
    assert.equal(x.details.paths[0].via[0].kind, 'menu-label')
    for (const input of [
      '<form>' + html + '</form>',
      html.replace('type=checkbox', 'type=checkbox name=agreement'),
      html.replace('type=checkbox', 'type=checkbox onchange="executed++"'),
    ]) {
      assert.equal((await compare(t, desktop, input)).missing.length, 1)
    }
  }
)
test(
  'a below-fold link requires a real hit after scrolling and stays blocked behind an overlay',
  { skip },
  async (t) => {
    const desktop = '<a href="/news">News</a>'
    const narrow = '<div style="height:3000px"></div><a href="/news">More</a>'
    const x = await compare(t, desktop, narrow)
    assert.equal(x.details.paths[0].via[0].kind, 'scroll')
    assert.equal(
      (await compare(t, desktop, narrow + '<div style="position:fixed;inset:0"></div>')).missing.length,
      1
    )
  }
)
test('an editing restriction does not explain an unrelated hidden form', { skip }, async (t) => {
  const large = '<form><textarea></textarea><button>Contact</button></form>'
  const x = await compare(
    t,
    large,
    large.replace('<form', '<form hidden') + '<p>Editing is not supported on mobile.</p>'
  )
  assert.equal(x.details.unresolved[0].reason, 'hidden')
})

test('match the entire keyboard hint and do not conflate different shortcuts', { skip }, async (t) => {
  const x = await compare(
    t,
    '<button title="Expand (Ctrl +)">+</button><button title="Menu (Ctrl+M)">m</button>',
    '<button aria-controls=panel onclick="panel.hidden=false">Menu</button><nav hidden id=panel><button>Expand Ctrl +</button><button>Menu Ctrl+J</button></nav>'
  )
  assert.equal(x.details.paths.length, 1)
  assert.equal(x.missing.length, 1)
})
test('an unnamed tabbed panel requires independent shortcut and structural evidence', { skip }, async (t) => {
  const sidebar =
    toolbar('Layers')
      .replace('title="Panel of widgets"', 'class="appLayersBox"')
      .replace(
        '<div role="menuitem"  >Layers</div>',
        '<table><tbody><tr role=menuitem><td>Layers</td><td>Ctrl+L</td></tr></tbody></table>'
      )
      .replace('panel.firstElementChild.onpointerup', "panel.querySelector('tr').onpointerup")
      .replace('<button title="Secret"', '<div role=tablist></div><button title="Secret"') +
    '<button title="Layers (Ctrl+L)">L</button>'
  const desktop = '<button title="Secret">Go</button>'
  const result = await compare(t, desktop, sidebar)
  assert.equal(result.missing.length, 0)
  for (const s of [
    sidebar.replace('(Ctrl+L)', '(Ctrl+Shift+L)'),
    sidebar.replace('appLayersBox', 'other'),
    sidebar.replace('role=tablist', 'role=dialog'),
  ]) {
    assert.equal(
      (await compare(t, desktop, s.replace('draw.style.width', 'executed++;draw.style.width'))).missing
        .length,
      1
    )
  }
})
