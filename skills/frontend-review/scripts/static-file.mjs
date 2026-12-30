import { join, resolve, extname, relative, isAbsolute } from 'node:path'
import { statSync, realpathSync, existsSync } from 'node:fs'
export function localFile(dir, path) {
  try {
    const rel = decodeURIComponent(path).replace(/^\/+/, '') || 'index.html'
    if (
      rel.includes('\\') ||
      rel.includes(':') ||
      rel.split('/').some((x) => x.startsWith('.') || x === 'node_modules')
    )
      return
    const base = realpathSync(dir)
    let target = resolve(base, rel)
    if (existsSync(target) && statSync(target).isDirectory()) target = join(target, 'index.html')
    if (
      !/\.(?:html?|js|mjs|css|svg|ico|png|jpe?g|woff2?|ttf|webp|gif|avif|wasm|webmanifest|json)$/i.test(
        extname(target)
      )
    )
      return
    if (/^(package(-lock)?|tsconfig.*)\.json$/i.test(rel.split('/').at(-1))) return
    const final = realpathSync(target),
      file = relative(base, final)
    if (file.startsWith('..') || isAbsolute(file) || !statSync(final).isFile()) return
    return final
  } catch {}
}
