import { isMainThread } from 'node:worker_threads'
import { createContext, Script } from 'node:vm'
import { extractEffects } from './auto-race-model.mjs'

// This function runs inside the same disposable context as the extracted callback.
// No host functions, project imports, environment or real network handles are injected.
function controller(model, make) {
  const views = Object.create(null),
    refs = Object.create(null),
    calls = [],
    timers = new Map()
  let serial = 0,
    cleanup,
    invalid = false,
    previous
  for (const name of model.refs) refs[name] = { current: 0 }
  const assert = (ok) => {
    if (!ok) throw Error()
  }
  const marker = (i) => '__frontend_review_reply_' + i + '__'
  const seen = (i) => JSON.stringify(views).includes(marker(i))
  const snapshot = () => JSON.stringify(views)
  class Controller {
    constructor() {
      this.signal = { aborted: false }
    }
    abort() {
      this.signal.aborted = true
    }
  }
  function watch(promise) {
    // Chained rejections stay local. An exception in a user handler invalidates the probe.
    const then = promise.then.bind(promise)
    then(undefined, () => {})
    promise.then = (ok, fail) => {
      const wrap = (fn) =>
        typeof fn !== 'function'
          ? fn
          : (value) => {
              try {
                return fn(value)
              } catch (error) {
                invalid = true
                throw error
              }
            }
      return watch(then(wrap(ok), wrap(fail)))
    }
    return promise
  }
  function request(...args) {
    const signal = args.find((arg) => arg && typeof arg.aborted === 'boolean') || args[1]?.signal
    const signature = JSON.stringify(args)
    // Echo primitive identifiers used to correlate requests and response objects.
    const identity = Object.create(null)
    if (model.endpoint !== 'fetch')
      for (const arg of args) {
        if (arg && typeof arg === 'object')
          for (const [k, v] of Object.entries(arg))
            if (/Id$/.test(k) && ['string', 'number'].includes(typeof v)) identity[k] = v
      }
    return watch(
      new Promise((resolve, reject) => calls.push({ signal, signature, identity, resolve, reject }))
    )
  }
  function start(key) {
    if (typeof cleanup === 'function') cleanup()
    const props = Object.assign(Object.create(null), model.deps, refs, {
      AbortController: Controller,
      setTimeout: (cb) => {
        timers.set(++serial, cb)
        return serial
      },
      clearTimeout: (id) => timers.delete(id),
      [model.key]: key,
      [model.endpoint]: request,
    })
    for (const name of model.writes)
      props[name] = (value) => {
        views[name] = typeof value === 'function' ? value(views[name]) : value
      }
    const initial = calls.length
    cleanup = make(props)()
    for (const [id, cb] of [...timers]) {
      timers.delete(id)
      cb()
    }
    assert(!timers.size && calls.length === initial + 1)
    if (initial === 1) assert(calls[0].signature !== calls[1].signature)
    if (initial === 2) assert(calls[0].signature === calls[2].signature)
  }
  function settle(index, failure = false) {
    const call = calls[index]
    assert(call && !call.settled)
    call.settled = true
    previous = snapshot()
    if (model.endpoint === 'fetch' && call.signal?.aborted) {
      call.reject(Object.assign(Error('cancelled'), { name: 'AbortError' }))
    } else if (failure) call.reject(Error('synthetic failure'))
    else {
      const tag = marker(index)
      const result = {
        ...call.identity,
        probe: tag,
        items: [tag],
        results: [tag],
        rows: [tag],
        data: tag,
        value: tag,
      }
      call.resolve(
        model.endpoint === 'fetch'
          ? {
              ok: true,
              status: 200,
              probe: tag,
              json: () => Promise.resolve(result),
              text: () => Promise.resolve(tag),
            }
          : result
      )
    }
  }
  function verified() {
    assert(!invalid && timers.size === 0)
    return true
  }
  return {
    start,
    settle,
    success: (index) => verified() && seen(index),
    unchanged: () => verified() && previous === snapshot(),
    changed: () => verified() && previous !== snapshot(),
  }
}

const checks = [
  ['RACE_LATE_SUCCESS', 'Запоздалый ответ A после успеха B'],
  ['RACE_PENDING', 'Ответ A до завершения B'],
  ['RACE_REPEAT', 'Повторный ввод A → B → A'],
  ['RACE_LATE_ERROR', 'Запоздалая ошибка A после успеха B'],
  ['RACE_CURRENT_ERROR', 'Ответ A после ошибки B'],
]

function probe({ code, params, ...model }) {
  const setup = new Script(
    '"use strict"; const run = (' +
      controller.toString() +
      ')(' +
      JSON.stringify(model) +
      ', ({' +
      params.join(',') +
      '}) => (' +
      code +
      '))'
  )
  function sample() {
    const scope = createContext(Object.create(null), {
      microtaskMode: 'afterEvaluate',
      codeGeneration: { strings: false, wasm: false },
    })
    const run = (script) => script.runInContext(scope, { timeout: 100 })
    run(setup)
    return (step) => run(new Script('run.' + step))
  }
  const outcomes = []
  for (const [id, name] of checks) {
    if (!model.catches && (id === 'RACE_LATE_ERROR' || id === 'RACE_CURRENT_ERROR')) continue
    const step = sample()
    step('start("alpha")')
    step('start("beta")')
    function current(index) {
      step('settle(' + index + ')')
      if (!step('success(' + index + ')')) throw Error()
    }
    function stale(index, failed = false) {
      step('settle(' + index + ',' + failed + ')')
      return step('unchanged()')
    }
    let ok
    if (id === 'RACE_PENDING') {
      ok = stale(0)
      current(1)
    } else if (id === 'RACE_REPEAT') {
      step('start("alpha")')
      current(2)
      const second = stale(1),
        first = stale(0)
      ok = second && first
    } else if (id === 'RACE_CURRENT_ERROR') {
      step('settle(1,true)')
      if (!step('changed()')) continue
      ok = stale(0)
    } else {
      current(1)
      ok = stale(0, id === 'RACE_LATE_ERROR')
    }
    outcomes.push({ code: id, name, status: ok ? 'pass' : 'fail' })
  }
  return outcomes
}

export async function autoRace({ files = [] }) {
  const scenarios = [],
    effects = [],
    findings = []
  const details = { scenarios, effects, completed: 0, skipped: 0, unparsed: 0, truncated: false }
  const result = { id: 'race', title: 'Порядок ответов', status: 'skip', findings, details }
  if (isMainThread)
    return { ...result, summary: 'Для запуска эффектов требуется отдельный worker доверенного проекта.' }
  const sources = files
    .filter(
      (f) =>
        typeof f.after === 'string' &&
        /\.[cm]?[jt]sx?$/i.test(f.path) &&
        !/\.(?:test|stories|spec|d)\.[cm]?[jt]sx?$/i.test(f.path) &&
        f.after.includes('react') &&
        /use(?:Layout)?Effect/.test(f.after)
    )
    .sort((a, b) => Number(!!b.changed) - Number(!!a.changed))
  let attempts = 0
  outer: for (const f of sources) {
    let candidates
    try {
      candidates = extractEffects(f)
    } catch {
      details.unparsed++
      continue
    }
    if (!candidates) {
      details.unparsed++
      continue
    }
    for (const { file, line, model } of candidates) {
      if (!model) {
        details.skipped++
        continue
      }
      if (++attempts > 20) {
        details.truncated = true
        break outer
      }
      try {
        const rows = probe(model)
        const failed = rows.filter((row) => row.status === 'fail')
        effects.push({ file, line, status: failed.length ? 'fail' : 'pass', completed: rows.length })
        for (const row of rows)
          scenarios.push({ ...row, file, line, name: file + ':' + line + ' · ' + row.name })
        for (const row of failed)
          findings.push({
            level: 'error',
            file,
            line,
            code: row.code,
            message:
              row.name +
              '. Устаревший запрос изменил наблюдаемое состояние эффекта на синтетических данных. Проверьте контракт последнего запроса.',
          })
      } catch {
        details.skipped++
      }
    }
  }
  details.completed = scenarios.length
  const status = findings.length ? 'fail' : !scenarios.length ? 'skip' : details.truncated ? 'warn' : 'pass'
  const summary =
    (scenarios.length
      ? 'Эффекты React — ' +
        effects.length +
        ', сценарии — ' +
        scenarios.length +
        ', нарушений — ' +
        findings.length +
        '.'
      : 'Выполнимых сценариев для эффектов React не найдено.') +
    ' Пропущено эффектов — ' +
    details.skipped +
    '.' +
    (details.unparsed ? ' Не разобрано файлов — ' + details.unparsed + '.' : '') +
    (details.truncated ? ' Достигнут лимит проверок.' : '')
  return { ...result, status, summary }
}
