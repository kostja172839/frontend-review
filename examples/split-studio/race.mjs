// Isolated preview effect from Split Studio commit 50ecc094fdab00d8f474f0f6334fd16a35332006.
// No application imports, server, React renderer or project dependencies.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compileFunction } from 'node:vm'
import { parse } from '../../skills/frontend-review/scripts/parse.mjs'

const expected = 'b856b22fb8d612dd476c89c76916d24e5a4552fa04bcf54529e2b3270f82ee58'

function extractEffect(source, simulateMissingGuard) {
  const ast = parse(source, 'src/App.tsx')
  const matches = []
  function walk(node) {
    if (!node?.type) return
    if (node.type === 'CallExpression' && node.callee.name === 'useEffect') {
      const [fn, deps] = node.arguments
      if (fn && deps?.elements?.some((x) => x?.name === 'entityId')) {
        const code = source.slice(fn.start, fn.end)
        if (createHash('sha256').update(code).digest('hex') === expected) matches.push(code)
      }
    }
    for (const item of Object.values(node)) {
      if (Array.isArray(item)) item.forEach(walk)
      else if (item?.type) walk(item)
    }
  }
  walk(ast)
  if (matches.length !== 1) throw Error('Эффект Split Studio отличается от проверенного примера.')
  let js = matches[0].replace('api<ResolvedSplit>(', 'api(')
  if (simulateMissingGuard) js = js.replace('disposed = true;', 'disposed = false;')
  return compileFunction('"use strict"; return (' + js + ')()', [
    'record',
    'effectiveDefinition',
    'page',
    'entityId',
    'api',
    'setDocument',
    'setPreviewError',
    'setLoadingPreview',
    'setTimeout',
    'clearTimeout',
  ])
}

export default function adapter(profile) {
  return preview(profile, false)
}
export function withoutDisposal(profile) {
  return preview(profile, true)
}

async function preview({ root }, simulateMissingGuard) {
  const text = await readFile(join(root, 'src', 'App.tsx'), 'utf8')
  const runEffect = extractEffect(text.replaceAll('\r\n', '\n'), simulateMissingGuard)
  return {
    create(request) {
      let document, cleanup, previousSignal
      let error = false,
        loading = false
      return {
        search(key) {
          cleanup?.()
          if (previousSignal && !previousSignal.aborted) throw Error('Нет отмены прежнего запроса.')
          let complete, timer
          const api = (path, body, method, signal) => {
            if (path !== '/resolve' || method !== 'POST' || body.entityId !== key || signal.aborted)
              throw Error('Форма запроса изменилась.')
            previousSignal = signal
            // Deliberately allow an in-flight reply to arrive after cleanup.
            const response = request(body.entityId).then((value) => ({
              entityId: body.entityId,
              templateId: body.templateId,
              templateRevision: 1,
              instanceId: 'example-' + key,
              previewValue: value,
            }))
            // All callbacks of this pinned effect are synchronous promise continuations.
            // Drain the chain before reading its state, with no arbitrary sleep.
            const flush = () => new Promise((resolve) => setImmediate(resolve))
            complete = response.then(flush, flush)
            return response
          }
          cleanup = runEffect(
            { id: 'sample' },
            {},
            'application',
            key,
            api,
            (update) => {
              document = update(document)
            },
            (message) => {
              error = Boolean(message)
            },
            (value) => {
              loading = value
            },
            (callback) => {
              timer = callback
              return 1
            },
            () => {}
          )
          // Both intents reach the request boundary before their responses are scheduled.
          timer()
          return complete
        },
        read: () => ({ value: document?.previewValue ?? null, loading, error }),
      }
    },
  }
}
