import test from 'node:test'
import assert from 'node:assert/strict'
import { autoRollout } from '../skills/frontend-review/scripts/auto-rollout.mjs'

const file = (path, before, after = before) => ({ path, before, after, changed: before !== after })
const config = (exposes) =>
  "new webpack.container.ModuleFederationPlugin({name:'shop', exposes:" + exposes + '})'
const host = file(
  'host/webpack.config.js',
  "new ModuleFederationPlugin({name:'portal',remotes:{cart:'shop@https://private.example/entry.js'}})"
)
const provider = file('shop/webpack.config.js', config("{'./Order':'./src/order.ts'}"))
const statuses = (result) => result.details.pairs.map((p) => p.status)
const review = (...files) => autoRollout({ files, mode: 'explicit' })
const direct = file('host/src/main.ts', "import {openOrder as open} from 'cart/Order'")
const order = file(
  'shop/src/order.ts',
  'export function openOrder(){}',
  'export function openOrder(){};export const extra = 42'
)

test('a renamed expose breaks both skewed pairs, matched versions are intact', async () => {
  const entry = file('host/src/main.ts', "import('cart/Old')", "import('cart/New')")
  const remote = file('shop/webpack.config.js', config("{'./Old':'./old'}"), config("{'./New':'./new'}"))
  const report = await review(host, entry, remote)
  assert.equal(report.status, 'fail')
  assert.deepEqual(statuses(report), ['pass', 'fail', 'fail', 'pass'])
  assert.deepEqual(
    report.details.windows.map((w) => w.status),
    ['fail', 'fail']
  )
  assert.ok(report.findings.every((x) => x.code === 'MF_CONTRACT_MISMATCH'))
  assert.ok(!JSON.stringify(report).includes('private.example'))
})

test('literal named exports reveal a one-way migration, including aliased imports', async () => {
  const entry = file(direct.path, direct.before, "import {newOrder as open} from 'cart/Order'")
  const api = file(order.path, order.before, order.before + ';export function newOrder(){}')
  const result = await review(host, entry, provider, api)
  assert.deepEqual(statuses(result), ['pass', 'pass', 'fail', 'pass'])
  assert.deepEqual(
    result.details.windows.map((w) => w.status),
    ['pass', 'fail']
  )
  assert.ok(result.findings[0].message.includes('newOrder'))
})

test('compatible changed supplier and stable host yield four structural matches', async () => {
  const report = await review(host, direct, provider, order)
  assert.equal(report.status, 'pass')
  assert.equal(report.details.method, 'static')
  assert.deepEqual(statuses(report), ['pass', 'pass', 'pass', 'pass'])
})

test('a spread, unavailable source or wildcard cannot certify a missing export', async () => {
  const spread = file(provider.path, provider.before, config('{...lookup}'))
  const rr = await review(host, direct, spread, order)
  assert.equal(rr.status, 'warn')
  assert.deepEqual(statuses(rr), ['pass', 'unknown', 'pass', 'unknown'])
  const unresolved = file(order.path, order.before, "export * from './another'")
  assert.deepEqual(statuses(await review(host, direct, provider, unresolved)), [
    'pass',
    'unknown',
    'pass',
    'unknown',
  ])
})

test('no consumer or no local supplier and no base leave the test skipped', async () => {
  assert.equal((await review(host, direct, order)).status, 'skip')
  assert.equal((await review(host, provider, order)).status, 'skip')
  const types = file(direct.path, "import type {Open} from 'cart/Order'")
  assert.equal((await review(host, provider, order, types)).status, 'skip')
  assert.equal(
    (await autoRollout({ files: [host, direct, provider, order], mode: 'snapshot' })).status,
    'skip'
  )
  assert.equal((await review(file('x.ts', 'let i=0', 'let i=1'))).status, 'skip')
})

test('a local ESM bridge is only a warning for mixed revisions', async () => {
  const user = file('src/main.ts', "import {old} from './api'", "import {modern} from './api'")
  const api = file(
    'src/api.ts',
    'export function old(){}',
    'export function old(){};export function modern(){}'
  )
  const result = await review(user, api)
  assert.equal(result.status, 'warn')
  assert.equal(result.details.kind, 'esm')
  assert.deepEqual(statuses(result), ['pass', 'pass', 'fail', 'pass'])
  const broken = file(api.path, api.before, 'export const other = 1')
  assert.equal((await review(user, broken)).status, 'fail')
})

test('a default export can disappear even when the exposed path still exists', async () => {
  const consumer = file('host/src/index.ts', "import Order from 'shop/Order'")
  const app = file('host/vite.config.ts', "federation({remotes:{shop:'https://demo.invalid/entry.js'}})")
  const remote = file(
    'shop/vite.config.ts',
    "federation({ name:'shop', exposes:{ './Order':'./Order.ts' } })"
  )
  const target = file('shop/Order.ts', 'export default class Order {}', 'export class Order {}')
  const report = await review(app, consumer, remote, target)
  assert.deepEqual(statuses(report), ['pass', 'fail', 'pass', 'fail'])
  assert.equal(report.status, 'fail')
  assert.equal(report.details.kind, 'federation')
  assert.deepEqual(report.details.contracts[0].names, ['default'])
})

test('computed remote targets and dynamic imports with unknown keys are skipped', async () => {
  const entry = file('host/app.js', "import('cart/'+name)", "import('cart/'+changed)")
  assert.equal((await review(host, entry, provider, order)).status, 'skip')
  const dynamicHost = file('host/webpack.config.js', 'new ModuleFederationPlugin({remotes:{cart:getURL()}})')
  assert.equal((await review(dynamicHost, direct, provider, order)).status, 'skip')
})
