// Only for --build in a trusted project. Vite configuration and plugins are executable.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import {
  mkdtempSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  symlinkSync,
  unlinkSync,
  rmSync,
  lstatSync,
  statSync,
} from 'node:fs'
import { readBlobs, regular, pathIn } from './project.mjs'
const buildError = (message) =>
  new Error(message + ' Можно передать --base-dist и --head-dist с манифестами Vite.')
export async function withBuild(project, action, { headOnly = false, workspaceOnly = false } = {}) {
  const { root, base, current, tree } = project
  if (!base && !headOnly) throw buildError('Для --build нужен предыдущий коммит или явный --base.')
  let vite
  try {
    if (!workspaceOnly) vite = createRequire(join(root, 'package.json')).resolve('vite/package.json')
  } catch {
    throw buildError(
      'В проекте не найден локальный Vite. Установи зависимости проекта его менеджером пакетов.'
    )
  }
  const binary = vite && join(dirname(vite), 'bin', 'vite.js')
  const modules = join(root, 'node_modules')
  if (!workspaceOnly && (!existsSync(modules) || !existsSync(binary)))
    throw buildError('Для --build нужны локальные node_modules и Vite CLI в приложении.')
  const names = headOnly ? [] : [...tree.keys()]
  const past = readBlobs(root, tree, names)
  if (!headOnly)
    for (const name of [
      'package.json',
      'pnpm-lock.yaml',
      'package-lock.json',
      'yarn.lock',
      'bun.lock',
      'bun.lockb',
    ]) {
      const p = pathIn(root, name)
      const old = past.get(name),
        has = current.has(name) && regular(root, name)
      if (
        Boolean(old) !== has ||
        (has && old.toString().replace(/\r\n/g, '\n') !== readFileSync(p, 'utf8').replace(/\r\n/g, '\n'))
      )
        throw buildError(
          'Изменился ' + name + '. Для надёжного сравнения собери ревизии со своими зависимостями.'
        )
    }
  const scratch = mkdtempSync(join(tmpdir(), 'fe-review-'))
  const link = join(scratch, 'node_modules')
  try {
    if (existsSync(modules)) symlinkSync(modules, link, process.platform === 'win32' ? 'junction' : 'dir')
    const compile = (label, files, old) => {
      const cwd = join(scratch, label),
        target = join(scratch, label + '-dist')
      mkdirSync(cwd)
      let total = 0
      for (const path of files) {
        const input = pathIn(root, path),
          out = pathIn(cwd, path)
        if (!old && !regular(root, path)) {
          if (existsSync(input)) throw buildError('Автосборка не копирует символьные ссылки и подмодули.')
          continue
        }
        total += old ? past.get(path).length : statSync(input).size
        if (total > 150 * 1024 * 1024) throw buildError('Размер снимка для сборки превысил 150 МиБ.')
        mkdirSync(dirname(out), { recursive: true })
        if (old) writeFileSync(out, past.get(path))
        else copyFileSync(input, out)
      }
      if (workspaceOnly) return null
      const result = spawnSync(process.execPath, [binary, 'build', '--manifest', '--outDir', target], {
        cwd,
        windowsHide: true,
        env: { ...process.env, NODE_ENV: 'production', NO_COLOR: '1' },
        timeout: 180000,
        maxBuffer: 8 * 1024 * 1024,
        encoding: 'utf8',
      })
      if (result.status !== 0) {
        if (process.env.FR_BUILD_DEBUG === '1')
          process.stderr.write((result.stderr || result.stdout || '').slice(-2600))
        throw buildError('Сборка Vite ' + label + ' не завершилась. Для диагностики задай FR_BUILD_DEBUG=1.')
      }
      if (!existsSync(join(target, '.vite', 'manifest.json')) && !existsSync(join(target, 'manifest.json')))
        throw buildError('Сборка не создала стандартный манифест Vite.')
      return target
    }
    const baseDist = headOnly ? undefined : compile('base', names, true)
    const headDist = compile('head', current, false)
    return await action({
      baseDist,
      headDist,
      cwd: join(scratch, 'head'),
      scratch,
      version: vite && JSON.parse(readFileSync(vite, 'utf8')).version,
    })
  } finally {
    const stat = lstatSync(link, { throwIfNoEntry: false })
    if (stat?.isSymbolicLink()) unlinkSync(link)
    if (!existsSync(link)) rmSync(scratch, { recursive: true, force: true })
  }
}
