import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { join, dirname } from 'node:path'
import { existsSync } from 'node:fs'

export function discover(p) {
  const file = p.files.find((f) => f.path === 'package.json')
  let pkg = {}
  try {
    pkg = JSON.parse(file?.after || '{}')
  } catch {}
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const scripts = pkg.scripts || {}
  const stack = [
    'react',
    'vue',
    'svelte',
    '@angular/core',
    'next',
    'nuxt',
    'vite',
    'webpack',
    'astro',
    'typescript',
    '@playwright/test',
  ].filter((key) => Object.hasOwn(deps, key))
  const apps = p.files
    .filter(
      (f) =>
        f.path.endsWith('/package.json') &&
        f.after &&
        /"(?:react|vue|svelte|vite|next|@angular\/core|nuxt|astro|webpack|@rspack\/core|@rsbuild\/core)"\s*:/.test(f.after)
    )
    .map((f) => dirname(f.path).replaceAll('\\', '/'))
  const test = typeof scripts.test === 'string' ? scripts.test : ''
  return {
    stack,
    apps: apps.slice(0, 40),
    name: typeof pkg.name === 'string' && /^[\w.@/-]{1,70}$/.test(pkg.name) ? pkg.name : null,
    vite: stack.includes('vite') || p.files.some((f) => /^vite\.config\./.test(f.path)),
    tsconfig: p.files.some((f) => f.path === 'tsconfig.json' && f.after),
    runner: /^tsx\s+--test\b/.test(test)
      ? 'tsx'
      : /^node\s+--test\b/.test(test)
        ? 'node'
        : /^(?:vitest|jest)\b/.test(test)
          ? test.split(' ')[0]
          : !test && (deps.vitest || deps.jest)
            ? deps.vitest
              ? 'vitest'
              : 'jest'
            : null,
    hasTests: !!test,
    hasLint: !!scripts.lint,
  }
}
export function qualityChecks(p, dirs, discovery, scope, requested) {
  const { cwd } = dirs
  const req = createRequire(join(cwd, 'package.json'))
  const pkg = (name) => {
    try {
      return dirname(req.resolve(name + '/package.json'))
    } catch {}
  }
  const execute = (id, title, command, argv, files) => {
    const base = { id, title, details: { command, files }, findings: [] }
    if (!argv) return { ...base, status: 'skip', summary: command }
    const r = spawnSync(process.execPath, argv, {
      cwd,
      encoding: 'utf8',
      timeout: 85000,
      maxBuffer: 5 * 1024 * 1024,
      windowsHide: true,
      env: {
        ...process.env,
        CI: 'true',
        NO_COLOR: '1',
        NODE_ENV: 'test',
        GITHUB_TOKEN: '',
        GH_TOKEN: '',
        GITHUB_ENV: '',
        GITHUB_OUTPUT: '',
        GITHUB_PATH: '',
        GITHUB_STEP_SUMMARY: '',
      },
    })
    if (r.error || r.signal)
      return {
        ...base,
        status: 'error',
        summary: 'Проверка прервана. Проверьте лимит времени и зависимости.',
      }
    const log = (r.stdout || '') + '\n' + (r.stderr || '')
    if (r.status !== 0) {
      if (id === 'types')
        for (const m of log.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+)/gm)) {
          const file = m[1].replace(/\\/g, '/')
          if (!p.current.has(file) || base.findings.length >= 12) continue
          base.findings.push({
            level: 'error',
            file,
            line: Number(m[2]),
            code: m[3],
            message: 'Ошибка проверки типов.',
            steps: 'Запустить ' + command + ' в каталоге приложения.',
          })
        }
      if (!base.findings.length)
        base.findings.push({
          level: 'error',
          code: id === 'types' ? 'TYPECHECK_EXIT' : 'TEST_EXIT',
          message: 'Процесс завершился с кодом ' + r.status + '. Возможна ошибка окружения.',
          steps: 'Воспроизвести в тестовом окружении командой ' + command + '.',
        })
    }
    const total = Number(log.match(/(?:^|\n)(?:ℹ|#)\s+tests\s+(\d+)/)?.[1] || 0)
    const passed = Number(log.match(/(?:^|\n)(?:ℹ|#)\s+pass\s+(\d+)/)?.[1] || 0)
    if (total) Object.assign(base.details, { total, passed })
    return {
      ...base,
      status: r.status ? 'fail' : total && passed < total ? 'warn' : 'pass',
      summary:
        command + ' · ' + (total ? 'прошло ' + passed + ' из ' + total : 'код выхода ' + r.status) + '.',
    }
  }
  const checks = []
  if (requested.includes('types')) {
    const dir = discovery.tsconfig && pkg('typescript')
    checks.push(
      execute(
        'types',
        'Проверка типов',
        dir ? 'tsc --noEmit --pretty false' : 'Нет локального TypeScript или tsconfig.json.',
        dir ? [join(dir, 'bin/tsc'), '--noEmit', '--pretty', 'false'] : null
      )
    )
  }
  if (requested.includes('tests')) {
    const runner = discovery.runner
    const candidates = p.files
      .filter(
        (f) =>
          f.after &&
          /(?:\.test|\.spec)\.[cm]?[jt]sx?$/.test(f.path) &&
          !/(^|\/)(?:e2e|browser|playwright)\//i.test(f.path)
      )
      .map((f) => f.path)
    let files = candidates.filter((f) => scope.tests.includes(f))
    if (!files.length && candidates.length <= 60) files = candidates
    files = files.filter((f) => !f.startsWith('-') && existsSync(join(cwd, f))).slice(0, 60)
    let args
    if (files.length) {
      if (runner === 'tsx' && pkg('tsx')) args = ['--import', 'tsx', '--test', ...files]
      if (runner === 'node' && files.every((f) => /\.[cm]?js$/.test(f))) args = ['--test', ...files]
      if (runner === 'vitest' && pkg('vitest')) args = [join(pkg('vitest'), 'vitest.mjs'), 'run', ...files]
      if (runner === 'jest' && pkg('jest'))
        args = [join(pkg('jest'), 'bin/jest.js'), '--runInBand', '--runTestsByPath', ...files]
    }
    const cmd =
      runner === 'tsx'
        ? 'node --import tsx --test'
        : runner === 'node'
          ? 'node --test'
          : runner === 'vitest'
            ? 'vitest run'
            : 'jest --runInBand --runTestsByPath'
    const safe = files.every((f) => /^[\w./-]+$/.test(f))
    checks.push(
      execute(
        'tests',
        'Тесты приложения',
        args
          ? cmd + (safe && files.length < 6 ? ' ' + files.join(' ') : ' · файлов ' + files.length)
          : 'Нет поддерживаемой команды с локальными зависимостями и подходящими файлами тестов.',
        args,
        args ? files : []
      )
    )
  }
  return checks
}
