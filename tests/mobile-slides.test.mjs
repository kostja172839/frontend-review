import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { probeSlides } from '../skills/frontend-review/scripts/mobile-slides.mjs'

const runtime = resolveChromium(process.cwd())
const skip = !runtime && 'Local Chromium and Playwright unavailable'
let browser
after(async () => browser?.close())
const root = 'html > :nth-child(2) > :nth-child(1)'
const pair = ['previous slide', 'next slide'].map((name, i) => ({
  name,
  selector: root + ' > :nth-child(' + (i + 2) + ')',
}))
const slider =
  '<div><div style="display:flex"><div class="slide active">SECRET</div>' +
  '<div class="slide">B</div></div><button hidden aria-label="Previous slide"></button>' +
  '<button hidden aria-label="Next slide"></button></div>'
const keys =
  '<script>document.onkeydown=e=>{window.keys.push(e.key);' +
  'document.querySelectorAll(".slide").forEach((el,i)=>el.classList.toggle("active",i===Number(e.key==="ArrowRight")))}</script>'

async function setup(t, html) {
  browser ??= await runtime.chromium.launch({ executablePath: runtime.executablePath, headless: true })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
  t.after(() => page.close())
  let blocked = false
  await page.context().route('**/*', (r) => {
    blocked = true
    return r.abort()
  })
  await page.setContent(
    '<!DOCTYPE html><style>body{margin:0}.slide{display:none}.slide.active{display:block;width:100%;height:220px}</style>' +
      '<script>window.keys=[];window.clicks=0;document.onclick=()=>window.clicks++</script><body>' +
      html
  )
  return { page, stopped: () => blocked }
}

test('carousel proves both directions after a Tab audit focused an unrelated link', { skip }, async (t) => {
  const { page, stopped } = await setup(t, slider + keys + '<a href="#details">Details</a>')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'A')
  const result = await probeSlides(page, pair, stopped)
  assert.deepEqual(
    result.map((s) => s.method),
    ['key-prev', 'key-next']
  )
  assert.notEqual(result[0].target, result[1].target)
  assert.doesNotMatch(JSON.stringify(result), /secret|active|\.slide/i)
  assert.deepEqual(await page.evaluate(() => [window.clicks, ...window.keys]), [
    0,
    'Tab',
    'ArrowRight',
    'ArrowLeft',
  ])
})

test('skip editors and repeated or untrusted labels before input', { skip }, async (t) => {
  const { page, stopped } = await setup(t, slider + keys + '<input value="keep">')
  await page.locator('input').focus()
  assert.deepEqual(await probeSlides(page, pair, stopped), [])
  await page.locator('input').blur()
  assert.deepEqual(await probeSlides(page, [pair[0], pair[0]], stopped), [])
  assert.deepEqual(await probeSlides(page, [{ name: 'next slide', selector: '.other' }], stopped), [])
  assert.deepEqual(await probeSlides(page, [{ ...pair[1], name: 'next payment' }], stopped), [])
  assert.deepEqual(await page.evaluate(() => [window.clicks, ...window.keys]), [0])
})

test('unrelated changes and blocked requests cannot recover a missing control', { skip }, async (t) => {
  const { page, stopped } = await setup(t, slider)
  await page.evaluate(() => {
    document.onkeydown = () => (document.title = 'next slide')
  })
  assert.deepEqual(await probeSlides(page, pair, stopped), [])
  await page.evaluate(() => {
    document.onkeydown = () => {
      document.querySelectorAll('.slide').forEach((n) => n.classList.toggle('active'))
      fetch('https://example.invalid/blocked').catch(() => {})
    }
  })
  assert.deepEqual(await probeSlides(page, pair, stopped), [])
  assert.equal(stopped(), true)
})

test('do not send keys to a modal, a mismatched peer or an obscured deck', { skip }, async (t) => {
  const { page, stopped } = await setup(t, slider + keys + '<dialog open>Confirm</dialog>')
  assert.deepEqual(await probeSlides(page, pair, stopped), [])
  await page.evaluate(() => document.querySelector('dialog').remove())
  assert.deepEqual(
    await probeSlides(page, [{ ...pair[0], selector: root + ' > :nth-child(1)' }, pair[1]], stopped),
    []
  )
  await page.addStyleTag({ content: 'body::after{content:"";position:fixed;inset:0;background:#fff}' })
  assert.deepEqual(await probeSlides(page, pair, stopped), [])
  assert.deepEqual(await page.evaluate(() => [window.clicks, ...window.keys]), [0])
})

test(
  'a snap deck starts at the first page after Tab and verifies the adjacent hit target',
  { skip },
  async (t) => {
    const { page, stopped } = await setup(
      t,
      '<main role="application"><style>html{scroll-snap-type:y mandatory}.slides>div{height:100vh;scroll-snap-align:start}section{height:100%}</style>' +
        '<div class="slides"><div><section class="present">A</section></div>' +
        '<div><section>B<a href="#more">More</a></section></div></div></main>' +
        '<script>window.addEventListener("scroll",()=>document.querySelectorAll("section").forEach((n,i)=>' +
        'n.classList.toggle("present",i===Math.round(scrollY/innerHeight))))</script>'
    )
    await page.keyboard.press('Tab')
    await page.waitForFunction(
      () => window.scrollY > 0 && document.querySelector('section.present a'),
      null,
      { timeout: 2000 }
    )
    const selector = root + ' > :nth-child(4) > :nth-child(1)'
    const result = await probeSlides(page, [{ selector, name: 'next slide' }], stopped)
    assert.deepEqual(
      result.map((s) => s.method),
      ['scroll-next']
    )
    assert.deepEqual(await page.evaluate(() => [scrollY, window.clicks, ...window.keys]), [0, 0])
  }
)
