#!/usr/bin/env node
// Synthetic manifests and application code. No project, network or Vite required.
import { realpathSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { cli } from './skills/frontend-review/scripts/frontend-review.mjs'
const app = fileURLToPath(new URL('./examples/broken/', import.meta.url))

export async function runDemo(args) {
  const scratch = mkdtempSync(join(tmpdir(), 'fr-demo-'))
  try {
    const bundles = ['before', 'after'].map((name, index) => {
      const dir = join(scratch, name)
      mkdirSync(dir)
      const manifest = { 'index.html': { isEntry: true, file: 'main.js' } }
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
      const labels = Array.from({ length: 200 }, (_, i) => 'order-' + i)
      writeFileSync(join(dir, 'main.js'), 'export const labels=' + JSON.stringify(index ? labels : []))
      return dir
    })
    return await cli([
      '--repo',
      app,
      '--all',
      '--base-dist',
      bundles[0],
      '--head-dist',
      bundles[1],
      '--max-growth',
      '64',
      '--race',
      join(app, 'search.mjs'),
      '--rollout',
      join(app, 'contract.mjs'),
      ...args,
    ])
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url)
  process.exitCode = await runDemo(process.argv.slice(2))
