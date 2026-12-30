import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const kit = fileURLToPath(new URL('../', import.meta.url))
const portable = join(kit, 'skills/frontend-review/scripts/frontend-review.mjs')
const cli = join(kit, 'frontend-review.mjs')
function run(bin, ...args) {
  const proc = spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  })
  assert.ifError(proc.error)
  return proc
}
function app(t) {
  const path = mkdtempSync(join(tmpdir(), 'fr test space-'))
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 3 }))
  writeFileSync(join(path, 'index.tsx'), 'export const price=1')
  return path
}
test('real CLI reports all three deliberately broken scenarios and returns 1', () => {
  const { status, stdout } = run(join(kit, 'demo.mjs'), '--json')
  assert.equal(status, 1)
  const { checks, exitCode } = JSON.parse(stdout)
  assert.equal(exitCode, status)
  assert.deepEqual(
    checks.map((c) => c.status),
    ['fail', 'fail', 'fail']
  )
  assert.ok(checks[0].details.initial.overBudget)
  assert.equal(checks[1].details.scenarios.filter((s) => s.status === 'fail').length, 5)
  assert.equal(checks[2].details.windows[0].blockers.length, 2)
})
test('bundled skill entry avoids project execution, preserves skips, strict gate fails', (t) => {
  const root = app(t),
    marker = join(root, 'launched')
  writeFileSync(
    join(root, 'vite.config.mjs'),
    "import fs from 'node:fs'; fs.writeFileSync(" + JSON.stringify(marker) + ",'ran')"
  )
  const args = ['--repo', root, '--json']
  const result = run(portable, ...args)
  assert.equal(result.status, 0, result.stderr)
  const data = JSON.parse(result.stdout)
  assert.equal(data.mode, 'snapshot')
  assert.deepEqual(
    data.checks.map((c) => c.status),
    ['skip', 'skip', 'skip']
  )
  assert.equal(run(cli, ...args, '--strict').status, 1)
  assert.equal(existsSync(marker), false)
})
test('reports do not contaminate later snapshots or clobber app HTML', (t) => {
  const root = app(t),
    html = join(root, 'report.html'),
    json = join(root, 'review.json')
  const args = ['--repo', root, '--json']
  assert.equal(run(cli, ...args, '--out', html).status, 0)
  assert.equal(run(cli, ...args, '--out', html).status, 2)
  assert.equal(run(cli, ...args, '--out', html, '--force').status, 0)
  const saved = run(cli, ...args, '--out', json)
  assert.deepEqual(JSON.parse(saved.stdout), JSON.parse(readFileSync(json, 'utf8')))
  assert.deepEqual(JSON.parse(saved.stdout).changes, ['index.tsx'])
  assert.match(readFileSync(html, 'utf8'), /Content-Security-Policy/)
  writeFileSync(html, '<p>app</p>')
  assert.equal(run(cli, ...args, '--out', html, '--force').status, 2)
  assert.equal(readFileSync(html, 'utf8'), '<p>app</p>')
})
test('a noisy adapter cannot pollute JSON and invalid adapters are errors', (t) => {
  const root = app(t),
    adapter = join(root, 'adapter.mjs')
  writeFileSync(
    adapter,
    "console.log('NOISE'); export default {hosts:['h'],remotes:['r'],probe(){return true}}"
  )
  const args = ['--repo', root, '--json', '--check', 'rollout', '--rollout', adapter]
  const result = run(cli, ...args)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).checks[0].status, 'pass')
  assert.doesNotMatch(result.stdout, /NOISE/)
  writeFileSync(adapter, "throw new Error('PRIVATE_TOKEN')")
  const failed = run(cli, ...args)
  assert.equal(failed.status, 2)
  assert.equal(JSON.parse(failed.stdout).checks[0].status, 'error')
  assert.doesNotMatch(failed.stdout + failed.stderr, /PRIVATE_TOKEN/)
})
test('invalid input, missing manifests and bad Git references are errors', (t) => {
  const root = app(t)
  for (const args of [
    ['--base', 'missing'],
    ['--max-growth', '-1'],
    ['--check', 'price'],
    ['--all', '--build'],
    ['--head-dist', root],
    ['--split-studio'],
  ])
    assert.equal(run(cli, '--repo', root, ...args).status, 2, args.join(' '))
})
test('each trusted adapter runs independently alongside a failed build', (t) => {
  const root = app(t)
  const result = run(
    cli,
    '--repo',
    root,
    '--build',
    '--race',
    join(kit, 'examples/race.mjs'),
    '--rollout',
    join(kit, 'examples/rollout.mjs'),
    '--json'
  )
  const data = JSON.parse(result.stdout)
  assert.equal(result.status, 2)
  assert.deepEqual(
    data.checks.map((c) => c.status),
    ['error', 'pass', 'pass']
  )
})
