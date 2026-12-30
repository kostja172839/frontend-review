import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { install } from '../install.mjs'

const installer = fileURLToPath(new URL('../install.mjs', import.meta.url))
const source = fileURLToPath(new URL('../skills/frontend-review/', import.meta.url))
const linkDir = (to, path) => symlinkSync(to, path, process.platform === 'win32' ? 'junction' : 'dir')

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frontend review '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'sample app')
  mkdirSync(repo)
  return { repo, root }
}

function run(cwd, ...args) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8' })
}

for (const [agent, folder] of Object.entries({
  codex: '.agents',
  generic: '.agents',
  claude: '.claude',
  cursor: '.cursor',
  copilot: '.github',
})) {
  test(agent + ' installs one complete standalone skill and leaves an identical copy alone', (t) => {
    const { repo } = fixture(t)
    const target = join(repo, folder, 'skills', 'frontend-review')
    const plan = install({ repo, agent })
    assert.deepEqual(readdirSync(repo), [])
    assert.deepEqual(install({ repo, agent, write: true }), plan)
    assert.deepEqual(readdirSync(repo), [folder])
    assert.deepEqual(readdirSync(join(repo, folder)), ['skills'])
    assert.deepEqual(readdirSync(join(repo, folder, 'skills')), ['frontend-review'])
    const paths = readdirSync(source, { recursive: true }).sort()
    assert.deepEqual(readdirSync(target, { recursive: true }).sort(), paths)
    for (const path of plan) {
      assert.ok(path.startsWith(folder + '/skills/frontend-review/'))
      const relative = path.split('/').slice(3).join('/')
      assert.deepEqual(readFileSync(join(repo, path)), readFileSync(join(source, relative)))
    }
    assert.deepEqual(install({ repo, agent, write: true }), [])
    const result = run(repo, join(target, 'scripts', 'frontend-review.mjs'), '--version')
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /\d+\.\d+\.\d+/)
  })
}

test('CLI resolves a relative path from the caller, previews by default and supports a real static review', (t) => {
  const { root, repo } = fixture(t)
  const args = [installer, '--repo', 'sample app', '--agent', 'codex']
  const preview = run(root, ...args)
  assert.equal(preview.status, 0, preview.stderr)
  assert.match(preview.stdout, /Dry run/)
  assert.match(preview.stdout, /\.agents\/skills\/frontend-review\/SKILL\.md/)
  assert.deepEqual(readdirSync(repo), [])
  assert.equal(run(root, ...args, '--write').status, 0)
  assert.deepEqual(install({ repo, agent: 'generic' }), [])
  writeFileSync(join(repo, 'index.html'), '<html lang="en"><title>Sample</title><p>Hello</p></html>')
  const result = run(
    repo,
    '.agents/skills/frontend-review/scripts/frontend-review.mjs',
    '--repo', '.', '--extended', '--check', 'source', '--json'
  )
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).reportKind, 'frontend-review')
})

test('conflicts abort the entire plan, including files earlier in the copy order', (t) => {
  const { repo } = fixture(t)
  const scripts = join(repo, '.github', 'skills', 'frontend-review', 'scripts')
  mkdirSync(scripts, { recursive: true })
  const file = join(scripts, 'frontend-review.mjs')
  writeFileSync(file, 'local customization')
  for (const write of [false, true])
    assert.throws(() => install({ repo, agent: 'copilot', write }), /Conflicting file/)
  assert.equal(readFileSync(file, 'utf8'), 'local customization')
  assert.deepEqual(readdirSync(scripts), ['frontend-review.mjs'])
  assert.ok(!existsSync(join(scripts, '..', 'SKILL.md')))
})

test('root and nested directory links cannot redirect installation', (t) => {
  const { root, repo } = fixture(t)
  const outside = join(root, 'outside')
  mkdirSync(outside)
  const linked = join(root, 'alias')
  linkDir(outside, linked)
  mkdirSync(join(repo, '.claude', 'skills', 'frontend-review'), { recursive: true })
  linkDir(outside, join(repo, '.claude', 'skills', 'frontend-review', 'scripts'))
  for (const path of [linked, repo])
    assert.throws(() => install({ repo: path, agent: 'claude', write: true }), /symbolic link/)
  assert.deepEqual(readdirSync(outside), [])
  assert.ok(!existsSync(join(repo, '.claude', 'skills', 'frontend-review', 'SKILL.md')))
})

test('reject links in the skill distribution before copying', (t) => {
  const { root, repo } = fixture(t)
  const localInstaller = join(root, 'install.mjs')
  copyFileSync(installer, localInstaller)
  mkdirSync(join(root, 'skills'))
  linkDir(source, join(root, 'skills', 'frontend-review'))
  const result = run(root, localInstaller, '--repo', repo, '--agent', 'cursor', '--write')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /symbolic link/)
  assert.deepEqual(readdirSync(repo), [])
})

test('a checkout missing the CLI cannot install a broken skill', (t) => {
  const { root, repo } = fixture(t)
  const localInstaller = join(root, 'install.mjs')
  copyFileSync(installer, localInstaller)
  const dir = join(root, 'skills', 'frontend-review')
  mkdirSync(dir, { recursive: true })
  copyFileSync(join(source, 'SKILL.md'), join(dir, 'SKILL.md'))
  const result = run(root, localInstaller, '--repo', repo, '--agent', 'generic', '--write')
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Incomplete distribution/)
  assert.deepEqual(readdirSync(repo), [])
})

test('reject unknown, missing and ambiguous targets', (t) => {
  const { root, repo } = fixture(t)
  for (const extra of [[], ['--agent', 'constructor'], ['--agent', '../other'], ['--agent', 'cursor', '--agent', 'codex']]) {
    const result = run(root, installer, '--repo', repo, ...extra, '--write')
    assert.equal(result.status, 2)
  }
  assert.equal(run(root, installer, '--agent', 'claude', '--write').status, 2)
  assert.deepEqual(readdirSync(repo), [])
})
