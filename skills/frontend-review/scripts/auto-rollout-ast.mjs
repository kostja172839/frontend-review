import { posix } from 'node:path'
import { parse } from './parse.mjs'

const source = /\.[cm]?[jt]sx?$/i
const config =
  /(?:^|\/)(?:webpack|vite|rspack|rsbuild|next|federation|module[-.]?federation|mf)(?:[.-][^/]+)?\.[cm]?[jt]s$/i
const ignored =
  /(?:^|\/)(?:__tests__|__mocks__|e2e|tests?|specs?)\/|\.(?:spec|test|stories|d)\.[cm]?[jt]sx?$/i

function walk(ast, fn) {
  const todo = [ast]
  while (todo.length) {
    const n = todo.pop()
    fn(n)
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) {
        for (const child of v) if (child?.type) todo.push(child)
      } else if (v?.type) todo.push(v)
    }
  }
}
function literal(n) {
  if (n?.type === 'StringLiteral') return n.value
  if (n?.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis[0].value.cooked
}
function mapOf(n) {
  if (n?.type !== 'ObjectExpression') return null
  const map = new Map()
  for (const p of n.properties) {
    if (p.type !== 'ObjectProperty' || p.computed) return null
    const name = p.key.name ?? p.key.value
    if (typeof name !== 'string' || map.has(name)) return null
    map.set(name, p.value)
  }
  return map
}
const id = (n) => n?.name ?? n?.value
// Only accept one literal config object. Arrays, computed options and factories
// can emit independent builds which can't be established from the syntax alone.
function buildShape(ast) {
  const declarations = []
  for (const n of ast.program.body) {
    if (n.type === 'ExportDefaultDeclaration') declarations.push(n.declaration)
    if (n.type === 'ExpressionStatement' && n.expression.type === 'AssignmentExpression') {
      const { left, right } = n.expression
      if (left.object?.name === 'module' && left.property?.name === 'exports') declarations.push(right)
      else return null
    }
  }
  if (declarations.length !== 1) return null
  let node = declarations[0]
  if (node.type === 'CallExpression' && node.callee.name === 'defineConfig' && node.arguments.length === 1)
    node = node.arguments[0]
  const options = mapOf(node)
  if (!options) return null
  const build = options.has('build') ? mapOf(options.get('build')) : new Map()
  if (!build) return null
  const separate = [
    'library',
    'libraryTarget',
    'lib',
    'input',
    'external',
    'externals',
    'remotes',
    'exposes',
    'preserveModules',
    'ssr',
    'rollupOptions',
    'rolldownOptions',
    'tools',
    'environments',
    'root',
  ]
  if (separate.some((key) => options.has(key) || build.has(key))) return null
  if (build.has('output') || build.has('entry')) return null
  if (options.has('output')) {
    const output = mapOf(options.get('output'))
    if (output?.size !== 1 || !literal(output.get('filename'))) return null
  }
  const entry = literal(options.get('entry'))
  if (options.has('entry') && !entry) return null
  return { entry }
}
function indexFile(path, text) {
  if (text == null) return null
  const ast = parse(text, path)
  if (!ast) return { invalid: true, imports: [], configs: [] }
  const names = new Set(),
    imports = [],
    reexports = [],
    configs = []
  let open = false,
    esm = false
  for (const n of ast.program.body) {
    if (n.type === 'ImportDeclaration' && n.importKind !== 'type') {
      const values = n.specifiers.filter((s) => s.importKind !== 'type')
      if (n.specifiers.length && !values.length) continue
      const required = values.flatMap((s) =>
        s.type === 'ImportDefaultSpecifier'
          ? ['default']
          : s.type === 'ImportSpecifier'
            ? [id(s.imported)]
            : []
      )
      imports.push({ spec: n.source.value, required, line: n.loc.start.line, direct: true })
    }
    if (
      n.source &&
      n.exportKind !== 'type' &&
      (n.type === 'ExportAllDeclaration' ||
        (n.type === 'ExportNamedDeclaration' && n.specifiers.some((s) => s.exportKind !== 'type')))
    )
      reexports.push(n.source.value)
    if (n.type === 'ExportDefaultDeclaration') {
      esm = true
      names.add('default')
    }
    if (n.type === 'ExportAllDeclaration' && n.exportKind !== 'type') open = true
    if (n.type !== 'ExportNamedDeclaration' || n.exportKind === 'type') continue
    const decl = n.declaration
    if (decl?.declare) continue
    esm = true
    if (decl?.id?.name) names.add(decl.id.name)
    for (const d of decl?.declarations ?? []) {
      if (d.id.type === 'Identifier') names.add(d.id.name)
      else open = true
    }
    for (const s of n.specifiers) if (s.exportKind !== 'type') names.add(id(s.exported))
  }
  const mf =
    (config.test(path) &&
      /ModuleFederationPlugin|moduleFederation|@module-federation\/|@originjs\/vite-plugin-federation|\bfederation\s*\(/.test(
        text
      )) ||
    /(?:^|\/)(?:module[-.]?federation|federation|mf)\.config\./i.test(path)
  if (mf || /\b(?:loadRemote|import)\s*\(/.test(text))
    walk(ast, (n) => {
      if (
        n.type === 'CallExpression' &&
        (n.callee.type === 'Import' ||
          n.callee.name === 'loadRemote' ||
          n.callee.property?.name === 'loadRemote')
      ) {
        const spec = literal(n.arguments[0])
        if (spec)
          imports.push({
            spec,
            required: [],
            line: n.loc.start.line,
            direct: false,
            lazy:
              n.callee.type === 'Import' &&
              n.arguments.length === 1 &&
              !/@vite-ignore|webpackIgnore/.test(text.slice(n.start, n.end)),
          })
      }
      if (!mf || n.type !== 'ObjectExpression') return
      const opts = mapOf(n)
      if (!opts || !(opts.has('exposes') || opts.has('remotes'))) return
      const name = literal(opts.get('name'))
      const exposes = mapOf(opts.get('exposes'))
      const remotes = mapOf(opts.get('remotes'))
      const literalMap = (key, map) =>
        !opts.has(key) || (map?.size > 0 && [...map.values()].every((value) => literal(value)))
      const explicit = Boolean(
        name && !opts.has('shared') && literalMap('exposes', exposes) && literalMap('remotes', remotes)
      )
      configs.push({
        file: path,
        dir: posix.dirname(path),
        name,
        exposes,
        remotes,
        explicit,
        line: n.loc.start.line,
      })
    })
  return {
    names,
    imports,
    reexports,
    configs,
    build: config.test(path) ? buildShape(ast) : undefined,
    open: open || !esm || /\b(?:module\.exports|exports\.)/.test(text),
  }
}

// Keep the projection small. AST objects for ordinary modules are not retained.
export function indexVersions(files) {
  const make = () => ({ modules: new Map(), providers: new Map(), consumers: [] })
  const old = make(),
    next = make()
  const changed = new Set()
  function add(version, path, mod) {
    if (!mod) return
    version.modules.set(path, mod)
    for (const c of mod.configs) {
      if (c.remotes) version.consumers.push(c)
      if (c.name && c.exposes) {
        if (version.providers.has(c.name)) version.providers.set(c.name, null)
        else version.providers.set(c.name, c)
      }
    }
  }
  for (const f of files) {
    if (!source.test(f.path) || ignored.test(f.path)) continue
    const before = indexFile(f.path, f.before)
    const after = f.after === f.before ? before : indexFile(f.path, f.after)
    add(old, f.path, before)
    add(next, f.path, after)
    if (f.before !== f.after) changed.add(f.path)
  }
  return { versions: [old, next], changed }
}

export function resolveLocal(version, file, spec) {
  if (!/^\.{1,2}\//.test(spec) || /[?#]/.test(spec)) return
  const stem = posix.join(posix.dirname(file), spec)
  if (version.modules.has(stem)) return stem
  const candidates = []
  for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cjs', '.cts']) {
    candidates.push(stem + ext, stem + '/index' + ext)
  }
  if (/\.jsx?$/.test(stem)) candidates.push(stem.replace(/\.js(x?)$/, '.ts$1'))
  const matches = candidates.filter((path) => version.modules.has(path))
  if (matches.length === 1) return matches[0]
}

export function remoteTarget(version, file, spec) {
  if (!/^[\w.-]+\/[\w./-]+$/.test(spec)) return
  const alias = spec.split('/')[0]
  const local = version.consumers
    .filter((c) => c.dir === '.' || file.startsWith(c.dir + '/'))
    .sort((a, b) => b.dir.length - a.dir.length)
  if (!local.length || local[0].dir === local[1]?.dir) return
  const config = local[0]
  const entry = config.remotes.get(alias)
  if (!entry) return
  const url = literal(entry) ?? literal(mapOf(entry)?.get('external'))
  if (!url) return
  const explicit = /^([\w.-]+)@/.exec(url)?.[1]
  return { provider: explicit ?? alias, key: '.' + spec.slice(alias.length), config: config.file }
}
