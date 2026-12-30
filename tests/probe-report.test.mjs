import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderHtml } from '../skills/frontend-review/scripts/html.mjs'
test('offline evidence links are limited to generated files in a relative subdirectory', () => {
  const bad = '"><img src="disk:SECRET" onerror="run()">'
  const sample = {
    tested: 1,
    width: 1366,
    route: 'start',
    status: 'pass',
    incomplete: true,
    evidence: ['probe-ordering-1-ab.png', '../secret.png', bad],
    cases: [{ name: bad, state: { markers: [bad] } }],
  }
  const r = {
    checks: [
      {
        id: 'resilience',
        title: 'Test',
        summary: 'Result',
        status: 'pass',
        findings: [],
        details: { runs: [sample] },
      },
    ],
  }
  const valid = renderHtml(r, 'checks/screens-1')
  assert.ok(valid.includes('href="./checks/screens-1/probe-ordering-1-ab.png"'))
  assert.ok(valid.includes('Частичная проверка'))
  assert.ok(valid.includes('&lt;img'))
  for (const dir of [undefined, '../other', '/network', 'file:/docs', bad]) {
    const html = renderHtml(r, dir)
    assert.ok(html.includes('probe-ordering-1-ab.png'))
    assert.doesNotMatch(html, /<img|href="[^"]*\.png|secret\.png/)
  }
})
