import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveChromium } from '../skills/frontend-review/scripts/launch.mjs'
import { reviewBrowser } from '../skills/frontend-review/scripts/browser.mjs'
import { dataRequest } from '../skills/frontend-review/scripts/browser-witness.mjs'

test('keep RPCs, JSON and fetch data, exclude files that are not APIs', () => {
  for (const path of ['/v1/items', '/a.json', '/x.svg/data', '/list.csv'])
    assert.equal(dataRequest('xhr', path), true)
  for (const path of ['/icon.svg', '/x.WOFF2', '/hero.AVIF'])
    assert.equal(dataRequest('fetch', path), false)
  assert.equal(dataRequest('document', '/api'), false)
})

const options = { skip: !resolveChromium(process.cwd()) }
async function run(t, content) {
  const root = mkdtempSync(join(tmpdir(), 'evidence-'))
  t.after(() => rmSync(root, {recursive:true, force:true, maxRetries:3}))
  writeFileSync(join(root, 'index.html'), '<!doctype html><html lang="en"><meta charset="utf-8"><title>Orders</title><body>' + content)
  writeFileSync(join(root, 'art.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>')
  writeFileSync(join(root, 'catalog.json'), '{"value":1}')
  const checks = await reviewBrowser({ root }, {}, {}, [])
  assert.equal(checks.some(c => c.status === 'error'), false)
  assert.doesNotMatch(JSON.stringify(checks), /PRIVATE/)
  return Object.fromEntries(checks.map(c => [c.id, c]))
}

test('replay distinguishes a working search filter from an unrelated missing anchor', options, async t => {
  const checks = await run(t, '<a href="#PRIVATE">Filter</a><a href="#missing">Jump</a>' +
    '<input type=search aria-label="Find"><script>addEventListener("hashchange",()=>{' +
    'if(location.hash==="#PRIVATE") document.querySelector("input").value=location.hash.slice(1)})</script>')
  assert.equal(checks.links.findings.length, 1)
  assert.match(checks.links.findings[0].message, /— 1\./)
})

for (const [mode, expected] of [['image','skip'], ['feedback','pass'], ['silent','warn']]) {
  test('fault injection: ' + mode, options, async t => {
    const checks = await run(t, '<main>Orders</main><script>fetch("/' +
      (mode === 'image' ? 'art.svg' : 'catalog.json') + '").then(r=>{' +
      (mode === 'feedback' ? 'if (!r.ok) document.querySelector("main").textContent="服务器错误"' : '') +
      '})</script>')
    assert.equal(checks.recovery.status, expected)
    if (expected === 'warn') assert.equal(checks.recovery.findings[0].code,'API_FEEDBACK')
  })
}

test('a fetch blocked by the static file policy stays a harness warning', options, async t => {
  const checks=await run(t, '<main>Player</main><script>fetch("/sound.wav")</script>')
  assert.equal(checks.network.status,'warn')
  assert.equal(checks.recovery.status,'skip')
})
