import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { reviewBundle } from '../skills/frontend-review/scripts/bundle.mjs'
import { parse } from '../skills/frontend-review/scripts/parse.mjs'

const bytes = (s) => gzipSync(s, { level: 9 }).length
const big = Array.from({ length: 300 }, (_, i) => String(i * 5279)).join(',')
const source = {
  path: 'src/app.tsx',
  changed: true,
  before: 'const go = () => import("./Chart")',
  after: 'import "./main.css"\nimport Chart from "./Chart"',
}

function dist(t, edit = () => {}, rootManifest = false) {
  const dir = mkdtempSync(join(tmpdir(), 'frontend-review-vite-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const graph = {
    'index.html': { file: 'entry.js', isEntry: true, imports: ['base'], dynamicImports: ['a', 'b', 'base'] },
    base: { file: 'base.js', css: ['base.css'], imports: ['index.html'] },
    a: { file: 'a.js', css: ['a.css', 'base.css'], imports: ['base', 'shared'], dynamicImports: ['dialog'] },
    b: { file: 'b.js', imports: ['shared'] },
    shared: { file: 'shared.js', css: ['shared.css'], imports: ['base'] },
    dialog: { file: 'dialog.js', css: ['a.css'], imports: ['shared'], dynamicImports: ['a'] },
  }
  const files = Object.fromEntries(
    Object.values(graph)
      .flatMap((c) => [c.file, ...(c.css ?? [])])
      .map((name) => [name, name])
  )
  edit(graph, files)
  mkdirSync(join(dir, '.vite'))
  writeFileSync(join(dir, rootManifest ? 'manifest.json' : '.vite/manifest.json'), JSON.stringify(graph))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  return dir
}

test('one cache per route, recursive lazy paths, deduplication and cycles', async (t) => {
  const out = await reviewBundle({
    baseDist: dist(t),
    headDist: dist(t, undefined, true),
    maxGrowth: 0,
    maxRouteGrowth: 0,
  })
  assert.equal(out.status, 'pass')
  const { initial, routes, afterBuild } = out.details
  assert.equal(
    initial.after,
    ['entry.js', 'base.js', 'base.css'].map(bytes).reduce((a, b) => a + b)
  )
  const shared = bytes('shared.js') + bytes('shared.css')
  assert.deepEqual(Object.fromEntries(routes.map((r) => [r.key, r.after])), {
    a: bytes('a.js') + bytes('a.css') + shared,
    b: bytes('b.js') + shared,
    'a → dialog': bytes('dialog.js'),
  })
  assert.equal(afterBuild.initial.css, bytes('base.css'))
  assert.deepEqual(afterBuild.initial.files.find((f) => f.file === 'base.css').via, ['index.html', 'base'])
})

test('route budget applies to each incremental size, not their sum', async (t) => {
  const change = bytes(big) - bytes('shared.css')
  const ctx = {
    baseDist: dist(t),
    headDist: dist(t, (g, f) => {
      f['shared.css'] = big
    }),
    maxGrowth: 0,
  }
  assert.equal((await reviewBundle({ ...ctx, maxRouteGrowth: change })).status, 'pass')
  const out = await reviewBundle({ ...ctx, maxRouteGrowth: change - 1 })
  assert.equal(out.status, 'fail')
  assert.equal(out.findings.filter((f) => f.code === 'route-budget').length, 2)
  assert.equal(out.details.routes.find((r) => r.key === 'a → dialog').delta, 0)
})

test('startup regression and line number with builds', async (t) => {
  const out = await reviewBundle({
    baseDist: dist(t),
    headDist: dist(t, (g, f) => {
      f['entry.js'] = big
    }),
    maxGrowth: 1,
    files: [source],
    parse,
  })
  assert.equal(out.status, 'fail')
  assert.equal(out.details.initial.delta, bytes(big) - bytes('entry.js'))
  assert.equal(out.findings.find((f) => f.code === 'dynamic-to-static').line, 2)
  assert.ok(out.findings.some((f) => f.code === 'initial-budget'))
})

test('new and missing routes never get a fake zero baseline', async (t) => {
  const headDist = dist(t, (g) => {
    g.c = g.b
    delete g.b
    g['index.html'].dynamicImports = ['a', 'c']
  })
  const out = await reviewBundle({ baseDist: dist(t), headDist, maxRouteGrowth: 0 })
  assert.equal(out.status, 'warn')
  assert.deepEqual(
    out.details.routes.filter((r) => r.delta === null).map((r) => r.state),
    ['removed', 'added']
  )
  const snapshot = await reviewBundle({ headDist })
  assert.equal(snapshot.details.initial.delta, null)
  assert.ok(
    snapshot.details.routes.every((r) => r.state === 'snapshot' && r.before === null && r.delta === null)
  )
})

test('source-only warning requires a changed runtime import', async () => {
  const out = await reviewBundle({ files: [source], parse })
  assert.equal(out.status, 'warn')
  assert.equal(out.findings[0].file, source.path)
  assert.equal(out.findings[0].line, 2)
  for (const after of [
    'import type Chart from "./Chart"',
    'import { type Chart } from "./Chart"',
    '// import "./Chart"',
    'import "./Other"',
  ]) {
    assert.equal((await reviewBundle({ files: [{ ...source, after }], parse })).status, 'skip')
  }
  const before = 'import "./Chart"\n' + source.before
  assert.equal((await reviewBundle({ files: [{ ...source, before }], parse })).status, 'skip')
  assert.equal((await reviewBundle({ maxGrowth: 0 })).status, 'warn')
})

test('reject invalid dist, unsupported files and broken nested imports', async (t) => {
  const malformed = dist(t)
  writeFileSync(join(malformed, '.vite', 'manifest.json'), '{')
  for (const headDist of [
    malformed,
    join(dist(t), 'missing'),
    dist(t, (g) => {
      g.dialog.file = '../outside.js'
    }),
    dist(t, (g, f) => {
      g.a.file = 'file.wasm'
      f['file.wasm'] = 'wasm'
    }),
    dist(t, (g) => {
      delete g.dialog
    }),
    dist(t, (g) => {
      g.a.imports = null
    }),
    dist(t, (g) => {
      g.a.isEntry = true
    }),
  ]) {
    const out = await reviewBundle({ headDist })
    assert.equal(out.status, 'fail')
    assert.equal(out.findings[0].code, 'invalid-build')
  }
})

test('multi-page builds require an explicit common entry', async (t) => {
  const second = (graph, files) => {
    graph['admin.html'] = { file: 'admin.js', isEntry: true }
    files['admin.js'] = 'admin'
  }
  const ctx = { baseDist: dist(t, second), headDist: dist(t, second) }
  const result = await reviewBundle({ ...ctx, entry: 'admin.html' })
  assert.equal(result.status, 'pass')
  assert.equal(result.details.initial.after, bytes('admin'))
  assert.deepEqual(result.details.routes, [])
  assert.equal((await reviewBundle({ ...ctx, entry: 'unknown.html' })).status, 'fail')
  assert.equal((await reviewBundle(ctx)).status, 'fail')
})
