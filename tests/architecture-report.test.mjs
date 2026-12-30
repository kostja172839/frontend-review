import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { renderHtml } from '../skills/frontend-review/scripts/html.mjs'
import { indexChunks, attachChunkEvidence } from '../skills/frontend-review/scripts/chunk-evidence.mjs'

test('chunk corroboration uses only files in the manifest and the reviewed source inventory', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'frontend-map-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const root = join(temp, 'project')
  const dist = join(temp, 'dist')
  mkdirSync(join(dist, 'assets'), { recursive: true })
  const map = (name, sources) =>
    writeFileSync(
      join(dist, 'assets', name + '.js.map'),
      JSON.stringify({
        version: 3,
        sources,
        sourcesContent: ['non-public test body'],
      })
    )
  map('main', [
    '../../project/client.ts',
    '../../project/module.ts',
    '../../project/other.ts',
    'https://invalid/data',
    '../../../outside.ts',
  ])
  map('lazy', ['../../project/lazy.ts'])
  map('orphan', ['../../project/orphan.ts'])
  writeFileSync(join(dist, 'assets', 'bad.js.map'), '{broken')
  const chunk = (id) => ({ kind: 'js', file: 'assets/' + id + '.js' })
  const manifest = {
    initial: { files: [chunk('main'), chunk('bad'), chunk('../../outside')] },
    routes: [{ files: [chunk('lazy')] }],
  }
  const files = ['client', 'module', 'lazy', 'orphan'].map((k) => ({ path: k + '.ts' }))
  const side = indexChunks(dist, root, manifest, files)
  assert.deepEqual([...side.keys()].sort(), ['client.ts', 'lazy.ts', 'module.ts'])
  const contract = (host, source, delivery = 'bundled') => ({
    host,
    file: 'client.ts',
    before: { source },
    after: { source },
    delivery,
  })
  const details = {
    contracts: [
      contract('до', 'module.ts'),
      contract('после', 'module.ts'),
      contract('после', 'lazy.ts'),
      contract('после', 'module.ts', 'federation'),
      contract('после', 'orphan.ts'),
    ],
  }
  attachChunkEvidence(details, { before: side, after: side })
  assert.deepEqual(details.sameChunk, { before: 1, after: 1 })
  assert.deepEqual(
    details.contracts.map((c) => !!c.sameChunk),
    [true, true, false, false, false]
  )
  assert.doesNotMatch(JSON.stringify(details), /non-public|https|outside|assets/)
  const skipped = { contracts: [contract('до', 'module.ts')] }
  attachChunkEvidence(skipped, { after: side })
  assert.equal(skipped.sameChunk, undefined)
})

test('inferred rollout, unreachable pairs and panel evidence render offline without markup injection', () => {
  const raw = '<img src=x onerror=alert()>'
  const html = renderHtml({
    checks: [
      {
        id: 'rollout',
        status: 'pass',
        title: 'Imports',
        details: {
          method: 'static',
          kind: 'esm',
          delivery: { kind: 'bundled', reason: raw, evidence: [raw], diagnosticMismatches: 1 },
          sameChunk: { before: 1, after: 1 },
          pairs: [{ host: 'до', remote: 'после', covered: false, status: 'fail' }],
          contracts: [
            {
              host: 'до',
              file: raw,
              provider: raw,
              delivery: 'bundled',
              before: { status: 'pass' },
              after: { status: 'fail', reason: raw },
            },
          ],
        },
      },
      {
        id: 'responsive',
        status: 'pass',
        title: 'Mobile',
        details: {
          runs: [
            {
              route: raw,
              width: 390,
              desktop: 6,
              initialMissing: 3,
              recovered: 3,
              remaining: 0,
              summary: 'OK',
              status: 'pass',
              panels: [{ status: 'opened', selector: raw, evidence: raw, kind: raw, recovered: 3 }],
            },
          ],
        },
      },
    ],
  })
  assert.doesNotMatch(html, /<img|<script|class="badge fail"/)
  assert.match(html, /&lt;img/)
  assert.match(html, /Вне поставки/)
  assert.match(html, /Через панели/)
})
