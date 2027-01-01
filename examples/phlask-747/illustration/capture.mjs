// Usage: node capture.mjs [path/to/built/fixture]
// Run after the PHLASK-747 local fixture setup and node build.mjs.
// The supplied fixture must have Playwright installed and before/after subdirectories.
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(process.argv[2] || join(here, '..'))
const local = createRequire(join(root, 'package.json'))
const { chromium } = local('playwright')
const browser = await chromium.launch({ executablePath: process.env.FR_CHROMIUM || chromium.executablePath() })
const viewport = { width: 390, height: 844 }
const clip = { x: 0, y: 0, width: 390, height: 272 }
const contexts = { deviceScaleFactor: 1, offline: true, serviceWorkers: 'block' }
const shots = {}
const evidence = { viewport, clip, mode: 'narrow, mouse', browser: browser.version(), playwright: local('playwright/package.json').version, builds: {} }
try {
  for (const [label, revision] of [['before', '573c1aa'], ['after', '9786bab']]) {
    const context = await browser.newContext({ ...contexts, viewport })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', err => errors.push(err.message))
    await page.goto(pathToFileURL(join(root, label, 'index.html')).href)
    assert.ok((await page.title()).includes(revision))
    await page.evaluate(() => document.fonts.ready)
    await page.locator('[data-cy=mobile-head-search-button]').click()
    await page.locator('input[role=combobox]').waitFor({ state: 'visible' })
    await page.waitForTimeout(450)
    await page.locator('[data-cy=head-sidebar-button]').click()
    const about = page.locator('[data-cy=sidebar-about-button]')
    await about.waitFor({ state: 'visible' })
    await page.waitForTimeout(580)
    const hit = await about.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      const center = { x: x + width / 2, y: y + height / 2 }
      const recipient = document.elementFromPoint(center.x, center.y)
      return { center, target: node.contains(recipient) ? 'About' : recipient?.closest('.phlaskSearch') ? 'Search' : 'other' }
    })
    assert.deepEqual(errors, [])
    assert.equal(hit.target, label === 'before' ? 'Search' : 'About')
    evidence.builds[label] = { revision, ...hit }
    await page.screenshot({path: join(here, label + '-full.png')})
    shots[label] = await page.screenshot({ clip, path: join(here, label + '-detail.png') })
    await context.close()
  }
  const context = await browser.newContext({ ...contexts, viewport: { width: 860, height: 420 } })
  const page = await context.newPage()
  const layout = `<!doctype html>
  <meta charset="utf-8">
  <title>Search → Menu · PHLASK #747</title>
  <style>
    * { box-sizing: border-box }
    body { margin: 0; background: #101e30; color: #f7fbff; font-family: "Segoe UI", Arial, sans-serif; padding: 0 28px }
    header { height: 68px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #354357 }
    h1 { margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -.5px }
    h1 span { color: #6dd1ff; padding: 0 6px }
    aside { font-size: 16px; color: #bdcfe1; letter-spacing: .15px }
    main { display: grid; grid-template-columns: 390px 390px; gap: 24px }
    figure { margin: 0 }
    figcaption { display: flex; height: 54px; gap: 10px; align-items: center; font-size: 19px; font-weight: 600 }
    figcaption::before { content: ''; width: 4px; height: 18px; background: #ffad86 }
    figure + figure figcaption::before { background: #62ddba }
    code { margin-left: auto; font: 15px Consolas, monospace; color: #a4bad2 }
    img { display: block }
  </style>
  <header><h1>Search <span>→</span> Menu</h1><aside>Local fixture &nbsp;·&nbsp; 390 × 844 px</aside></header>
  <main>
    ${['before', 'after'].map(key => `<figure>
      <figcaption>${key === 'before' ? 'Before' : 'After'} #747 <code>${evidence.builds[key].revision}</code></figcaption>
      <img alt="${key} #747" src="data:image/png;base64,${shots[key].toString('base64')}">
    </figure>`).join('')}
  </main>`
  await page.setContent(layout)
  await page.evaluate(() => Promise.all(Array.from(document.images, img => img.decode())))
  for (const [index, label] of ['before', 'after'].entries()) {
    const img = page.locator('img').nth(index)
    const bounds = await img.boundingBox()
    assert.equal(bounds.width, clip.width)
    assert.equal(bounds.height, clip.height)
    // Both PNGs must exactly match fresh screenshots of the rendered regions.
    const rendered = await page.screenshot({clip: bounds})
    assert.ok(shots[label].equals(rendered), label + ' image changed')
  }
  await page.screenshot({path: join(here, 'PHLASK-747-comparison.png')})
  writeFileSync(join(here, 'capture.json'), JSON.stringify(evidence, null, 2) + '\n')
  await context.close()
  console.log(evidence)
} finally {
  await browser.close()
}
