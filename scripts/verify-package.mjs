import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

smoke()

function smoke() {
  const npm = process.env.npm_execpath
  assert.ok(npm, 'Run npm run test:package')
  const npx = join(dirname(npm), 'npx-cli.js')
  const root = fileURLToPath(new URL('../', import.meta.url))
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const work = mkdtempSync(join(tmpdir(), 'frontend review package '))
  const app = join(work, 'sample app')
  const env = {
    ...process.env,
    npm_config_cache: join(work, 'cache'),
    npm_config_userconfig: join(work, 'empty.npmrc'),
    npm_config_offline: 'true',
    npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_update_notifier: 'false',
  }
  function run(cwd, args, expected = 0) {
    const result = spawnSync(process.execPath, args, {
      cwd, env, shell: false, windowsHide: true, encoding: 'utf8', timeout: 90000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, expected, [args.join(' '), result.stderr, result.stdout].join('\n'))
    return result.stdout.trim()
  }

  try {
    mkdirSync(app)
    writeFileSync(join(app, 'Product.jsx'), 'export const Product = () => <img src="photo.png" />')
    const packed = JSON.parse(run(root, [npm, 'pack', '--json', '--pack-destination', work]))
    // npm 12 keys the result by package name. Earlier versions return an array.
    const pack = Array.isArray(packed) ? packed[0] : packed[pkg.name]
    assert.equal(pack.name, pkg.name)
    assert.equal(pack.version, pkg.version)
    const files = pack.files.map(({ path }) => path.replaceAll('\\', '/'))
    for (const file of files) {
      assert.doesNotMatch(file, /(^|\/)(tests?|benchmark|node_modules|coverage|\.git|\.github)(\/|$)/i)
      assert.doesNotMatch(file, /(^|\/)(\.env(\..*)?|\.npmrc|id_rsa|id_ed25519|credentials|secrets?)(\.|\/|$)|\.(pem|key|p12|pfx)$/i)
    }
    for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'skills/frontend-review/scripts/vendor/LICENSE']) {
      assert.ok(files.includes(file), 'Missing ' + file)
    }
    const archive = join(work, pack.filename)
    // Keep an absolute tarball separate from the command. npx can mistake
    // an existing absolute path for a local executable on Windows.
    const cli = (args, expected) =>
      run(app, [npx, '--yes', '--offline', '--ignore-scripts', '--package', archive, 'frontend-review', ...args], expected)
    assert.equal(cli(['--version']), pkg.version)
    const review = cli([])
    assert.match(review, /sample app/)
    assert.match(review, /Product\.jsx/)
    assert.match(review, /NO_IMG_ALT/)
    const snapshot = JSON.parse(cli(['--json', '--all', '--lang', 'ru']))
    assert.ok(snapshot.checks.some(c => c.findings.some(f => f.code === 'NO_IMG_ALT')))
    assert.deepEqual(snapshot.changes, ['Product.jsx'])

    const { checks, exitCode } = JSON.parse(cli(['demo', '--json'], 1))
    assert.equal(exitCode, 1)
    assert.deepEqual(checks.map(c => c.status), ['fail', 'fail', 'fail'])
    assert.ok(checks[0].details.initial.overBudget)
    assert.equal(checks[1].details.scenarios.filter(s => s.status === 'fail').length, 5)
    assert.equal(checks[2].details.windows[0].blockers.length, 2)

    const install = ['install', '--agent', 'codex']
    assert.match(cli(install), /\.agents\/skills\/frontend-review\/SKILL\.md/)
    assert.deepEqual(readdirSync(app), ['Product.jsx'])
    cli([...install, '--write'])
    const skill = join(app, '.agents', 'skills', 'frontend-review')
    assert.ok(existsSync(join(skill, 'SKILL.md')))
    assert.match(cli([...install, '--write']), /Already installed/)
    assert.match(cli(['install']), /Already installed/)
    assert.equal(run(app, [join(skill, 'scripts', 'frontend-review.mjs'), '--version']), pkg.version)
    assert.match(cli(['setup-ci', '--repo', '.']), /\.github\/workflows\/frontend-review\.yml/)
    assert.equal(existsSync(join(app, '.github')), false)
    const modified = join(skill, 'SKILL.md')
    writeFileSync(modified, 'Local changes')
    cli(['install', '--write'], 2)
    assert.equal(readFileSync(modified, 'utf8'), 'Local changes')
    console.log('PASS', pack.filename, 'offline npx, static review, demo, skill installation and CI preview')
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 })
  }
}
