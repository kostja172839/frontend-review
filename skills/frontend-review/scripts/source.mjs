// File/line checks only flag new source patterns. They are never presented as runtime failures.
const rules = {
  FORM_DEFAULT: [
    'Вспомогательная кнопка внутри формы может отправить её вместе с обработчиком.',
    'Укажите type="button" или сделайте намеренную отправку явной.',
    'Нажать кнопку и проверить число событий submit.',
  ],
  POINTER_ONLY: [
    'Обработчик клика у неинтерактивного элемента. С клавиатуры действие может быть недоступно.',
    'Используйте button или ссылку с href.',
    'Пройти элементы клавишей Tab и попробовать Enter и пробел.',
  ],
  NO_IMG_ALT: [
    'Изображение без alt. Его смысл может быть недоступен при чтении экрана.',
    'Добавьте описание или пустой alt для декоративной картинки.',
    'Проверить элемент в дереве доступности.',
  ],
  ANCHOR_DISABLED: [
    'Ссылка без адреса работает только через JavaScript.',
    'Примените button для действия или задайте адрес перехода.',
    'Отключить мышь и пройти сценарий с клавиатуры.',
  ],
  UNSTABLE_KEY: [
    'Случайный ключ пересоздаёт элемент и может сбрасывать ввод или фокус.',
    'Используйте устойчивый идентификатор записи.',
    'Начать ввод, затем обновить соседнее состояние.',
  ],
  INDEX_KEY: [
    'Ключ списка зависит от позиции. При изменении порядка ввод может остаться на другой строке.',
    'Проверьте возможность перестановки и используйте ключ объекта.',
    'Изменить значение и переместить или отфильтровать первую запись.',
  ],
  INTERVAL_CLEANUP: [
    'Таймер в эффекте без явной очистки может дублировать запросы.',
    'Верните очистку с clearInterval.',
    'Несколько раз открыть и закрыть экран, сравнить число запросов.',
  ],
  SUBSCRIPTION_CLEANUP: [
    'Подписка на окно или документ без явной очистки может накапливать обработчики.',
    'Удалите слушатель при размонтировании или передайте AbortSignal.',
    'Повторно открыть экран и проверить одно срабатывание события.',
  ],
  ASYNC_EFFECT: [
    'Асинхронный callback useEffect возвращает промис. React ожидает функцию очистки или undefined.',
    'Перенесите асинхронную часть внутрь эффекта и верните очистку синхронно.',
    'Сменить экран до завершения запроса.',
  ],
  LAZY_IN_RENDER: [
    'Компонент React.lazy объявлен в функции компонента и может терять состояние.',
    'Вынесите объявление React.lazy на уровень модуля.',
    'Изменить значение в отложенном компоненте, обновить родителя.',
  ],
  FOCUSED_TEST: [
    'Выбран единственный тест или набор. Остальные проверки могут отсутствовать в прогоне.',
    'Уберите .only и повторите весь набор.',
    'Сравнить количество тестов при запуске CI.',
  ],
  SKIPPED_TEST: [
    'Проверка отключена в изменённом коде.',
    'Убедитесь, что причина пропуска известна и для сценария есть замена.',
    'Запустить пропущенный тест отдельно.',
  ],
}
function scan(text, path, parse) {
  const ast = parse(text, path)
  if (!ast) return []
  const hits = []
  function visit(n, form = false, indices = [], component = false) {
    if (!n?.type) return
    const add = (code, node = n) => {
      const [message, fix, steps] = rules[code]
      hits.push({
        key: code + ':' + text.slice(node.start, node.end).slice(0, 200),
        hit: { code, file: path, line: node.loc.start.line, message, fix, steps, level: 'warning' },
      })
    }
    if (n.type === 'JSXElement') {
      const open = n.openingElement,
        tag = open.name.name,
        a = new Map(open.attributes.map((x) => [x.name?.name, x]))
      form ||= tag === 'form'
      if (!a.has(undefined)) {
        if (form && tag === 'button' && a.has('onClick') && !a.has('type')) add('FORM_DEFAULT', open)
        if (
          a.has('onClick') &&
          ['div', 'span', 'li', 'p', 'section', 'img'].includes(tag) &&
          !a.has('onKeyDown') &&
          !a.has('onKeyUp') &&
          !a.has('aria-hidden')
        )
          add('POINTER_ONLY', open)
        if (tag === 'a' && !a.has('href') && a.has('onClick')) add('ANCHOR_DISABLED', open)
        if (tag === 'img' && !a.has('alt') && !a.has('aria-hidden') && !a.has('aria-label'))
          add('NO_IMG_ALT', open)
      }
      const key = a.get('key')?.value?.expression
      if (
        key?.type === 'CallExpression' &&
        /^(Math\.random|Date\.now|crypto\.randomUUID)$/.test(text.slice(key.callee.start, key.callee.end))
      )
        add('UNSTABLE_KEY', key)
      if (key?.type === 'Identifier' && indices.includes(key.name)) add('INDEX_KEY', key)
    }
    if (
      n.type === 'FunctionDeclaration' ||
      (n.type === 'VariableDeclarator' && n.init?.type === 'ArrowFunctionExpression')
    )
      component = /^[A-Z]/.test(n.id?.name || '')
    if (n.type === 'CallExpression') {
      const name = text.slice(n.callee.start, n.callee.end),
        fn = n.arguments[0]
      if (name.endsWith('.map') && fn?.params?.[1]?.type === 'Identifier')
        indices = [...indices, fn.params[1].name]
      if (component && name === 'React.lazy') add('LAZY_IN_RENDER')
      if (
        /^(React\.)?useEffect$/.test(name) &&
        ['ArrowFunctionExpression', 'FunctionExpression'].includes(fn?.type)
      ) {
        if (fn.async) add('ASYNC_EFFECT', fn)
        const body = text.slice(fn.body.start, fn.body.end)
        if (/\bsetInterval\s*\(/.test(body) && !/\bclearInterval\b|\breturn\b/.test(body))
          add('INTERVAL_CLEANUP', fn)
        if (
          /(?:window|document)\.addEventListener\s*\(/.test(body) &&
          !/(removeEventListener|signal|\breturn\b|once\s*:\s*true)/.test(body)
        )
          add('SUBSCRIPTION_CLEANUP', fn)
      }
      if (
        /(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\./.test(path) &&
        /^(it|describe|test)\.(skip|only)$/.test(name)
      )
        add(name.endsWith('only') ? 'FOCUSED_TEST' : 'SKIPPED_TEST', n.callee)
    }
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) {
        for (const child of v) if (child?.type) visit(child, form, indices, component)
      } else if (v && typeof v.type === 'string') visit(v, form, indices, component)
    }
  }
  visit(ast.program)
  return hits
}
export function reviewSource({ files, parse }) {
  const result = [],
    groups = [
      [
        'interaction',
        'Формы и управление',
        ['FORM_DEFAULT', 'POINTER_ONLY', 'NO_IMG_ALT', 'ANCHOR_DISABLED'],
      ],
      [
        'state',
        'Сохранение состояния React',
        [
          'UNSTABLE_KEY',
          'INDEX_KEY',
          'INTERVAL_CLEANUP',
          'SUBSCRIPTION_CLEANUP',
          'ASYNC_EFFECT',
          'LAZY_IN_RENDER',
        ],
      ],
      ['coverage', 'Отключённые тесты', ['FOCUSED_TEST', 'SKIPPED_TEST']],
    ]
  const changed = files.filter((f) => f.changed && f.after && /\.[jt]sx?$/.test(f.path))
  const findings = []
  for (const f of changed) {
    const past = new Map()
    for (const { key } of f.before ? scan(f.before, f.path, parse) : [])
      past.set(key, (past.get(key) || 0) + 1)
    for (const { key, hit } of scan(f.after, f.path, parse)) {
      if (past.get(key)) past.set(key, past.get(key) - 1)
      else findings.push(hit)
    }
  }
  for (const [id, title, codes] of groups) {
    const hits = findings.filter((f) => codes.includes(f.code))
    const examined = changed.filter((f) =>
      id === 'coverage'
        ? /(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\./.test(f.path)
        : id === 'interaction'
          ? /\.[jt]sx$/.test(f.path)
          : /\breact\b/i.test(f.after)
    ).length
    result.push({
      id,
      title,
      status: hits.length ? 'warn' : examined ? 'pass' : 'skip',
      summary: 'Подходящих файлов — ' + examined + '. Статических сигналов — ' + hits.length + '.',
      findings: hits.slice(0, 30),
      details: { rules: codes },
    })
  }
  return result
}
