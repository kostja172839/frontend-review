// Read-only control, pinned to two reviewed FinalSDUI commits and TypeScript 5.9.3.
// Only local files and Git objects are used. The VM shares a realm across the two
// modules for instanceof Function. The VM is not a security sandbox.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { createContext, runInContext } from 'node:vm'

const prior = 'a34bf61b9c91b09c6ee7c3d6b45211c3dd146967'
const next = '50ecc094fdab00d8f474f0f6334fd16a35332006'
const hostFile = 'src/runtime/connector-data.ts'
const widgetFile = 'src/widgets/demo-connector.tsx'
const expected = new Map([
  [hostFile, '0f38cca57339b5d0992b2e0117024e3dcfe871ad04f87944f2ef54230417a523'],
  [widgetFile, 'e53957d6abfc3918003d45dd34d2e39b0ca6a0daf6ad2e7abde67a34922ad70a'],
])

function verify(bytes, digest) {
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw Error('Файл не совпадает с проверенным экземпляром Split Studio или TypeScript 5.9.3.')
  }
}

function readPair(root, ref) {
  return [hostFile, widgetFile].map((file) => {
    const bytes = execFileSync('git', ['--no-replace-objects', 'cat-file', 'blob', ref + ':' + file], {
      cwd: root,
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 64000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    verify(bytes, expected.get(file))
    return bytes.toString('utf8')
  })
}

function load(ts, file, source, context) {
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  return runInContext(
    '(function () { const exports = {};\n' + outputText + '\nreturn exports })()',
    context,
    { filename: file, timeout: 1500 }
  )
}

function requireStub(name) {
  if (name === 'react/jsx-runtime') {
    const jsx = (type, props) => ({ type, props })
    return { jsx, jsxs: jsx, Fragment: 'Fragment' }
  }
  if (name === '../ui') return { Button: 'Button' }
  if (name === '../runtime/connector') {
    // The pinned example uses one named factory. Only its arguments matter here.
    return new Proxy({}, {
      get: (_, key) => typeof key === 'string' && /^create\w+WidgetAdapter$/.test(key)
        ? (component, options) => ({ component, options })
        : undefined,
    })
  }
  if (name === './demo-connector.css') return {}
  throw Error('Неожиданный импорт за пределами проверенного примера.')
}

function buttons(node) {
  if (Array.isArray(node)) return node.flatMap(buttons)
  if (node?.type === 'Button') return [node.props]
  return node?.props ? buttons(node.props.children) : []
}

export default function splitStudio(profile) {
  return connector(profile, false)
}
export function breakingChange(profile) {
  return connector(profile, true)
}

async function connector({ root = process.cwd(), base = prior, head = next } = {}, simulateRename) {
  if (base !== prior || head !== next) throw Error('Нужны base a34bf61 и HEAD 50ecc09 в FinalSDUI.')
  const old = readPair(root, base),
    current = readPair(root, head)
  if (simulateRename) current[1] = current[1].replaceAll("'onView'", "'onOpen'")
  const compiler = resolve(root, 'node_modules/typescript/lib/typescript.js')
  verify(readFileSync(compiler), '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675')
  const ts = createRequire(import.meta.url)(compiler)
  const refs = new Map([
    [base.slice(0, 7), old],
    [head.slice(0, 7), current],
  ])
  return {
    hosts: [...refs.keys()],
    remotes: [...refs.keys()],
    probe(host, remote) {
      const context = createContext({ require: requireStub })
      const { createConnectorData } = load(ts, hostFile, refs.get(host)[0], context)
      const { demoConnectorRegistry } = load(ts, widgetFile, refs.get(remote)[1], context)
      const events = []
      const mounted = (key, bindings) => {
        const { component, options } = demoConnectorRegistry[key]
        const data = createConnectorData({ events: bindings }, (event) => events.push(event), options)
        return buttons(component({ name: options.name, data }))
      }
      const history = mounted('taskman-history', { setOpened: { type: 'close' } })
      const viewer = mounted('document-uploader', { onView: { type: 'host', name: 'viewDocument' } })
      const unbound = mounted('document-uploader', {})
      if (
        history.length !== 1 ||
        viewer.length !== 1 ||
        viewer[0].disabled ||
        unbound.length !== 1 ||
        !unbound[0].disabled
      )
        return false
      history[0].onClick()
      viewer[0].onClick()
      return (
        events.length === 2 &&
        events[0].type === 'close' &&
        events[1].type === 'host' &&
        events[1].name === 'viewDocument' &&
        events[1].args?.length === 1 &&
        events[1].args[0]?.id === 'demo-document'
      )
    },
  }
}
