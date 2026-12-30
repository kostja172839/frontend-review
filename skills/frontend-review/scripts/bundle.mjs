import { compare } from './compare.mjs'

function imports(ast) {
  const lazy = new Set(),
    eager = new Map()
  const nodes = [ast.program ?? ast]
  for (const node of nodes) {
    if (
      node.type === 'ImportExpression' ||
      (node.type === 'CallExpression' && node.callee?.type === 'Import')
    ) {
      const spec = node.source ?? node.arguments[0]
      if (spec?.type === 'StringLiteral') lazy.add(spec.value)
      if (spec?.type === 'TemplateLiteral' && !spec.expressions.length) lazy.add(spec.quasis[0].value.cooked)
    }
    if (
      ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration'].includes(node.type) &&
      node.source
    ) {
      const typeOnly =
        ['type', 'typeof'].includes(node.importKind) ||
        node.exportKind === 'type' ||
        (node.specifiers?.length &&
          node.specifiers.every((s) => s.importKind === 'type' || s.exportKind === 'type'))
      if (!typeOnly && !eager.has(node.source.value)) eager.set(node.source.value, node.loc.start.line)
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) nodes.push(child)
      } else if (value?.type && typeof value.type === 'string') nodes.push(value)
    }
  }
  return { lazy, eager }
}

function findChangedImports({ files = [], changes = [], parse }) {
  const matches = []
  if (!parse) return matches
  const paths = new Set(changes)
  for (const file of files) {
    if (
      !(file.changed ?? paths.has(file.path)) ||
      !file.before ||
      !file.after ||
      !/\.[cm]?[jt]sx?$/i.test(file.path) ||
      !file.before.includes('import')
    )
      continue
    const before = parse(file.before, file.path),
      after = parse(file.after, file.path)
    if (!before || !after) continue
    const old = imports(before),
      next = imports(after)
    for (const [source, line] of next.eager) {
      if (old.lazy.has(source) && !old.eager.has(source)) {
        matches.push({ file: file.path, line, source, retained: next.lazy.has(source) })
      }
    }
  }
  return matches
}

const signed = (n) => (n > 0 ? '+' + n : String(n))
const value = (r) => r.before + ' → ' + r.after + ' Б gzip (' + signed(r.delta) + ')'

export async function reviewBundle(ctx) {
  const findings = []
  const report = (status, summary, details) => ({
    id: 'bundle',
    title: 'Стартовая загрузка и отложенные маршруты',
    status,
    summary,
    findings,
    details,
  })
  const pair = ctx.baseDist != null && ctx.headDist != null
  const budget = ctx.maxGrowth != null || ctx.maxRouteGrowth != null
  for (const { file, line, source, retained } of findChangedImports(ctx)) {
    findings.push({
      level: pair ? 'info' : 'warning',
      code: 'dynamic-to-static',
      file,
      line,
      message:
        (retained
          ? 'К динамическому импорту ' + source + ' добавился статический. '
          : 'Динамический импорт ' + source + ' заменён статическим. ') +
        (pair
          ? 'Проверьте его путь от точки входа. Одно изменение импорта не объясняет всю разницу в байтах.'
          : 'Это риск более ранней загрузки. Без двух сборок влияние на стартовый размер неизвестно.'),
    })
  }
  if (ctx.baseDist == null && ctx.headDist == null) {
    if (budget)
      findings.push({
        level: 'warning',
        code: 'bundle-unmeasured',
        message: 'Для проверки лимитов нужны две сборки Vite с манифестом.',
      })
    return report(findings.length ? 'warn' : 'skip', 'Без сборок Vite размер и прирост загрузки неизвестны.')
  }
  let details
  try {
    details = compare(ctx)
  } catch (error) {
    findings.push({ level: 'error', code: 'invalid-build', message: error.message })
    return report('fail', 'Не удалось прочитать сборку Vite.')
  }
  const { entry, initial, routes } = details
  if (!pair) {
    findings.push({
      level: 'warning',
      code: 'bundle-snapshot',
      message: 'Есть только одна сборка. Сравнение и проверка прироста недоступны.',
    })
    return report(
      'warn',
      entry + ' — старт ' + (initial.after ?? initial.before) + ' Б gzip, без сравнения.',
      details
    )
  }
  const check = (item, name, code) => {
    if (item.overBudget)
      findings.push({
        level: 'error',
        code,
        message:
          name +
          ' — ' +
          value(item) +
          '. Лимит прироста +' +
          item.limit +
          ' Б превышен на ' +
          (item.delta - item.limit) +
          ' Б.',
      })
  }
  check(initial, entry, 'initial-budget')
  for (const route of routes) {
    if (route.state === 'matched') {
      check(route, route.key, 'route-budget')
    } else {
      const added = route.state === 'added'
      findings.push({
        level: route.limit == null ? 'info' : 'warning',
        code: 'route-' + route.state,
        message:
          (added ? 'Новый путь ' : 'В новой сборке нет пути ') +
          route.key +
          (added ? ' — ' : ', было ') +
          (route.after ?? route.before) +
          ' Б gzip. ' +
          'Нет пары для сравнения. Проверьте возможное переименование или изменение способа загрузки.',
      })
    }
  }
  const status = findings.some((f) => f.level === 'error')
    ? 'fail'
    : findings.some((f) => f.level === 'warning')
      ? 'warn'
      : 'pass'
  const matched = routes.filter((r) => r.state === 'matched')
  const largest = matched.filter((r) => r.delta > 0).sort((a, b) => b.delta - a.delta)[0]
  const summary =
    entry +
    ' — старт ' +
    value(initial) +
    '. Сопоставлено маршрутов — ' +
    matched.length +
    (largest ? '. Наибольший прирост у ' + largest.key + ' (' + signed(largest.delta) + ' Б gzip).' : '.')
  return report(status, summary, details)
}
