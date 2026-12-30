import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderHtml } from '../skills/frontend-review/scripts/html.mjs'

test('report is offline and escapes project, adapter and analysis data', () => {
  const raw = '</style><script src="//example"></script><img src=x onerror="a">&\''
  const report = {
    project: raw,
    version: raw,
    base: raw,
    head: raw,
    changes: [raw],
    notes: [raw],
    impact: { chains: [{ file: raw, chain: ['app.ts', raw], kind: 'entry' }], tests: [raw], unparsed: [raw] },
    checks: [
      {
        id: 'rollout',
        title: raw,
        summary: raw,
        status: raw,
        findings: [{ level: raw, code: raw, file: raw, line: raw, message: raw }],
        details: { pairs: [{ host: raw, remote: raw, reason: raw }], windows: [{ name: raw, hosts: [raw] }] },
      },
      { id: 'bundle', status: 'fail', details: { routes: [{ key: raw, limit: raw }] } },
      { id: '__proto__', status: 'constructor', title: raw },
    ],
  }
  const html = renderHtml(report)
  assert.doesNotMatch(html, /<(script|img|link|iframe)\b|\bsrc=["']|url\(/i)
  assert.match(html, /&lt;\/style&gt;&lt;script src=&quot;\/\/example/)
  assert.match(html, /&amp;&#39;/)
  assert.match(html, /default-src 'none'/)
  assert.equal(renderHtml(report), html)
})

test('empty sections and skipped checks do not imply successful verification', () => {
  assert.match(renderHtml({}), /Нет результатов/)
  const html = renderHtml({
    impact: {},
    checks: ['bundle', 'race', 'rollout'].map((id) => ({ id, status: 'skip' })),
  })
  assert.doesNotMatch(html, /undefined|null|Проверки пройдены|<table/)
  assert.match(html, /Пропущено/)
})

test('measurement without a budget stays neutral, scenarios are named and escaped', () => {
  const input = {
    notes: ['Область проверки', 'Ограничения'],
    checks: [
      { id: 'bundle', status: 'pass', details: { initial: { before: 3, after: 8, delta: 5, limit: null } } },
      { id: 'race', status: 'pass', details: { scenarios: [{ name: 'Ответ A < B', status: 'pass' }] } },
    ],
  }
  const html = renderHtml(input)
  assert.match(html, /Замер без лимитов/)
  assert.doesNotMatch(html, /Проверки пройдены/)
  assert.match(html, /Ответ A &lt; B/)
  assert.match(html, /<aside><p>Область проверки<\/p>/)
  input.checks[1].details.scenarios[0].status = 'fail'
  assert.match(renderHtml(input), /Есть ошибки/)
})

test('budgets, versions, race and change paths remain visible together', () => {
  const html = renderHtml({
    impact: { chains: [{ file: 'index.ts', chain: ['main.ts', 'index.ts'], kind: 'lazy' }] },
    checks: [
      {
        id: 'bundle',
        status: 'fail',
        details: {
          entry: 'home',
          initial: { before: 3, after: 8, delta: 5, limit: 4, overBudget: true },
          routes: [{ key: 'orders', state: 'added', after: 123 }],
        },
      },
      {
        id: 'rollout',
        status: 'warn',
        details: {
          pairs: [{ host: 'web1', remote: 'widget2', status: 'unknown', covered: true }],
          windows: [{ name: 'Откат', status: 'fail', blockers: [{ host: 'web1', remote: 'widget2' }] }],
        },
      },
      { id: 'race', status: 'pass', details: { scanned: 3, unreadable: 0, completed: 5 } },
    ],
  })
  for (const text of [
    '+5',
    'Превышен',
    'orders',
    'Нет пары',
    'web1 × widget2',
    'Откат',
    'Выполнено сценариев',
    'main.ts',
    'index.ts',
  ]) {
    assert.ok(html.includes(text), text)
  }
})
