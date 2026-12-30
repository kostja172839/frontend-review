// Optional corroboration, never a gate. Source names are compared with the
// reviewed snapshot. No file named by a source map is opened or reported.
import { readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathIn, regular } from './project.mjs'

export function indexChunks(dist, root, build, files) {
  const sources = new Map()
  if (!dist || !build?.initial) return sources
  const allowed = new Set(files.map((f) => f.path))
  const seen = new Set()
  let budget = 32 * 1024 * 1024
  for (const segment of [build.initial, ...build.routes]) {
    for (const { file, kind } of segment.files) {
      if (kind !== 'js' || seen.has(file)) continue
      if (seen.size >= 128 || budget <= 0) return sources
      seen.add(file)
      try {
        const name = file + '.map'
        const path = pathIn(dist, name)
        if (!regular(dist, name)) continue
        const bytes = statSync(path).size
        if (bytes > budget || bytes > 16 * 1024 * 1024) continue
        budget -= bytes
        const map = JSON.parse(readFileSync(path, 'utf8'))
        if (map?.version !== 3 || !Array.isArray(map.sources) || map.sourceRoot || map.sources.length > 50000)
          continue
        for (const src of map.sources) {
          if (typeof src !== 'string' || /[?#:\0]/.test(src) || isAbsolute(src)) continue
          const key = relative(root, resolve(dirname(path), src))
            .split(sep)
            .join('/')
          if (!allowed.has(key)) continue
          if (!sources.has(key)) sources.set(key, new Set())
          sources.get(key).add(file)
        }
      } catch {
        // Missing and malformed maps give no positive evidence.
      }
    }
  }
  return sources
}

export function attachChunkEvidence(details, chunks) {
  if (!details?.contracts?.length || !chunks) return
  const counts = { before: 0, after: 0 }
  for (const contract of details.contracts) {
    if (contract.delivery !== 'bundled') continue
    const version = contract.host === 'до' ? 'before' : 'after'
    const side = chunks[version]
    const consumer = side?.get(contract.file)
    const supplier = side?.get(contract[version]?.source)
    if (consumer && supplier && [...consumer].some((file) => supplier.has(file))) {
      contract.sameChunk = true
      counts[version]++
    }
  }
  if (counts.before || counts.after) details.sameChunk = counts
}
