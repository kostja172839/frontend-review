import { posix } from 'node:path'

const code = /\.[cm]?[jt]sx?$/i
const test = /(?:^|\/)(?:__tests__|e2e|tests?|specs?)\/|\.(?:spec|test)\./i
const entry = /(?:^|\/)(?:main|entry|client|bootstrap|app|index)\.[cm]?[jt]sx?$/i
const suffixes = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cjs', '.cts', '.json', '.css']
const literal = (node) =>
  node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : node?.value
function resolveImport(from, spec, known) {
  if (typeof spec !== 'string' || !/^(?:\.{1,2}\/|\/|@\/)/.test(spec)) return
  const path = spec.replace(/[?#].*$/, '')
  const target = path.startsWith('@/')
    ? 'src/' + path.slice(2)
    : path.startsWith('/')
      ? path.slice(1)
      : posix.join(posix.dirname(from), path)
  const norm = posix.normalize(target)
  if (known.has(norm)) return norm
  for (const name of [
    norm,
    norm + '/index',
    ...(/\.jsx?$/.test(norm) ? [norm.replace(/\.jsx?$/, '')] : []),
  ]) {
    for (const ext of suffixes) if (known.has(name + ext)) return name + ext
  }
}
function graphFor(files, side, parse, unparsed) {
  const graph = new Map(),
    known = new Set(files.filter((f) => f[side] != null).map((f) => f.path))
  for (const f of files) {
    if (!known.has(f.path) || !code.test(f.path) || f.path.endsWith('.d.ts')) continue
    const ast = parse(f[side], f.path)
    if (!ast) {
      unparsed.add(f.path)
      continue
    }
    const nodes = [ast.program]
    function add(spec, lazy = false) {
      const imported = resolveImport(f.path, spec, known)
      if (!imported) return
      if (!graph.has(imported)) graph.set(imported, [])
      graph.get(imported).push({ file: f.path, lazy })
    }
    while (nodes.length) {
      const node = nodes.pop()
      if (
        ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) &&
        node.source &&
        node.importKind !== 'type' &&
        node.exportKind !== 'type' &&
        !(
          node.specifiers?.length &&
          node.specifiers.every((s) => s.importKind === 'type' || s.exportKind === 'type')
        )
      )
        add(node.source.value)
      if (node.type === 'CallExpression') {
        if (node.callee.type === 'Import') add(literal(node.arguments[0]), true)
        else if (node.callee.name === 'require') add(literal(node.arguments[0]))
      }
      if (node.type === 'ImportExpression') add(literal(node.source), true)
      for (const item of Object.values(node)) {
        if (Array.isArray(item)) {
          for (const child of item) if (typeof child?.type === 'string') nodes.push(child)
        } else if (typeof item?.type === 'string') nodes.push(item)
      }
    }
  }
  return graph
}
export function impact({ files, changes, parse }) {
  const unparsed = new Set(),
    chains = [],
    tests = new Set(),
    consumers = new Set()
  const current = graphFor(files, 'after', parse, unparsed)
  const removed = new Set(files.filter((f) => f.after == null && f.before != null).map((f) => f.path))
  const old = removed.size ? graphFor(files, 'before', parse, unparsed) : null
  let truncated = false
  for (const file of changes) {
    if (test.test(file)) {
      if (!removed.has(file)) tests.add(file)
      continue
    }
    if (chains.length >= 400) {
      truncated = true
      break
    }
    const graph = removed.has(file) ? old : current
    const queue = [{ file, chain: [file], lazy: false }],
      seen = new Set([file])
    for (const step of queue) {
      const callers = graph.get(step.file) || []
      if (step.chain.length > 1) {
        consumers.add(step.file)
        const isTest = test.test(step.file)
        if (isTest && !removed.has(step.file)) tests.add(step.file)
        if (isTest || entry.test(step.file) || step.lazy) {
          chains.push({
            file,
            chain: step.chain,
            kind: isTest ? 'test' : step.lazy ? 'lazy' : 'entry',
            revision: removed.has(file) ? 'base' : 'head',
          })
          if (isTest) continue
        }
      }
      if (seen.size > 2000 || chains.length >= 400 || step.chain.length >= 40) {
        truncated = true
        break
      }
      for (const caller of callers) {
        if (!seen.has(caller.file)) {
          seen.add(caller.file)
          queue.push({
            file: caller.file,
            chain: [caller.file, ...step.chain],
            lazy: step.lazy || caller.lazy,
          })
        }
      }
    }
  }
  return {
    chains,
    tests: [...tests].sort(),
    consumers: consumers.size,
    unparsed: [...unparsed].sort(),
    truncated,
  }
}
