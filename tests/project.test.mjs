import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { project } from '../skills/frontend-review/scripts/project.mjs'
import { impact } from '../skills/frontend-review/scripts/impact.mjs'
import { parse } from '../skills/frontend-review/scripts/parse.mjs'

// Keep all commits, local settings and teardown confined to this test's new directory.
function fixture(t) {
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_COMMON_DIR',
  ]) {
    assert.ok(!process.env[key], 'Run temporary repository tests outside a Git hook (' + key + ' is set)')
  }
  const dir = mkdtempSync(join(tmpdir(), 'frontend review git-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }))
  const root = join(dir, 'review app')
  const hooks = join(dir, 'empty hooks')
  mkdirSync(root)
  mkdirSync(hooks)
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-C',
        root,
        '-c',
        'core.hooksPath=' + hooks,
        '-c',
        'core.autocrlf=false',
        '-c',
        'user.name=Review Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        ...args,
      ],
      { windowsHide: true, encoding: 'utf8' }
    ).trim()
  git('init', '--quiet')
  const write = (file, body) => {
    const path = join(root, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, body)
  }
  const commit = (label) => {
    git('add', '--force', '--all', '--', '.')
    git('commit', '--quiet', '--no-gpg-sign', '-m', label)
    return git('rev-parse', 'HEAD')
  }
  return { root, write, commit, git }
}

const original = 'export const price = 1\n'
const updated = 'export const price = 2\n'
const pricing = 'src/цены/price.ts'
const entry = 'src/main.ts'
const facade = 'src/cart.ts'
const spec = 'tests/cart.test.ts'

function setup(t) {
  const repo = fixture(t)
  const { write, commit } = repo
  write(pricing, original)
  write(facade, "export { price } from './цены/price.js'\n")
  write(entry, "export const openCart = () => import('./cart')\n")
  write(spec, "import { price } from '../src/cart'\n")
  write('tests/other.test.ts', "import type { Price } from '../src/цены/price'\n")
  write('src/old.ts', 'export const old = 1\n')
  write('.env', 'SECRET=fixture-only\n')
  write('src/.env.local.ts', 'export const secret = "fixture-only"\n')
  write('.gitignore', 'ignored/\n')
  const base = commit('initial')
  write(pricing, updated)
  const head = commit('change price')
  return { ...repo, base, head }
}

test('auto-detect the last commit and trace a re-export to a test and a lazy entry', (t) => {
  const { root, base, head, write } = setup(t)
  write('.env', 'SECRET=modified\n')
  write('src/.env.example.ts', 'export const hidden = 1\n')
  write('ignored/extra.ts', 'ignored\n')
  const ctx = project({ repo: root })
  assert.equal(ctx.mode, 'last-commit')
  assert.equal(ctx.base, base)
  assert.equal(ctx.head, head)
  assert.equal(ctx.dirty, false)
  assert.deepEqual(ctx.changes, [pricing])
  assert.deepEqual(
    ctx.files.find((f) => f.path === pricing),
    { path: pricing, before: original, after: updated, changed: true }
  )
  assert.ok(!ctx.files.some((f) => f.path.includes('.env') || f.path.startsWith('ignored/')))
  assert.ok(![...ctx.tree.keys(), ...ctx.current].some((k) => k.includes('.env')))
  const result = impact({ ...ctx, parse })
  assert.deepEqual(result.tests, [spec])
  assert.deepEqual(result.unparsed, [])
  assert.equal(result.truncated, false)
  assert.ok(
    result.chains.some(
      (x) =>
        x.revision === 'head' && x.kind === 'lazy' && x.chain.join('|') === [entry, facade, pricing].join('|')
    )
  )
  assert.ok(
    result.chains.some(
      (x) =>
        x.revision === 'head' && x.kind === 'test' && x.chain.join('|') === [spec, facade, pricing].join('|')
    )
  )
})

test('worktree uses HEAD for unstaged, staged, deleted and untracked files', (t) => {
  const { root, head, git, write } = setup(t)
  const newPath = 'src/new field.ts'
  write(newPath, 'export const field = true\n')
  write('src/old.ts', 'export const old = 2\n')
  git('add', 'src/old.ts')
  unlinkSync(join(root, pricing))
  write(entry, "export const openCart = () => import('./cart')\nexport const version = 2\n")
  const ctx = project({ repo: root })
  assert.equal(ctx.mode, 'worktree')
  assert.equal(ctx.base, head)
  assert.equal(ctx.dirty, true)
  assert.deepEqual(ctx.changes, [newPath, entry, 'src/old.ts', pricing].sort())
  const file = (path) => ctx.files.find((x) => x.path === path)
  assert.equal(file(newPath).before, null)
  assert.equal(file(newPath).after, 'export const field = true\n')
  assert.equal(file(pricing).before, updated)
  assert.equal(file(pricing).after, null)
  assert.equal(file('src/old.ts').before, 'export const old = 1\n')
  assert.equal(file('src/old.ts').after, 'export const old = 2\n')
  const result = impact({ ...ctx, parse })
  assert.deepEqual(result.tests, [spec])
  assert.ok(
    result.chains.some(
      (x) =>
        x.revision === 'base' && x.kind === 'test' && x.chain.join('|') === [spec, facade, pricing].join('|')
    )
  )
})

test('one untracked source selects worktree and an explicit base includes committed edits', (t) => {
  const { root, head, base, write } = setup(t)
  write('src/untracked.ts', 'export const current = true\n')
  const ctx = project({ repo: root })
  assert.equal(ctx.mode, 'worktree')
  assert.equal(ctx.base, head)
  assert.deepEqual(ctx.changes, ['src/untracked.ts'])
  const explicit = project({ repo: root, base })
  assert.equal(explicit.mode, 'explicit')
  assert.equal(explicit.base, base)
  assert.deepEqual(explicit.changes, ['src/untracked.ts', pricing].sort())
})

test('subfolder uses paths relative to the application for commit and worktree changes', (t) => {
  const { root, commit, write } = fixture(t)
  const repo = join(root, 'apps', 'shop')
  write('apps/shop/src/value.ts', original)
  write('apps/shop/tests/value.test.ts', "import {price} from '../src/value'\n")
  write('apps/another/src/value.ts', original)
  commit('two apps')
  write('apps/shop/src/value.ts', updated)
  write('apps/another/src/value.ts', updated)
  commit('one edit in each app')
  const last = project({ repo })
  assert.equal(last.mode, 'last-commit')
  assert.deepEqual(last.changes, ['src/value.ts'])
  assert.equal(last.files.find((f) => f.path === 'src/value.ts').before, original)
  assert.deepEqual(impact({ ...last, parse }).tests, ['tests/value.test.ts'])
  write('apps/shop/src/value.ts', original)
  const dirty = project({ repo })
  assert.equal(dirty.mode, 'worktree')
  assert.deepEqual(dirty.changes, ['src/value.ts'])
  assert.equal(dirty.files.find((f) => f.path === 'src/value.ts').before, updated)
})

test('empty source text is different from deletion for import chains and suggested tests', () => {
  const files = [
    { path: 'src/value.ts', before: original, after: '' },
    { path: 'tests/gone.test.ts', before: '', after: null },
    { path: 'tests/value.test.ts', before: "import '../src/value'", after: "import '../src/value'" },
  ]
  const changes = ['src/value.ts', 'tests/gone.test.ts']
  const result = impact({ files, changes, parse })
  assert.deepEqual(result.tests, ['tests/value.test.ts'])
  assert.equal(result.chains[0].revision, 'head')
})

test('cycles terminate, type-only imports are excluded, invalid syntax is reported', () => {
  const files = [
    { path: 'src/widget.ts', after: "import './state'" },
    { path: 'src/state.ts', after: "import './widget'" },
    { path: 'src/broken.ts', after: 'import { ' },
    { path: 'tests/widget.test.ts', after: "import '@/state'" },
    { path: 'tests/typing.test.ts', after: "import {type Widget} from '@/widget'" },
  ]
  const result = impact({ files, changes: ['src/widget.ts'], parse })
  assert.deepEqual(result.tests, ['tests/widget.test.ts'])
  assert.deepEqual(result.unparsed, ['src/broken.ts'])
  assert.equal(result.truncated, false)
  assert.deepEqual(result.chains[0].chain, ['tests/widget.test.ts', 'src/state.ts', 'src/widget.ts'])
})

test('literal dynamic imports through a template string are traceable, runtime paths are not guessed', () => {
  const files = [
    { path: 'src/widget.ts', after: 'export default 1' },
    { path: 'src/app.ts', after: 'export const load = () => import(`./widget`)' },
    { path: 'src/main.ts', after: 'export const load = key => import(`./${key}`)' },
  ]
  const result = impact({ files, changes: ['src/widget.ts'], parse })
  assert.equal(result.chains.length, 1)
  assert.equal(result.chains[0].kind, 'lazy')
  assert.deepEqual(result.chains[0].chain, ['src/app.ts', 'src/widget.ts'])
})
