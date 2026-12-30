import { parse } from './parse.mjs'

const isFn = (n) => ['FunctionDeclaration', 'ArrowFunctionExpression', 'FunctionExpression'].includes(n?.type)
const id = (n) => (n?.type === 'Identifier' ? n.name : null)
const plain = (name) =>
  /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name) && !['__proto__', 'constructor', 'prototype'].includes(name)
const method = (call) => id(call.callee) || id(call.callee?.property)

function visit(root, inspect) {
  const pending = [root]
  while (pending.length) {
    const node = pending.pop()
    if (!node?.type || inspect(node) === false) continue
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const item of value) if (item?.type) pending.push(item)
      } else if (typeof value?.type === 'string') pending.push(value)
    }
  }
}

function hooks(program) {
  const imports = new Map(),
    spaces = new Set()
  for (const item of program.body) {
    if (item.type !== 'ImportDeclaration' || item.source.value !== 'react') continue
    for (const s of item.specifiers) {
      if (s.type === 'ImportSpecifier') imports.set(id(s.local), id(s.imported))
      else spaces.add(id(s.local))
    }
  }
  return (call) => {
    if (call?.type !== 'CallExpression') return
    if (id(call.callee)) return imports.get(id(call.callee))
    if (spaces.has(id(call.callee.object))) return id(call.callee.property)
  }
}

// Keep only simple React effects where a dependency demonstrably changes a request.
// The runtime additionally verifies that an injected result reaches a state setter.
function describe(call, owner, text) {
  const [fn, array] = call.arguments
  if (
    !isFn(fn) ||
    fn.params.length ||
    fn.async ||
    array?.type !== 'ArrayExpression' ||
    !array.elements.length
  )
    return
  const deps = new Map(),
    used = new Set(),
    writes = [],
    refs = [],
    edits = [],
    requests = []
  for (const e of array.elements) {
    if (id(e)) deps.set(e.name, 'sample')
    else if (
      ['OptionalMemberExpression', 'MemberExpression'].includes(e?.type) &&
      id(e.object) &&
      id(e.property) &&
      !e.computed
    ) {
      if (!plain(e.object.name) || !plain(e.property.name)) return
      if (typeof deps.get(e.object.name) !== 'object') deps.set(e.object.name, {})
      deps.get(e.object.name)[e.property.name] = 'sample'
    }
  }
  let unsupported = false,
    catches = false,
    continuation = false
  const methods = new Set([
    'then',
    'catch',
    'finally',
    'json',
    'text',
    'includes',
    'trim',
    'abort',
    'toString',
    'toLowerCase',
    'toUpperCase',
    'slice',
    'map',
    'filter',
  ])
  const globals = new Set(['setTimeout', 'clearTimeout', 'String', 'Number', 'Boolean', 'encodeURIComponent'])
  visit(fn, (n) => {
    if (n.type === 'TSTypeParameterInstantiation' || n.type === 'TSTypeAnnotation') {
      edits.push([n.start, n.end])
      return false
    }
    if (id(n)) used.add(n.name)
    if (
      n.type === 'BinaryExpression' &&
      ['===', '=='].includes(n.operator) &&
      deps.has(id(n.left)) &&
      n.right.type === 'StringLiteral'
    )
      deps.set(n.left.name, n.right.value)
    if (
      [
        'ImportExpression',
        'ThisExpression',
        'WhileStatement',
        'DoWhileStatement',
        'ForStatement',
        'ForInStatement',
        'ForOfStatement',
        'WithStatement',
        'TaggedTemplateExpression',
        'YieldExpression',
      ].includes(n.type)
    )
      unsupported = true
    if (n.type === 'NewExpression' && !['AbortController', 'Error'].includes(id(n.callee))) unsupported = true
    if (!['CallExpression', 'OptionalCallExpression'].includes(n.type)) return
    const op = method(n)
    if (id(n.callee)) {
      if (globals.has(op) || owner.setters.has(op)) return
      if (/^(fetch|api|request|search|load|get|query|find|lookup)(?:[A-Z_$].*)?$/.test(op)) requests.push(n)
      else unsupported = true
    } else {
      if (op === 'catch') catches = true
      if (op === 'then') continuation = true
      if (!methods.has(op) || n.callee.computed) unsupported = true
    }
  })
  if (unsupported || requests.length !== 1 || !continuation) return
  const request = requests[0]
  const inRequest = new Set()
  for (const arg of request.arguments)
    visit(arg, (n) => {
      if (id(n)) inRequest.add(n.name)
    })
  const candidates = [...deps.keys()].filter(
    (name) => inRequest.has(name) && typeof deps.get(name) === 'string'
  )
  const likely = candidates.filter((name) =>
    /^(q|query|term|search|searchTerm|keyword|filter|input|text|id|\w+Id)$/i.test(name)
  )
  const key = likely.length === 1 ? likely[0] : candidates.length === 1 ? candidates[0] : null
  if (!key) return
  for (const name of owner.setters) if (used.has(name)) writes.push(name)
  for (const name of owner.refs) if (used.has(name)) refs.push(name)
  if (!writes.length) return
  const endpoint = method(request)
  const params = [
    ...new Set([
      ...deps.keys(),
      ...writes,
      ...refs,
      endpoint,
      'setTimeout',
      'clearTimeout',
      'AbortController',
    ]),
  ]
  if (params.some((n) => !plain(n))) return
  let code = text.slice(fn.start, fn.end)
  for (const [a, b] of edits.sort((a, b) => b[0] - a[0]))
    code = code.slice(0, a - fn.start) + code.slice(b - fn.start)
  return { code, params, key, writes, refs, endpoint, deps: Object.fromEntries(deps), catches }
}

export function extractEffects(file) {
  const ast = parse(file.after, file.path)
  if (!ast) return null
  const hook = hooks(ast.program)
  const output = []
  visit(ast.program, (owner) => {
    if (!isFn(owner) || owner.body.type !== 'BlockStatement') return
    const setters = new Set(),
      refs = new Set(),
      effects = []
    for (const stmt of owner.body.body) {
      if (stmt.type === 'VariableDeclaration')
        for (const item of stmt.declarations) {
          if (hook(item.init) === 'useState' && item.id.type === 'ArrayPattern' && id(item.id.elements[1]))
            setters.add(item.id.elements[1].name)
          if (hook(item.init) === 'useRef' && id(item.id)) refs.add(item.id.name)
        }
      if (
        stmt.type === 'ExpressionStatement' &&
        ['useEffect', 'useLayoutEffect'].includes(hook(stmt.expression))
      )
        effects.push(stmt.expression)
    }
    if (!setters.size) return
    for (const call of effects) {
      const callback = call.arguments[0]
      if (!callback || !/\.(?:then|catch)\b|\bawait\b/.test(file.after.slice(callback.start, callback.end)))
        continue
      const model = describe(call, { setters, refs }, file.after)
      output.push({ file: file.path, line: call.loc.start.line, model })
    }
  })
  return output
}
