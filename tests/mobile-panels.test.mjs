import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { reviewBrowser } from '../skills/frontend-review/scripts/browser.mjs'
import { snapshotActions, inspectMobile } from '../skills/frontend-review/scripts/mobile-panels.mjs'

const runtime = resolveChromium(process.cwd())
const skip = !runtime && 'Локальный Chromium и Playwright недоступны'
let browser
after(async () => browser?.close())
async function probe(t, html, names, verify) {
  browser ??= await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  t.after(() => page.close())
  const forwarded = []
  await page.context().route('**/*', (r) => {
    forwarded.push(r.request().method())
    return r.abort()
  })
  await page.setContent(
    '<!doctype html><meta name="viewport" content="width=device-width"><script>window.activated=[]</script><body>' +
      html
  )
  const desktop = names.map((name, i) => ({
    name,
    explicit: true,
    selector: 'button:nth-child(' + (i + 1) + ')',
  }))
  const result = await inspectMobile(page, desktop, await snapshotActions(page))
  assert.deepEqual(forwarded, [], 'no network request may escape the panel probe')
  assert.deepEqual(await page.evaluate(() => window.activated), [], 'unsafe action activated')
  if (verify) await verify(page)
  assert.doesNotMatch(JSON.stringify(result), /SECRET/i)
  return result.details
}

test(
  'a lazily imported panel loads its JS from disk with no live requests',
  { skip, timeout: 30000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'fr-lazy-panel-'))
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
    writeFileSync(
      join(root, 'index.html'),
      '<!doctype html><meta name="viewport" content="width=device-width">' +
        '<style>@media(max-width:500px){#desk{display:none}}</style>' +
        '<button id="desk" title="Orders">Orders</button>' +
        '<button aria-controls="panel" onclick="import(\'./drawer.js\')">Menu</button><nav id="panel" hidden></nav>'
    )
    writeFileSync(
      join(root, 'drawer.js'),
      'const nav=document.querySelector("nav");nav.hidden=false;nav.innerHTML="<button>Orders</button>"'
    )
    const checks = await reviewBrowser({ root }, {}, {}, [])
    const result = checks.find((c) => c.id === 'responsive')
    assert.equal(result.status, 'pass')
    assert.equal(result.details.runs[0].recovered, 1)
  }
)

test(
  'visible triggers still reveal clipped popups when no desktop action is missing',
  { skip },
  async (t) => {
    const result = await probe(
      t,
      '<button aria-label="Settings" aria-haspopup="menu" onclick="panel.hidden=!panel.hidden;this.setAttribute(\'aria-controls\',\'panel\')">Settings</button>' +
        '<div hidden id="panel" role="menu" style="position:fixed;left:300px;width:210px"><button role="menuitem">Account</button></div>',
      ['settings'],
      async (page) => assert.equal(await page.locator('#panel').isVisible(), false)
    )
    assert.equal(result.initialMissing, 0)
    assert.equal(result.panels[0].overflowPx, 120)
  }
)

test('one icon label does not hide a missing text action in a mixed toolbar', { skip }, async (t) => {
  browser ??= await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  t.after(() => page.close())
  await page.setContent('<button title="Guide">?</button><button>Search</button><button>Compare</button>')
  const desktop = await snapshotActions(page)
  await page.setContent(
    '<button title="Guide">?</button><details><summary>More</summary><button>Search</button></details>'
  )
  const { details, missing } = await inspectMobile(page, desktop, await snapshotActions(page))
  assert.equal(details.remaining, 0)
  assert.deepEqual(details.textActions, { desktop: 2, initialMissing: 2, recovered: 1, remaining: 1 })
  assert.equal(missing.length, 1)
  assert.doesNotMatch(JSON.stringify(details), /Search|Compare/i)
})

test(
  'disclosure menu and nested summary reveal matching text without clicking the action',
  { skip },
  async (t) => {
    const details = await probe(
      t,
      '<button aria-controls="SECRET" aria-expanded="false" onclick="document.querySelector(\'nav\').hidden=false">Menu</button>' +
        '<nav hidden id="SECRET"><details><summary>Options</summary><button onclick="activated.push(1)">Secret</button></details></nav>',
      ['secret']
    )
    assert.deepEqual([details.initialMissing, details.recovered, details.remaining], [1, 1, 0])
    assert.deepEqual(
      details.panels.map((p) => [p.kind, p.status, p.recovered, p.parent]),
      [
        ['aria-controls', 'opened', 0, undefined],
        ['details', 'opened', 1, 1],
      ]
    )
  }
)

test(
  'short button names resolve to labelled sibling regions without CSS conventions',
  { skip },
  async (t) => {
    const result = await probe(
      t,
      '<main><header><button type="button" onclick="a.hidden=!a.hidden">Tools</button>' +
        '<button type="button" onclick="b.hidden=!b.hidden">Layers</button></header>' +
        '<aside id="a" hidden aria-label="Tools inventory"><button title="SECRET">One</button></aside>' +
        '<section id="b" hidden><h3>Layers</h3><button title="Archive">Two</button></section></main>',
      ['secret', 'archive', 'missing']
    )
    assert.equal(result.remaining, 1)
    assert.equal(result.recovered, 2)
    assert.deepEqual(
      result.panels.map((p) => p.kind),
      ['named-region', 'named-region']
    )
  }
)

test('native popover and aria-haspopup with dynamically inserted menu', { skip }, async (t) => {
  const result = await probe(
    t,
    '<button popovertarget="hidden-menu">Palette</button><div id="hidden-menu" popover><button>Red</button></div>' +
      '<button aria-haspopup="menu" onclick="const n=document.createElement(\'nav\');n.innerHTML=\'<button>Blue</button>\';document.body.append(n)">Colors</button>',
    ['red', 'blue']
  )
  assert.equal(result.recovered, 2)
  assert.deepEqual(
    result.panels.map((p) => p.kind),
    ['popover', 'aria-haspopup']
  )
})

test(
  'hidden, disabled, transparent, off-canvas and inert copies do not resolve missing actions',
  { skip },
  async (t) => {
    const result = await probe(
      t,
      '<button aria-controls="a" onclick="a.hidden=false">Menu</button><nav id="a" hidden>' +
        '<button aria-hidden="true">A</button><button inert>B</button><button disabled>C</button>' +
        '<button style="opacity:0">D</button><button style="transform:translateX(-700px)">E</button>' +
        '<button hidden>F</button><button style="visibility:hidden">G</button></nav>',
      [...'abcdefg']
    )
    assert.equal(result.recovered, 0)
    assert.equal(result.remaining, 7)
  }
)

test(
  'no activation of submit, form, payment, logout, destructive, linked or disabled buttons',
  { skip },
  async (t) => {
    const risk = ' aria-expanded="false" aria-controls="a" onclick="activated.push(1)"'
    const result = await probe(
      t,
      '<nav hidden id="a"><button>Action</button></nav>' +
        ['Опубликовать', 'DELETE', 'Pay', 'Sign out', 'Купить', 'Отправить', 'Submit', 'Оформить заказ']
          .map((s) => '<button' + risk + '>' + s + '</button>')
          .join('') +
        '<form><button' +
        risk +
        '>Menu</button></form><button type="submit"' +
        risk +
        '>Menu</button>' +
        '<a href="#x" role="button"' +
        risk +
        '>Options</a><button disabled' +
        risk +
        '>Menu</button>' +
        '<button' +
        risk +
        ' aria-label="Delete">Menu</button><button onclick="activated.push(1)">Unrelated</button>',
      ['action']
    )
    assert.equal(result.panels.length, 0)
    assert.ok(result.excluded >= 10)
    assert.equal(result.remaining, 1)
  }
)

test(
  'a replaced node and a changed label are never activated through a stale selector',
  { skip },
  async (t) => {
    const result = await probe(
      t,
      '<button id="opener1" aria-controls="a">Menu</button>' +
        '<nav id="a" hidden><button>Help</button></nav><button id="b" aria-controls="d" onclick="activated.push(1)">Filters</button>' +
        '<button id="c" aria-controls="d" onclick="activated.push(2)">Tools</button><nav id="d" hidden><button>Missing</button></nav>' +
        '<script>opener1.onclick=()=>{a.hidden=!a.hidden;b.replaceWith(b.cloneNode(true));c.textContent="Save"}</script>',
      ['help', 'missing']
    )
    assert.equal(result.remaining, 1)
    assert.equal(result.panels.filter((p) => p.status === 'unverified').length, 2)
  }
)

test(
  'block GET, POST and top-level navigation and refuse matches on a blocked probe',
  { skip },
  async (t) => {
    const result = await probe(
      t,
      "<button aria-controls=\"a\" onclick=\"a.hidden=false;fetch('http://127.0.0.1:7901/no').catch(()=>{});fetch('http://127.0.0.1:7901/no',{method:'POST'}).catch(()=>{})\">Show menu</button>" +
        '<nav id="a" hidden><button>Help</button></nav>',
      ['help']
    )
    assert.equal(result.panels[0].status, 'blocked')
    assert.equal(result.remaining, 1)
    const nav = await probe(
      t,
      '<button aria-controls="a" onclick="a.hidden=false;location.href=\'http://127.0.0.1:7901/no\'">Filters</button><nav id="a" hidden><button>Help</button></nav>',
      ['help']
    )
    assert.equal(nav.remaining, 1)
    assert.equal(nav.excluded, 1)
  }
)

test(
  'named panel and text-only mobile fallback, evidence and clipped drawer in full browser report',
  { skip, timeout: 30000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'fr-panels-'))
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
    const evidence = join(root, 'screens')
    writeFileSync(
      join(root, 'index.html'),
      '<!DOCTYPE html><html lang="en"><title>Trial</title><meta name="viewport" content="width=device-width">' +
        '<style>aside{display:none}@media(max-width:500px){main{display:none}aside{display:block}}</style>' +
        '<body><main><button>SECRET</button></main><aside><button aria-controls="secret" onclick="document.querySelector(\'nav\').hidden=false">Menu</button>' +
        '<nav hidden id="secret" style="position:fixed;top:50px;left:0;width:640px"><button>Secret</button><button style="float:right">Close</button></nav></aside>'
    )
    const checks = await reviewBrowser({ root }, {}, { evidence }, [])
    const check = checks.find((c) => c.id === 'responsive')
    assert.equal(check?.status, 'warn')
    assert.deepEqual(
      check.findings.map((f) => f.code),
      ['MOBILE_PANEL_CLIPPED']
    )
    const [run] = check.details.runs
    assert.equal(run.width, 390)
    assert.equal(run.labels, 'text')
    assert.equal(run.remaining, 0)
    assert.equal(run.recovered, 1)
    assert.equal(run.panels[0].overflowPx, 250)
    assert.ok(existsSync(join(evidence, run.panels[0].evidence)))
    assert.doesNotMatch(JSON.stringify(checks), /SECRET/i)
  }
)
