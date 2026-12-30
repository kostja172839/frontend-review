import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'

export function resolveChromium(root) {
  const bases = [import.meta.url, process.execPath, join(root, 'package.json')]
  if (process.env.FR_PLAYWRIGHT_ROOT)
    bases.push(join(resolve(process.env.FR_PLAYWRIGHT_ROOT), 'package.json'))
  for (const base of bases) {
    const req = createRequire(base)
    for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
      try {
        const chromium = req(name).chromium
        const executablePath = [
          process.env.FR_CHROMIUM,
          chromium.executablePath(),
          ...['PROGRAMFILES(X86)', 'ProgramFiles', 'LOCALAPPDATA'].flatMap((key) =>
            process.env[key]
              ? [
                  join(process.env[key], 'Microsoft/Edge/Application/msedge.exe'),
                  join(process.env[key], 'Google/Chrome/Application/chrome.exe'),
                ]
              : []
          ),
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ].find((x) => x && existsSync(x))
        if (executablePath) return { chromium, executablePath }
      } catch {}
    }
  }
}
export async function startLocalFactory(project, dirs) {
  if (!dirs?.cwd || !dirs.headDist) return
  const factory = project.files.find(
    (f) =>
      /^server\/(?:app|server)\.[cm]?[jt]s$/.test(f.path) &&
      f.after &&
      ['createServer', 'dataDir', 'distDir', 'production', 'node:http'].every((s) => f.after.includes(s)) &&
      /export\s+function\s+createServer\s*\(/.test(f.after)
  )
  if (!factory) return
  const { cwd, headDist, scratch } = dirs
  const useTS = /\.([cm]?ts)$/.test(factory.path)
  if (useTS)
    try {
      createRequire(join(cwd, 'package.json')).resolve('tsx')
    } catch {
      return
    }
  const server = fork(
    fileURLToPath(new URL('./app-server.mjs', import.meta.url)),
    [join(cwd, factory.path), headDist, join(scratch, 'data')],
    {
      cwd,
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        NODE_ENV: 'production',
      },
      execArgv: useTS ? ['--import', 'tsx'] : [],
      silent: true,
      windowsHide: true,
    }
  )
  server.stdout.resume()
  server.stderr.on('data', (buf) => {
    if (process.env.FR_BUILD_DEBUG === '1') process.stderr.write(buf)
  })
  async function close() {
    if (server.exitCode !== null || server.signalCode) return
    const stopped = once(server, 'exit').catch(() => {})
    server.kill()
    await stopped
  }
  let timer
  try {
    const [{ port }] = await Promise.race([
      once(server, 'message'),
      once(server, 'exit').then(() => {
        throw Error()
      }),
      new Promise((_, no) => (timer = setTimeout(no, 10000))),
    ])
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error()
    return { url: 'http://127.0.0.1:' + port, close }
  } catch {
    await close()
    throw Error('Не запустилась локальная фабрика сервера. Проверьте конфигурацию проекта.')
  } finally {
    clearTimeout(timer)
  }
}
