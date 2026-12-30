import { createHash } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'

const manifest = JSON.parse(readFileSync(new URL('./lock.json', import.meta.url), 'utf8'))
if (!process.argv[2]) throw Error('Provide a new destination directory')
const target = resolve(process.argv[2])
const files = Object.entries(manifest.engine_sha256).map(([name, hash]) => {
  if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) || name.split('/').some(part => part.startsWith('.')))
    throw Error('Invalid manifest entry')
  const old = new URL('./original/' + name + '.txt', import.meta.url)
  const src = existsSync(old) ? old : new URL('../skills/frontend-review/' + name, import.meta.url)
  const bytes = readFileSync(src)
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('Checksum mismatch for ' + name)
  return [resolve(target, name), bytes]
})
mkdirSync(target)
for (const [file, bytes] of files) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, bytes, { flag: 'wx' })
}
console.log('Verified and exported ' + files.length + ' files for frontend-review ' + manifest.engine)
