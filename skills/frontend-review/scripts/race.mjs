// Static checks inspect parsed source only. The optional adapter is loaded by the caller.
const functions = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
const call = (n) => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression'
const property = (n) => (n?.type === 'Identifier' ? n.name : n?.property?.name)
const identifier = (n) => (n?.type === 'Identifier' ? n.name : null)
const each = (root, visit) => {
  const pending = [root]
  while (pending.length) {
    const n = pending.pop()
    if (!n?.type || visit(n) === false) continue
    for (const value of Object.values(n)) {
      if (Array.isArray(value)) {
        for (const item of value) if (item?.type) pending.push(item)
      } else if (value?.type && typeof value.type === 'string') pending.push(value)
    }
  }
}

function namesIn(node) {
  const names = new Set()
  each(node, (n) => {
    if (identifier(n)) names.add(n.name)
  })
  return names
}

function reactHooks(ast) {
  const named = new Map(),
    spaces = new Set()
  for (const n of ast.program.body) {
    if (n.type !== 'ImportDeclaration' || n.source.value !== 'react' || n.importKind === 'type') continue
    for (const s of n.specifiers) {
      if (s.type === 'ImportSpecifier') named.set(s.local.name, s.imported.name)
      else spaces.add(s.local.name)
    }
  }
  return (n) => {
    if (!call(n)) return undefined
    if (identifier(n.callee)) return named.get(n.callee.name)
    if (spaces.has(identifier(n.callee.object))) return property(n.callee)
  }
}

// Scope the heuristic to a changing effect or a text-input event, with a known React writer.
function candidates(ast, source) {
  const hook = reactHooks(ast)
  const candidates = []
  each(ast, (owner) => {
    if (!functions.has(owner.type)) return
    const setters = new Set(),
      locals = new Map(),
      triggers = []
    each(owner.body, (n) => {
      if (functions.has(n.type)) {
        if (n.id) locals.set(n.id.name, n)
        return false
      }
      if (n.type === 'VariableDeclarator') {
        if (n.id.type === 'ArrayPattern' && ['useState', 'useReducer'].includes(hook(n.init))) {
          const setter = identifier(n.id.elements[1])
          if (setter) setters.add(setter)
        }
        const init = hook(n.init) === 'useCallback' ? n.init.arguments[0] : n.init
        if (identifier(n.id) && functions.has(init?.type)) locals.set(n.id.name, init)
      }
      if (['useEffect', 'useLayoutEffect'].includes(hook(n))) {
        const deps = n.arguments[1]
        if (deps?.type !== 'ArrayExpression' || deps.elements.length)
          triggers.push({ node: n, fn: n.arguments[0], kind: hook(n), deps })
      }
      if (n.type === 'JSXAttribute' && ['onChange', 'onInput', 'onSearch'].includes(n.name.name))
        triggers.push({ node: n, fn: n.value?.expression, kind: n.name.name })
    })
    if (!setters.size) return
    for (const trigger of triggers) {
      const { node, kind, deps } = trigger
      const fn = locals.get(identifier(trigger.fn)) ?? trigger.fn
      if (!functions.has(fn?.type)) continue
      const dependencies = deps?.type === 'ArrayExpression' ? namesIn(deps) : null
      const relates = (expr) => !dependencies || [...namesIn(expr)].some((x) => dependencies.has(x))
      const writes = [],
        waits = [],
        callbacks = [],
        guards = new Set()
      let abort = false,
        signal = false,
        mutation = false
      each(fn.body, (n) => {
        if (n.type === 'AwaitExpression' && relates(n.argument)) waits.push(n)
        if (n.type === 'Identifier' && n.name === 'signal') signal = true
        if (
          n.type === 'ObjectProperty' &&
          property(n.key) === 'method' &&
          /^(post|put|delete|patch)$/i.test(n.value?.value)
        )
          mutation = true
        if (['IfStatement', 'ConditionalExpression', 'LogicalExpression'].includes(n.type)) {
          const test = n.test ?? n.left
          for (const name of namesIn(test)) guards.add(name)
        }
        if (!call(n)) return
        const method = property(n.callee)
        if (method === 'abort') abort = true
        if (/^(post|put|delete|patch|mutate|mutateAsync)$/i.test(method)) mutation = true
        if (setters.has(identifier(n.callee))) writes.push(n)
        if (method === 'then' && relates(n.callee.object)) {
          for (const cb of n.arguments) {
            callbacks.push(cb)
            if (setters.has(identifier(cb))) writes.push(cb)
          }
        }
      })
      const protectedWrite = [...guards].some((k) =>
        /^(ignore|cancelled|canceled|active|alive|mounted|disposed|stale|aborted|current|is(?:Current|Active|Mounted|Stale|Latest|Cancelled|Canceled)|requestId|generation|latest|ownsView)$/i.test(
          k
        )
      )
      if (mutation || protectedWrite || (abort && signal)) continue
      const write = writes
        .sort((a, b) => a.start - b.start)
        .find(
          (w) =>
            waits.some((a) => a.start < w.end) ||
            callbacks.some((cb) => cb.start <= w.start && w.end <= cb.end)
        )
      if (!write) continue
      const line = write.loc?.start.line
      const method = owner.id?.name || identifier(trigger.fn)
      const label = [method, kind].filter(Boolean).join(' · ')
      const signature = source.slice(node.start, node.end) + '\n' + source.slice(fn.start, fn.end)
      candidates.push({ signature, line, label })
    }
  })
  return candidates
}

function inspect(ctx) {
  const findings = []
  let scanned = 0,
    unreadable = 0
  for (const f of ctx.files ?? []) {
    if (
      !f.changed ||
      typeof f.after !== 'string' ||
      !/\.[cm]?[jt]sx?$/.test(f.path) ||
      /\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/.test(f.path)
    )
      continue
    try {
      const after = ctx.parse(f.after, f.path)
      if (!after) {
        unreadable++
        continue
      }
      const before = f.before && ctx.parse(f.before, f.path)
      if (f.before && !before) unreadable++
      const previous = new Map()
      for (const { signature } of before ? candidates(before, f.before) : [])
        previous.set(signature, (previous.get(signature) ?? 0) + 1)
      for (const { signature, line, label } of candidates(after, f.after)) {
        if (previous.get(signature)) {
          previous.set(signature, previous.get(signature) - 1)
          continue
        }
        findings.push({
          level: 'warning',
          code: 'RACE_POSSIBLE',
          file: f.path,
          line,
          message:
            label +
            ' обновляет состояние после асинхронного вызова. Проверьте два запроса в обратном порядке. Защита может находиться в вызываемом коде.',
        })
      }
      scanned++
    } catch {
      unreadable++
    }
  }
  if (unreadable)
    findings.push({
      level: 'info',
      code: 'RACE_PARSE_SKIPPED',
      message: 'Файлы, которые не удалось разобрать статически — ' + unreadable + '.',
    })
  return { findings, scanned, unreadable }
}

function check(value) {
  if (!value) throw new Error('Unsupported race adapter')
}

// Each schedule gets its own instance. Compare synthetic values locally and never
// return project results, error text or exception stacks in a report.
function harness(adapter) {
  const calls = []
  const controller = adapter.create((key) => {
    const request = new Promise((resolve, reject) => calls.push({ key, resolve, reject }))
    // Keep an invalid adapter that drops a request from leaking an unhandled rejection.
    request.catch(() => {})
    return request
  })
  const read = () => {
    const view = controller.read()
    check(
      view &&
        (view.value === null || typeof view.value === 'string') &&
        typeof view.loading === 'boolean' &&
        typeof view.error === 'boolean'
    )
    return { value: view.value, loading: view.loading, error: view.error }
  }
  function start(key) {
    const index = calls.length
    const completion = controller.search(key)
    check(typeof completion?.then === 'function')
    // Attach rejection handling immediately, including to incompatible adapters.
    const done = Promise.resolve(completion).then(
      () => true,
      () => false
    )
    check(calls.length === index + 1 && calls[index].key === key)
    return async (result) => {
      if (result === null) calls[index].reject(new Error('Synthetic request failed'))
      else calls[index].resolve(result)
      check(await done)
      return read()
    }
  }
  return { start, read }
}

async function exercise(adapter, report) {
  const names = {
    RACE_LATE_SUCCESS: 'Поздний ответ A после успеха B',
    RACE_LATE_ERROR: 'Поздняя ошибка A после успеха B',
    RACE_PENDING: 'Ответ A, пока B ещё загружается',
    RACE_CURRENT_ERROR: 'Поздний ответ A после ошибки B',
    RACE_REPEAT: 'Повторный ввод A → B → A',
  }
  const expect = (ok, code, message) => {
    report.completed++
    report.scenarios.push({ name: names[code], code, status: ok ? 'pass' : 'fail' })
    if (!ok) report.errors.push({ level: 'error', code, message })
  }
  const success = (s, value) => s.value === value && !s.loading && !s.error
  const probe = harness(adapter)
  const first = probe.start('a')
  check(probe.read().loading && success(await first('alpha'), 'alpha'))
  const failed = await probe.start('b')(null)
  check(failed.error && !failed.loading)
  for (const scenario of ['late-success', 'late-error', 'pending', 'new-error', 'repeat']) {
    const { start, read } = harness(adapter)
    const a = start('a'),
      b = start('b')
    check(read().loading)
    if (scenario === 'pending') {
      const state = await a('alpha')
      expect(
        state.loading && !state.error && state.value !== 'alpha',
        'RACE_PENDING',
        'Первый ответ изменил результат или индикатор до завершения второго запроса.'
      )
      check(success(await b('beta'), 'beta'))
    } else if (scenario === 'new-error') {
      const current = await b(null)
      check(current.error && !current.loading)
      const late = await a('alpha')
      expect(
        late.error && !late.loading && late.value === current.value,
        'RACE_CURRENT_ERROR',
        'Старый ответ изменил состояние после ошибки актуального запроса.'
      )
    } else if (scenario === 'repeat') {
      const again = start('a')
      check(success(await again('again'), 'again'))
      const mid = await b('beta'),
        last = await a('alpha')
      expect(
        success(mid, 'again') && success(last, 'again'),
        'RACE_REPEAT',
        'После запросов A → B → A более ранний ответ изменил результат последнего A.'
      )
    } else {
      check(success(await b('beta'), 'beta'))
      const staleError = scenario === 'late-error'
      const state = await a(staleError ? null : 'alpha')
      expect(
        success(state, 'beta'),
        staleError ? 'RACE_LATE_ERROR' : 'RACE_LATE_SUCCESS',
        staleError
          ? 'Ошибка первого запроса затронула уже показанный второй результат.'
          : 'Первый ответ изменил уже показанный второй результат.'
      )
    }
  }
}

export async function reviewRace(ctx) {
  const { findings, scanned, unreadable } = inspect(ctx)
  const info = { id: 'race', title: 'Порядок ответов', findings }
  const details = { scanned, unreadable, completed: 0, scenarios: [] }
  const suspects = findings.filter((x) => x.level === 'warning').length
  if (ctx.race === undefined) {
    return {
      ...info,
      details,
      status: suspects ? 'warn' : 'skip',
      summary: suspects
        ? 'Подозрительные обновления состояния — ' + suspects + '. Нужна проверка порядка ответов.'
        : unreadable
          ? 'Не все изменения удалось разобрать. Поведение не проверялось.'
          : 'Подходящих изменений для статического предупреждения нет. Поведение не проверялось.',
    }
  }
  let timer
  const report = { completed: 0, errors: [], scenarios: details.scenarios }
  try {
    await Promise.race([
      exercise(ctx.race, report),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), 1500)
      }),
    ])
  } catch {
    findings.push({
      level: 'warning',
      code: 'RACE_INCOMPLETE',
      message: 'Проверка прервана. Сверьте контракт адаптера, обработку ошибки и лимит 1,5 с.',
    })
  } finally {
    clearTimeout(timer)
  }
  details.completed = report.completed
  findings.unshift(...report.errors)
  const status = report.errors.length
    ? 'fail'
    : suspects || unreadable || report.completed !== 5
      ? 'warn'
      : 'pass'
  const summary =
    'Адаптер проверен в ' +
    report.completed +
    ' из 5 сценариев. Нарушений — ' +
    report.errors.length +
    '.' +
    (suspects ? ' Отдельные предупреждения по коду требуют проверки.' : '')
  return { ...info, status, summary, details }
}
