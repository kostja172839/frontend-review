import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { inspectPage } from '../skills/frontend-review/scripts/browser-checks.mjs'

const { chromium, executablePath } = resolveChromium(process.cwd()) ?? {}
const skip = !chromium ? 'Не найден Playwright с локальным Chromium или Edge' : false
let browser
after(async () => {
  await browser?.close()
})

const header =
  '<!doctype html><html lang="ru"><head><title>Пример</title><meta name="viewport" content="width=device-width"></head>'
async function inspect(markup, prefix = header) {
  browser ??= await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 375, height: 760 },
    serviceWorkers: 'block',
  })
  try {
    await page.route('**/*', (route) => route.abort())
    await page.setContent(prefix + '<body>' + markup + '</body></html>')
    const checks = await inspectPage(page, { width: 375, route: '/SECRET' })
    const rows = Object.fromEntries(checks.map((c) => [c.id, c]))
    const codes = checks.flatMap((c) => c.findings.map((f) => f.code))
    assert.ok(!JSON.stringify(checks).includes('SECRET'))
    assert.equal(await page.evaluate(() => window.clicked), undefined)
    return { rows, codes }
  } finally {
    await page.close()
  }
}

test('detect measured defects without returning page data or activating controls', { skip }, async () => {
  const { rows, codes } = await inspect(
    '<div style="width:700px;height:20px"></div><p style="color:#aaa;background:white">SECRET</p>' +
      '<button id="SECRET" class="SECRET" style="padding:10px" onclick="window.clicked=1"></button>' +
      '<input value="SECRET"><a href="#SECRET" style="display:inline-block;padding:8px"></a>' +
      '<img width="10" height="10" src="data:image/png;base64,AAAA">' +
      '<span role="button">SECRET</span>',
    '<!doctype html><html>'
  )
  for (const code of [
    'HORIZONTAL_SCROLL',
    'LOW_CONTRAST',
    'BUTTON_NAME',
    'LINK_NAME',
    'FIELD_NAME',
    'IMAGE_NAME',
    'BROKEN_IMAGE',
    'NO_TITLE',
    'NO_LANG',
    'NO_VIEWPORT',
    'CUSTOM_TAB',
  ])
    assert.ok(codes.includes(code), code + ' in ' + codes)
  assert.equal(rows.layout.status, 'fail')
  assert.equal(rows.contrast.status, 'warn')
  assert.match(rows.names.findings[0].selector, /nth-child/)
})

test(
  'proper names, decorative alt, local scroll area, readable text and natural focus pass',
  { skip },
  async () => {
    const { codes, rows } = await inspect(
      '<div style="overflow:auto;width:150px"><div style="width:700px">SECRET</div></div>' +
        '<label for="SECRET">SECRET</label><input id="SECRET" value="SECRET">' +
        '<a href="#x"><img alt="SECRET" width="10" height="10"></a><img width="8" height="8" alt="">' +
        '<button aria-label="SECRET"></button><button hidden></button>' +
        '<p style="font-size:26px;color:#888;background:white">SECRET</p>'
    )
    assert.deepEqual(codes, [])
    assert.equal(rows.keyboard.status, 'pass')
    assert.equal(rows.contrast.status, 'pass')
  }
)

test(
  'ignore indeterminate backgrounds and do not claim a keyboard check on text alone',
  { skip },
  async () => {
    const { rows } = await inspect(
      '<p style="background:linear-gradient(white,silver);color:#ccc">SECRET</p>'
    )
    for (const id of ['contrast', 'keyboard', 'names', 'images']) assert.equal(rows[id].status, 'skip', id)
  }
)

test('implicit SVG icons are neither fields nor unnamed standalone controls', { skip }, async () => {
  const icon = '<svg width="20" height="20"><circle cx="10" cy="10" r="5"/></svg>'
  const { rows } = await inspect(
    '<button aria-label="SECRET">' +
      icon +
      '</button><button>' +
      icon +
      '</button><a href="#x">' +
      icon +
      'SECRET</a>'
  )
  assert.deepEqual(
    rows.names.findings.map((f) => f.code),
    ['BUTTON_NAME']
  )
  assert.match(rows.names.findings[0].selector, /button:nth-child\(2\)$/)
  assert.deepEqual(rows.images.findings, [])
})

test('invisible focus and positive tabindex are not marked as passed', { skip }, async () => {
  const { rows, codes } = await inspect(
    '<button tabindex="2">SECRET</button><button style="opacity:0">SECRET</button>'
  )
  assert.ok(codes.includes('TAB_ORDER'))
  assert.ok(codes.includes('INVISIBLE_FOCUS'))
  assert.equal(rows.keyboard.status, 'warn')
})

test('focus inside aria-hidden remains detectable without exposing button text', { skip }, async () => {
  const { rows } = await inspect('<div aria-hidden="true"><button>SECRET</button></div>')
  assert.equal(rows.keyboard.status, 'fail')
  assert.equal(rows.keyboard.findings[0].code, 'HIDDEN_FOCUS')
  assert.match(rows.keyboard.findings[0].steps, /№ 1/)
})

test(
  'foreground alpha is composited, complex backgrounds and disabled controls are ignored',
  { skip },
  async () => {
    const { rows } = await inspect(
      '<p style="color:rgba(0,0,0,.2);background:white">SECRET</p>' +
        '<p style="color:#ccc;background:rgba(0,0,0,.2)">SECRET</p>' +
        '<button disabled style="color:#ccc;background:white">SECRET</button>' +
        '<input type="hidden" name="SECRET">' +
        '<input type="password" aria-label="SECRET">'
    )
    assert.equal(rows.contrast.findings.length, 1)
    assert.match(rows.contrast.findings[0].message, /4,5:1/)
    assert.equal(rows.names.status, 'pass')
  }
)
test('a visible focus proxy must actually change paint on Tab', { skip }, async () => {
  const box = '<label><input style="opacity:0" type="checkbox"><span>SECRET</span></label>'
  const visible = await inspect('<style>input:focus-visible+span{outline:2px solid red}</style>' + box)
  assert.ok(!visible.codes.includes('INVISIBLE_FOCUS'))
  assert.ok((await inspect('<style>span{outline:2px solid red}</style>' + box)).codes.includes('INVISIBLE_FOCUS'))
})

test('retain weak text and numbers beside color glyphs and separators', { skip }, async () => {
  const { rows } = await inspect('<style>p{color:#ccc;background:white}</style>' +
    '<p>🚲</p><p>• <a href="#">SECRET</a> •</p><p>🚲 SECRET</p><p>2</p>')
  assert.equal(rows.contrast.findings.length, 2)
  assert.ok(rows.contrast.findings.every(x => x.measurement.ratio < 4.5))
})
