import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { createProbeSession } from '../skills/frontend-review/scripts/probe-session.mjs'
import { probeNavigation } from '../skills/frontend-review/scripts/probe-navigation.mjs'

const runtime = resolveChromium(process.cwd())
test(
  'Mobile menu geometry and disclosures',
  { skip: !runtime && 'Playwright and Chromium required' },
  async (t) => {
    const browser = await runtime.chromium.launch({
      executablePath: runtime.executablePath,
      chromiumSandbox: process.platform === 'win32',
    })
    t.after(() => browser.close())

    async function run(body, observe) {
      const url = new URL('http://127.0.0.1:49197/')
      const replay = new Map([
        [url.href, { contentType: 'text/html; charset=utf-8', body: '<!doctype html>' + body }],
      ])
      const ctx = createProbeSession({ browser, replay, url, width: 390 })
      ctx.observe = observe
      const fresh = ctx.fresh
      let current
      ctx.fresh = async () => {
        if (current) assert.ok(!(await current.evaluate(() => window.unexpected)))
        return (current = await fresh())
      }
      try {
        const { navigation } = await probeNavigation(ctx)
        assert.ok(!navigation.details.interrupted)
        assert.ok(!(await current.evaluate(() => window.unexpected)))
        return navigation
      } finally {
        await ctx.close()
      }
    }

    const panel = (id, label = 'Menu') =>
      '<button onclick="document.getElementById(\'' + id + '\').hidden=false">' + label + '</button>'
    const pair =
      '<aside hidden id="one"><button>One</button></aside><aside hidden id="two"><button>Two</button></aside>'
    await t.test('a newly revealed row clipped vertically requires a non-scrollable ancestor', async () => {
      for (const overflow of ['hidden','clip','auto','scroll']) {
        const result = await run(panel('links') +
          '<nav id="links" hidden style="height:40px;overflow-y:'+overflow+'">' +
          '<a href="/news" style="display:block;height:36px">News</a><a href="/next" style="display:block;padding:18px">More</a></nav>')
        assert.equal(result.findings.some(f => f.code==='MOBILE_MENU_CLIPPED'), /hidden|clip/.test(overflow))
      }
    })
    await t.test('horizontal truncation is checked again after opening', async () => {
      const result = await run(panel('links') +
        '<nav id="links" hidden><a href="/schedule" style="display:block;width:40px;white-space:nowrap;overflow:hidden">Upcoming activities</a></nav>')
      assert.deepEqual(result.findings.map(f => f.code), ['MOBILE_MENU_CLIPPED'])
      assert.ok(result.details.openClip.pixels > 2)
    })
    await t.test('distinct revealed controls and clipped characters', async () => {
      const result = await run(
        panel('one') +
          panel('two') +
          pair +
          '<nav><div style="width:29px;overflow:hidden"><a href="#">Bookmarks</a></div></nav>'
      )
      assert.equal(result.details.opened, 2)
      assert.deepEqual(result.findings.map((f) => f.code).sort(), [
        'MOBILE_MENU_AMBIGUOUS',
        'MOBILE_MENU_CLIPPED',
      ])
      assert.ok(result.details.clipped[0].pixels > 2)
    })
    await t.test('repeated triggers of the same panel and deliberate ellipsis do not count', async () => {
      const result = await run(
        panel('one') +
          panel('one') +
          pair +
          '<nav><div style="width:25px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis"><a href="#">Bookmarks</a></div></nav>'
      )
      assert.equal(result.details.opened, 2)
      assert.deepEqual(result.findings, [])
    })
    const menu = (background, align) =>
      panel('pop', 'Toggle navigation') +
      '<h1 style="position:absolute;top:50px;left:8px;margin:0">Heading</h1>' +
      '<nav hidden id="pop" style="position:absolute;top:50px;left:8px;width:365px;background:' +
      background +
      ';text-align:' +
      align +
      '">' +
      '<a style="display:block;font:24px serif" href="#">Overview</a></nav>'
    const popup =
      '<div role="dialog">Welcome! <button aria-label="Close" onclick="this.parentElement.remove()">×</button></div>'
    await t.test('close a welcome overlay and detect actual text intersection', async () => {
      const seen = []
      const result = await run(popup + menu('transparent', 'left'), async (page) => {
        seen.push(await page.locator('nav:visible').count())
      })
      assert.deepEqual(seen, [0, 1])
      assert.equal(result.details.dismissed, true)
      assert.equal(result.details.opened, 1)
      assert.equal(result.findings[0].code, 'MOBILE_MENU_OVERLAP')
      assert.ok(result.details.collision.width >= 7)
    })
    await t.test('opaque backdrop or distinct text positions prevent false positives', async () => {
      for (const body of [menu('white', 'left'), menu('transparent', 'right')]) {
        const result = await run(body)
        assert.equal(result.details.opened, 1)
        assert.deepEqual(result.findings, [])
      }
    })
    await t.test('no implicit consent, uploads, form controls or payment actions', async () => {
      const deny = '<button onclick="window.unexpected=true">Menu</button>'
      for (const body of [
        '<div role="dialog">Welcome! Accept cookies <button onclick="window.unexpected=true">Close</button></div>',
        '<div role="dialog">Welcome! <button onclick="window.unexpected=true">OK</button></div>',
        '<form>' +
          deny +
          '</form><button data-action="pay" onclick="window.unexpected=true">Toggle menu</button>',
        '<button aria-label="Menu" onclick="window.unexpected=true">Upload</button>',
      ]) {
        const result = await run(body)
        assert.equal(result.details.opened, 0)
        assert.equal(result.details.dismissed, false)
        assert.equal(result.tested, 0)
        assert.deepEqual(result.findings, [])
      }
    })
  }
)
