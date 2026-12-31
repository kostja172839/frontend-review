import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderHtml } from '../skills/frontend-review/scripts/html.mjs'

function report(data, findings = []) {
  const run = {
    route: 'entry',
    width: 390,
    status: 'info',
    desktop: 4,
    initialMissing: 4,
    recovered: 1,
    remaining: 3,
    ...data,
  }
  return renderHtml({
    checks: [{ id: 'responsive', status: 'info', details: { runs: [run] }, findings }],
  })
}

test('recovery paths are collapsed, retain step order and separate limited modes from other gaps', () => {
  const html = report({
    paths: [
      {
        desktop: '#source',
        label: 'Search',
        method: 'panel',
        via: [
          { kind: 'menu', label: 'View', selector: '#open' },
          { kind: 'panel-toggle', label: 'Shapes', selector: '#panel' },
        ],
        target: '#mobile',
      },
    ],
    unresolved: [
      { reason: 'hidden-mode', selector: '#editor' },
      { reason: 'clipped', selector: '#save', left: 424, right: 613, clipLeft: 0, clipRight: 382 },
      { reason: 'other-destination', selector: '#link' },
    ],
  })
  assert.match(html, /<details><summary>Найденные пути · 1 · entry/)
  assert.match(html, /View → Shapes → Search[\s\S]*#source[\s\S]*#open[\s\S]*#panel[\s\S]*#mobile/)
  assert.match(html, /Ограничения режима · 1 · entry[\s\S]*#editor/)
  assert.match(html, /Путь не подтверждён · 2 · entry[\s\S]*424…613 px[\s\S]*0…382 px[\s\S]*#save/)
  assert.match(html, /другой адрес/)
  assert.match(html, /MOBILE_ACTION[\s\S]*не блокирует[\s\S]*--strict/)
  assert.doesNotMatch(html, /Проверки пройдены/)
})

test('findings with identical messages keep their individual attempts and geometry', () => {
  const attempts = [
    { panel: 1, selector: '#root', status: 'opened', kind: 'menu' },
    { panel: 2, parent: 1, selector: '#more', status: 'unchanged', kind: 'details' },
  ]
  const findings = ['#first', '#second'].map((selector, i) => ({
    selector,
    code: 'MOBILE_ACTION',
    level: 'info',
    message: 'Same message',
    recovery: { attempts, reason: 'offscreen', left: 480 + i, right: 500, limited: true },
  }))
  const html = report(
    { paths: [], unresolved: findings.map((x) => ({ selector: x.selector, reason: 'offscreen' })) },
    findings
  )
  assert.match(html, /#first[\s\S]*480…500 px[\s\S]*№ 2 из № 1[\s\S]*#more[\s\S]*#second[\s\S]*481…500 px/)
  assert.match(html, /предел обхода/)
})

test('mobile labels, fallback method names, routes and selectors stay inert in the offline report', () => {
  const bad = '</summary><script>alert(1)</script><img src="local">&\u202e'
  const trigger = { label: bad, kind: bad, selector: bad, status: 'blocked', panel: 1 }
  const obs = { selector: bad, label: bad, reason: bad }
  const html = report(
    {
      route: bad,
      panels: [trigger],
      paths: [{ desktop: bad, target: bad, method: bad, label: bad, via: [trigger] }],
      unresolved: [obs],
    },
    [{ code: 'MOBILE_ACTION', level: 'info', selector: bad, recovery: { ...obs, attempts: [trigger] } }]
  )
  assert.doesNotMatch(html, /<(?:script|img|iframe)\b|\u202e/)
  assert.match(html, /&lt;\/summary&gt;&lt;script&gt;/)
  assert.match(html, /&quot;local&quot;&gt;&amp;�/)
})
