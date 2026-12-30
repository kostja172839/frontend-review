import test from 'node:test'
import assert from 'node:assert/strict'
import { autoRollout } from '../skills/frontend-review/scripts/auto-rollout.mjs'

const file = (path, before, after = before) => ({ path, before, after })
const pkg = (extra = {}) => JSON.stringify({ private: true, scripts: { build: 'vite build' }, ...extra })
const manifest = file('package.json', pkg())
const html = file('index.html', '<script type="module" src="/client/boot.ts"></script>')
const start = file('client/boot.ts', "export { start } from './screen'")
const consumer = file(
  'client/screen.ts',
  "import {now} from '../time/clock'; export const start=now",
  "import {today} from '../time/clock'; export const start=today"
)
const producer = file(
  'time/clock.ts',
  'export const now=()=>1',
  'export const now=()=>1; export const today=()=>2'
)
const run = (...files) => autoRollout({ files, mode: 'explicit' })
const app = [manifest, html, start, consumer, producer]

test('a joint private app keeps the counterfactual pair for diagnosis and checks both real versions', async () => {
  const result = await run(...app)
  const { delivery, pairs, contracts, windows } = result.details
  assert.equal(result.status, 'pass')
  assert.equal(delivery.kind, 'bundled')
  assert.equal(delivery.scope, 'contracts')
  assert.equal(delivery.diagnosticFailures, 1)
  assert.equal(delivery.diagnosticMismatches, 1)
  assert.deepEqual(delivery.evidence, ['package.json', 'index.html', 'client/boot.ts'])
  assert.deepEqual(
    pairs.map((p) => [p.covered, p.status]),
    [
      [true, 'pass'],
      [false, 'pass'],
      [false, 'fail'],
      [true, 'pass'],
    ]
  )
  assert.equal(windows.length, 1)
  assert.equal(windows[0].status, 'pass')
  assert.equal(contracts[1].before.source, producer.path)
  assert.equal(contracts[1].before.status, 'fail')
  assert.deepEqual(result.findings, [])
})

test('one application may have static build dependencies, including webpack entry and build config imports', async () => {
  const webpack = file(
    'webpack.config.cjs',
    "module.exports={entry:'./client/boot.ts',output:{filename:'app.js'}}"
  )
  const scripts = { build: 'webpack --mode production' }
  const result = await run(file('package.json', pkg({ scripts })), webpack, start, consumer, producer)
  assert.equal(result.status, 'pass')
  assert.equal(result.details.delivery.kind, 'bundled')
  assert.ok(result.details.delivery.evidence.includes(webpack.path))
  const library = file(
    webpack.path,
    "module.exports={entry:'./client/boot.ts',output:{filename:'app.js',library:'Api'}}"
  )
  assert.equal(
    (await run(file('package.json', pkg({ scripts })), library, start, consumer, producer)).status,
    'warn'
  )
  const config = file('vite.config.ts', "import './client/screen'; export default defineConfig({})")
  const tool = await run(manifest, html, file(start.path, 'export default {}'), config, consumer, producer)
  assert.equal(tool.status, 'pass')
  assert.equal(tool.details.delivery.kind, 'bundled')
})

test('the current app still fails on missing names, including a brand new import', async () => {
  for (const entry of [consumer, file(consumer.path, null, consumer.after)]) {
    const result = await run(manifest, html, start, entry, file(producer.path, producer.before))
    assert.equal(result.status, 'fail')
    assert.ok(result.findings.some((f) => f.level === 'error' && f.code === 'LOCAL_EXPORT_MISMATCH'))
    assert.equal(result.details.pairs.at(-1).status, 'fail')
    assert.equal(result.details.pairs.at(-1).covered, true)
  }
})

test('a remote mapping never masks a local error or upgrades a local-only skew to a federation failure', async () => {
  const remote = [
    file(
      'host/webpack.config.js',
      "new ModuleFederationPlugin({remotes:{menu:'menu@https://example.invalid/r.js'}})"
    ),
    file(
      'supplier/webpack.config.js',
      "new ModuleFederationPlugin({name:'menu',exposes:{'./show':'./show.js'}})"
    ),
    file('host/use.js', "import {open} from 'menu/show'"),
    file('supplier/show.js', 'export const open=1', 'export const open=2'),
  ]
  const broken = await run(...app.slice(0, -1), file(producer.path, producer.before), ...remote)
  assert.equal(broken.status, 'fail')
  assert.equal(broken.details.delivery.kind, 'mixed')
  assert.ok(broken.findings.some((f) => f.code === 'LOCAL_EXPORT_MISMATCH' && f.level === 'error'))
  assert.ok(broken.details.contracts.some((c) => c.delivery === 'federation'))
  const skew = await run(...app, ...remote)
  assert.equal(skew.status, 'warn')
  assert.ok(skew.findings.every((f) => f.level === 'warning'))
})

test('unknown, incomplete and independently configured workspaces retain skew warnings', async () => {
  const variants = [
    [],
    [manifest],
    [manifest, html, file(start.path, 'export const unrelated=1')],
    [file('package.json', pkg({ private: false })), html, start],
    [file('package.json', pkg({ workspaces: ['packages/*'] })), html, start],
    [file('package.json', pkg({ exports: './entry.ts' }), pkg()), html, start],
    [
      file('package.json', pkg({ scripts: { build: 'vite build', 'deploy:module': 'node deploy.js' } })),
      html,
      start,
    ],
    [
      manifest,
      html,
      start,
      file('vite.config.ts', 'export default { build: {lib:{entry:"./client/screen"}} }'),
    ],
    [
      manifest,
      html,
      start,
      file('vite.config.ts', 'export default { build: {rollupOptions:{external: lookup}} }'),
    ],
    [manifest, html, start, file('vite.config.ts', 'export default getRuntimeConfig()')],
    [
      manifest,
      html,
      start,
      file('vite.config.host.ts', 'export default {}'),
      file('vite.config.remote.ts', 'export default {}'),
    ],
    [manifest, html, start, file('loader.ts', 'loadRemote(moduleName)')],
    [manifest, html, start, file('mf-manifest.json', '{}')],
    [manifest, file('index.html', html.before + '<script type="importmap">{}</script>'), start],
  ]
  for (const [i, meta] of variants.entries()) {
    const result = await run(...meta, consumer, producer)
    assert.equal(result.status, 'warn', 'fixture ' + i)
    assert.equal(result.details.delivery.kind, 'unknown')
    assert.equal(result.details.pairs[2].covered, true)
  }
  const omitted = await autoRollout({ files: app, mode: 'explicit', omitted: ['vite.config.js'] })
  assert.equal(omitted.status, 'warn')
})
test('an import crossing a package manifest keeps the skew warning', async () => {
  const result = await run(...app, file('time/package.json', pkg()))
  assert.equal(result.status, 'warn')
  assert.equal(result.details.delivery.kind, 'package')
  assert.deepEqual(result.details.delivery.evidence, ['package.json', 'time/package.json'])
  assert.equal(result.details.delivery.diagnosticFailures, 0)
})
test('bare imports only map to local exports for explicit workspace dependencies', async () => {
  const root = file('package.json', pkg({ workspaces: ['client', 'time'] }))
  const packageFor = (version) =>
    file('client/package.json', pkg({ dependencies: { '@demo/clock': version } }))
  const time = file('time/package.json', pkg({ name: '@demo/clock', exports: { './today': './clock.ts' } }))
  const use = file(
    consumer.path,
    "import {now} from '@demo/clock/today'",
    "import {today} from '@demo/clock/today'"
  )
  const result = await run(root, packageFor('workspace:*'), time, use, producer)
  assert.equal(result.status, 'warn')
  assert.equal(result.details.delivery.kind, 'package')
  assert.equal(result.details.pairs[2].status, 'fail')
  assert.equal((await run(root, packageFor('1.0.0'), time, use, producer)).status, 'skip')
})
test('a statically loaded host helper and its federated sibling have distinct release models', async () => {
  const command = pkg({ scripts: { build: 'webpack' } })
  const hostConfig = file(
    'apps/weather/webpack.config.js',
    "module.exports={entry:'./start.js',plugins:[new ModuleFederationPlugin({name:'weather',remotes:{chart:'chart@/remote.js'}})]}"
  )
  const launcher = file('apps/weather/start.js', "import('./main')")
  const main = file(
    'apps/weather/main.js',
    "import {plot} from 'chart/Line';import {celsius} from './units'",
    "import {plot} from 'chart/Line';import {kelvin} from './units'"
  )
  const units = file('apps/weather/units.js', 'export const celsius=0', 'export const kelvin=273')
  const remote = file('apps/chart/plot.js', 'export const plot=1')
  const shell = [
    file('package.json', pkg({ workspaces: ['apps/*'] })),
    file('apps/weather/package.json', command),
    file('apps/chart/package.json', command),
    file(
      'apps/chart/webpack.config.js',
      "module.exports={entry:'./plot.js',plugins:[new ModuleFederationPlugin({name:'chart',exposes:{'./Line':'./plot.js'}})]}"
    ),
  ]
  const valid = await run(...shell, hostConfig, launcher, main, units, remote)
  assert.equal(valid.status, 'pass')
  assert.equal(valid.details.delivery.kind, 'mixed')
  assert.equal(valid.details.delivery.diagnosticMismatches, 2)
  assert.ok(
    valid.details.contracts.filter((e) => e.provider === units.path).every((e) => e.delivery === 'bundled')
  )
  assert.ok(valid.details.contracts.some((e) => e.delivery === 'federation'))
  assert.deepEqual(
    valid.details.pairs.map((p) => p.checked),
    [2, 1, 1, 2]
  )
  const changing = await run(
    ...shell,
    hostConfig,
    launcher,
    file(main.path, main.before, main.after.replace('plot', 'draw')),
    units,
    file(remote.path, remote.before, 'export const draw=1')
  )
  assert.equal(changing.status, 'fail')
  assert.equal(changing.findings.length, 2)
  assert.ok(changing.findings.every((f) => f.code === 'MF_CONTRACT_MISMATCH'))
  const bug = await run(...shell, hostConfig, launcher, main, file(units.path, units.before), remote)
  assert.equal(bug.status, 'fail')
  assert.ok(bug.findings.some((f) => f.level === 'error' && f.code === 'LOCAL_EXPORT_MISMATCH'))
  for (const entry of ['import(dynamicEntry)', "import(/* webpackIgnore: true */ './main')"]) {
    const dynamic = await run(...shell, hostConfig, file(launcher.path, entry), main, units, remote)
    assert.equal(dynamic.status, 'warn')
    assert.ok(dynamic.findings.some((f) => f.level === 'warning' && f.code === 'LOCAL_EXPORT_MISMATCH'))
  }
})

test('a snapshot only describes the project, even when it can infer a joint build', async () => {
  const result = await autoRollout({ files: app.map((f) => ({ ...f, before: null })), mode: 'snapshot' })
  assert.equal(result.status, 'skip')
  assert.equal(result.details.delivery.scope, 'project')
  assert.equal(result.details.delivery.kind, 'bundled')
  assert.deepEqual(result.details.pairs, [])
  assert.equal((await autoRollout()).status, 'skip')
})
