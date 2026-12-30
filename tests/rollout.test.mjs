import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewRollout } from '../skills/frontend-review/scripts/rollout.mjs'
import demo from '../examples/rollout.mjs'

const file = (path, before, after = before) => ({ path, before, after, changed: before !== after })
const check = (files, rollout) =>
  reviewRollout({ files, rollout, changes: files.filter((f) => f.changed).map((f) => f.path) })
const plugin = (inner) => "new webpack.container.ModuleFederationPlugin({name:'shop'," + inner + '})'
const codes = (report) => report.findings.map((f) => f.code)

test('skip unrelated sources and avoid executing reviewed code', async () => {
  const unrelated = file('vite.config.ts', '', "// new ModuleFederationPlugin()\nthrow Error('not executed')")
  assert.equal((await check([unrelated])).status, 'skip')
  const pkg = file('package.json', JSON.stringify({ dependencies: { '@module-federation/vite': '1' } }))
  const result = await check([unrelated, pkg])
  assert.equal(result.status, 'skip')
  assert.equal(result.details.detected, true)
})

test('literal exposes removal references new location without leaking URLs', async () => {
  const old = plugin("exposes:{'./View':'./a','./Cart':'./b'},remotes:{shop:'https://private.example'}")
  const next = plugin("\nexposes:{'./View':'./a'},remotes:{shop:'https://other.example'}")
  const report = await check([file('apps/a/webpack.config.ts', old, next)])
  assert.equal(report.status, 'warn')
  assert.deepEqual(codes(report), ['EXPOSE_REMOVED', 'REMOTE_TARGET_CHANGED'])
  assert.equal(report.findings[0].line, 2)
  assert.ok(report.findings[0].message.includes('./Cart'))
  assert.ok(!JSON.stringify(report).includes('.example'))
})

test('a snapshot does not claim that existing configuration was changed', async () => {
  const config = file('webpack.config.ts', null, plugin("exposes:{'./View':'./a'}"))
  const report = await reviewRollout({ files: [config], changes: [config.path], mode: 'snapshot' })
  assert.equal(report.status, 'skip')
  assert.equal(report.details.detected, true)
  assert.deepEqual(report.findings, [])
})

test('computed, missing and malformed maps stay inconclusive', async () => {
  const first = plugin("exposes:{'./Cart':'./b'}")
  for (const updated of ['...more', '[key]:"./b"', "'./Other': makePath()"]) {
    const result = await check([file('webpack.config.js', first, plugin('exposes:{' + updated + '}'))])
    assert.deepEqual(codes(result), ['FEDERATION_CONFIG_CHANGED'])
  }
  for (const updated of [null, '{invalid', plugin('')]) {
    const result = await check([file('webpack.config.js', first, updated)])
    assert.deepEqual(codes(result), ['FEDERATION_CONFIG_CHANGED'])
  }
})

test('unchanged config helps locate an exposed source and a new host import', async () => {
  const config = file(
    'app/webpack.config.js',
    plugin("exposes:{'./View':'./src/A'},remotes:{cart:'shop@server'}")
  )
  const src = file('app/src/A.tsx', 'export const a=1', 'export const a=2')
  const host = file('app/src/Main.tsx', '', "import {A} from 'cart/A'")
  const report = await check([config, src, host])
  assert.deepEqual(codes(report), ['EXPOSE_SOURCE_CHANGED', 'HOST_IMPORT_ADDED'])
})

test('two mixed pairs fail while the explicit bridge and rollback windows pass', async () => {
  const report = await check([], demo)
  assert.equal(report.status, 'pass')
  assert.equal(report.details.pairs.length, 6)
  assert.equal(report.details.windows.length, 6)
  assert.deepEqual(
    report.details.pairs.filter((p) => p.status === 'fail').map((p) => p.host + p.remote),
    ['h1r2', 'h2r1']
  )
  assert.ok(report.details.windows.every((w) => w.status === 'pass'))
  assert.equal((await check([], { ...demo, windows: undefined })).status, 'fail')
  const cached = await check([], {
    ...demo,
    windows: [{ name: 'Старая вкладка', hosts: ['h1', 'bridge'], remotes: ['r1', 'r2'] }],
  })
  assert.equal(cached.status, 'fail')
  assert.equal(cached.details.windows[0].blockers[0].host, 'h1')
})

test('unknown probes block declared windows and never leak exception or result data', async () => {
  const results = [true, undefined, { token: 'SECRET' }, false]
  const probe = async () => {
    if (!results.length) throw Error('SECRET')
    return results.shift()
  }
  const report = await check([], { ...demo, probe })
  assert.equal(report.status, 'fail')
  assert.deepEqual(
    report.details.pairs.map((p) => p.status),
    ['pass', 'unknown', 'unknown', 'fail', 'unknown', 'unknown']
  )
  assert.equal(report.details.windows[0].status, 'unknown')
  assert.ok(!JSON.stringify(report).includes('SECRET'))
})

test('invalid plans fail before a probe is called', async () => {
  let called = false
  for (const windows of [
    [],
    null,
    [{ name: 'test', hosts: ['unknown'], remotes: ['r1'] }],
    [demo.windows[0], demo.windows[0]],
  ]) {
    const report = await check([], {
      ...demo,
      windows,
      probe: () => {
        called = true
      },
    })
    assert.equal(report.status, 'fail')
    assert.deepEqual(codes(report), ['ROLLOUT_INVALID'])
  }
  assert.equal(called, false)
})

test('explicit windows cannot silently omit an entire version', async () => {
  const report = await check([], { ...demo, windows: [demo.windows[0]] })
  assert.equal(report.status, 'warn')
  assert.ok(codes(report).includes('VERSION_OUTSIDE_PLAN'))
})
