// Static report. Project names, paths, source-derived labels and adapter results
// are text only. Never interpolate caller data into URLs, class names or CSS.
const escape = (value) =>
  String(value ?? '—')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '�')
    .replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const list = (x) => (Array.isArray(x) ? x.filter((v) => v != null) : [])
const number = new Intl.NumberFormat('ru-RU')
const amount = (n, signed = false) =>
  Number.isSafeInteger(n) ? (signed && n > 0 ? '+' : '') + number.format(n).replace(/-/g, '−') : '—'
const lookup = (map, key, fallback) => (Object.hasOwn(map, key) ? map[key] : fallback)
const labels = {
  pass: 'Пройдено',
  warn: 'Проверить',
  skip: 'Пропущено',
  fail: 'Не пройдено',
  error: 'Ошибка',
  unknown: 'Нет данных',
  info: 'Справка',
  warning: 'Внимание',
}
function badge(status, caption) {
  const name = Object.hasOwn(labels, status) ? status : 'unknown'
  return `<span class="badge ${name}">${escape(caption ?? labels[name])}</span>`
}

function table(title, columns, rows, cls = '') {
  if (!rows.length) return ''
  return `<table class="${cls}"><caption>${escape(title)}</caption><thead><tr>${columns
    .map((col) => `<th scope="col">${escape(col)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map(
      (row) =>
        `<tr>${row.map((value, i) => `<td data-label="${escape(columns[i])}">${value}</td>`).join('')}</tr>`
    )
    .join('')}</tbody></table>`
}

function paths(title, values) {
  const items = list(values)
  return items.length
    ? `<details><summary>${escape(title)} <span>${items.length}</span></summary>
    <ul>${items.map((x) => `<li><code>${escape(x)}</code></li>`).join('')}</ul></details>`
    : ''
}

function bundle(d) {
  const rows = []
  function add(name, r) {
    const state = lookup({ added: 'Новый', removed: 'Исчез', snapshot: 'Снимок' }, r.state, '')
    rows.push([
      `<code>${escape(name)}</code>${state ? ` <small>${state}</small>` : ''}`,
      amount(r.before),
      amount(r.after),
      `<strong class="${r.overBudget ? 'over' : r.delta < 0 ? 'lower' : ''}">${amount(r.delta, true)}</strong>`,
      amount(r.limit, true),
      r.overBudget
        ? badge('fail', 'Превышен')
        : r.delta == null
          ? 'Нет пары'
          : r.limit == null
            ? 'Без лимита'
            : badge('pass', 'В норме'),
    ])
  }
  if (d.initial) add('Старт · ' + (d.entry ?? 'точка входа'), d.initial)
  for (const route of list(d.routes)) add(route.key, route)
  return (
    table(
      'JS и CSS · байты gzip',
      ['Путь загрузки', 'Было', 'Стало', 'Разница', 'Лимит роста', 'Проверка'],
      rows,
      'sizes'
    ) +
    (rows.length > 1
      ? '<p class="hint">Для каждого пути учтены только дополнительные файлы после загрузки родительских модулей. Объёмы соседних путей не суммируются.</p>'
      : '')
  )
}

const deliveryLabels = {
  bundled: 'Совместная сборка',
  federation: 'Module Federation',
  package: 'Граница пакетов',
  mixed: 'Несколько моделей поставки',
  unknown: 'Порядок выпуска неизвестен',
}
function architecture(d) {
  if (!d.delivery) return ''
  const { kind, reason, evidence, diagnosticMismatches } = d.delivery
  const model = lookup(deliveryLabels, kind, deliveryLabels.unknown)
  let html = '<p class="hint"><b>' + escape(model) + '</b> · ' + escape(reason) + '</p>'
  if (d.sameChunk) {
    html +=
      '<p class="hint">Карты исходников Vite подтверждают общий JS-файл потребителя и поставщика. Таких импортов до изменения — ' +
      amount(d.sameChunk.before) +
      ', после — ' +
      amount(d.sameChunk.after) +
      '.</p>'
  }
  if (diagnosticMismatches) {
    html +=
      '<p class="hint">Несовпадений за пределами модели поставки — ' +
      amount(diagnosticMismatches) +
      '. Если эти части могут обновляться отдельно, проверьте смешанные версии.</p>'
  }
  const rows = list(d.contracts).map((edge) => {
    const side = edge.host === 'до' ? 'before' : 'after'
    const status = (key) => {
      const result = edge[key]
      if (!result || (key === 'before' && edge.currentOnly)) return '—'
      const outside = edge.delivery === 'bundled' && key !== side
      return (
        (outside ? badge('info', 'Вне поставки') : badge(result.status)) +
        (result.status !== 'pass' && result.reason ? '<br><small>' + escape(result.reason) + '</small>' : '')
      )
    }
    return [
      '<code>' +
        escape(edge.file) +
        ':' +
        escape(edge.line) +
        '</code><br><small>' +
        escape(edge.host) +
        '</small>',
      '<code>' + escape(edge.provider) + '</code>',
      escape(lookup(deliveryLabels, edge.delivery, deliveryLabels.unknown)) +
        (edge.sameChunk ? '<br><small>Один JS-файл по карте исходников</small>' : ''),
      status('before'),
      status('after'),
    ]
  })
  return (
    html +
    paths('Признаки модели поставки', evidence) +
    (rows.length
      ? '<details><summary>Проверенные импорты · ' +
        rows.length +
        '</summary>' +
        table(
          'Статические контракты',
          ['Потребитель', 'Модуль', 'Поставка', 'Модуль до', 'Модуль после'],
          rows
        ) +
        '</details>'
      : '')
  )
}
function rollout(d) {
  const windows = list(d.windows).map((w) => [
    escape(w.name),
    escape(list(w.hosts).join(', ') || '—'),
    escape(list(w.remotes).join(', ') || '—'),
    list(w.blockers)
      .map((b) => `<code>${escape(b.host)} × ${escape(b.remote)}</code>`)
      .join('<br>') || '—',
    badge(w.status),
  ])
  const pairs = list(d.pairs).map((p) => [
    `<code>${escape(p.host)}</code>`,
    `<code>${escape(p.remote)}</code>`,
    p.covered == null ? '—' : p.covered ? 'Да' : 'Нет',
    (p.covered === false && d.method === 'static'
      ? badge(
          'info',
          p.status === 'fail'
            ? 'Вне поставки · несовпадение'
            : 'Вне поставки · ' + lookup(labels, p.status, labels.unknown)
        )
      : badge(p.status)) + (p.reason ? ` <small>${escape(p.reason)}</small>` : ''),
  ])
  const context =
    pairs.length && d.method === 'static'
      ? '<p class="hint">' +
        (d.delivery
          ? ''
          : d.kind === 'esm'
            ? 'Локальные модули. Смешанные версии имеют значение только при независимой доставке файлов.'
            : 'Контракты Module Federation.') +
        ' Сверены статические имена импортов и экспортов. Совместимость данных и поведение в рантайме требуют отдельной проверки.</p>'
      : pairs.length
        ? '<p class="hint">Результаты относятся только к сценариям локального адаптера для указанных версий host и remote.</p>'
        : ''
  return (
    architecture(d) +
    context +
    table('Окна релиза', ['Окно', 'Потребитель', 'Поставщик', 'Блокирующие пары', 'Итог'], windows) +
    table('Совместимость версий', ['Потребитель', 'Поставщик', 'В окне релиза', 'Итог'], pairs) +
    paths('Конфигурации Module Federation', d.configs)
  )
}

function race(d) {
  const values = [
    ['Разобрано файлов', d.scanned],
    ['Не разобрано', d.unreadable],
    ['Выполнено сценариев', d.completed],
  ].filter(([, n]) => Number.isSafeInteger(n))
  const scenarios = list(d.scenarios)
    .map((s) => `<li><span>${escape(s.name ?? s.code)}</span>${badge(s.status)}</li>`)
    .join('')
  const metrics = values.length
    ? `<dl>${values.map(([title, n]) => `<div><dt>${title}</dt><dd>${amount(n)}</dd></div>`).join('')}</dl>`
    : ''
  return (
    (scenarios
      ? `<p class="hint">Сначала отправляется запрос A, затем B. Проверка меняет порядок ответов и имитирует ошибки.</p><ul class="cases">${scenarios}</ul>`
      : '') + metrics
  )
}

const panelStatuses = {
  opened: 'Открыта',
  unchanged: 'Без изменений',
  blocked: 'Заблокировано',
  unverified: 'Не подтверждено',
}
const panelKind = (step) =>
  lookup(
    {
      'named-region': 'Связанная область по заголовку',
      'panel-toggle': 'Переключатель панели',
      'menu-label': 'Меню через связанный переключатель',
      scroll: 'Прокрутить к ссылке',
      details: 'details / summary',
      popover: 'Popover',
      menu: 'Кнопка меню',
      search: 'Поиск',
    },
    step.kind,
    step.kind
  )

function mobileObservation(item) {
  const reason = lookup(
    {
      'hidden-mode': 'Редактор скрыт. На странице есть сообщение об ограничении режима.',
      'not-seen': 'Не найдено при обходе.',
      'other-destination': 'У ссылки с той же подписью другой адрес.',
      hidden: 'Элемент скрыт.',
      disabled: 'Элемент отключён.',
      clipped: 'Элемент за границей контейнера.',
      offscreen: 'Элемент за границей окна.',
      covered: 'Элемент перекрыт.',
    },
    item.reason,
    item.reason
  )
  const bounds = (title, left, right) =>
    Number.isSafeInteger(left) && Number.isSafeInteger(right)
      ? ' ' + title + ' · x = ' + amount(left) + '…' + amount(right) + ' px.'
      : ''
  return (
    (item.label ? '<b>' + escape(item.label) + '</b> · ' : '') +
    escape(reason) +
    bounds('Элемент', item.left, item.right) +
    bounds('Контейнер', item.clipLeft, item.clipRight) +
    (item.desktopDisabled
      ? ' На широком экране действие тоже недоступно. Проверьте условия активации.'
      : '') +
    (item.desktopCovered ? ' Проверьте перекрытие и на широком экране.' : '')
  )
}

function mobileAttempts(recovery) {
  if (!recovery) return ''
  const steps = list(recovery.attempts).map(
    (step) =>
      '<li>№ ' +
      amount(step.panel) +
      (step.parent ? ' из № ' + amount(step.parent) : '') +
      ' · ' +
      escape(step.label || panelKind(step)) +
      ' · ' +
      escape(lookup(panelStatuses, step.status, 'Нет данных')) +
      '<br><code>' +
      escape(step.selector) +
      '</code></li>'
  )
  return (
    '<p>' +
    mobileObservation(recovery) +
    '</p>' +
    (steps.length ? '<p>Проверенные переключатели</p><ul>' + steps.join('') + '</ul>' : '') +
    (recovery.limited ? '<p>Достигнут предел обхода. Другие пути могли остаться непроверенными.</p>' : '')
  )
}

function issues(raw) {
  const findings = []
  const seen = new Map()
  for (const entry of list(raw)) {
    // Two actions with identical copy can have different geometry and attempted paths.
    const key =
      entry.selector && !entry.recovery
        ? entry.groupId || JSON.stringify([entry.code, entry.message, entry.route, entry.widths])
        : null
    if (key && seen.has(key)) {
      seen.get(key).selectors.push(entry.selector)
      if (entry.signalId) seen.get(key).ids.push(entry.signalId)
      continue
    }
    const value = { ...entry, ids: entry.signalId ? [entry.signalId] : [], selectors: entry.selector ? [entry.selector] : [] }
    findings.push(value)
    if (key) seen.set(key, value)
  }
  const rank = (level) => (level === 'error' ? 0 : level === 'warning' ? 1 : 2)
  return list(findings)
    .sort((a, b) => rank(a.level) - rank(b.level))
    .map((f) => {
      const location = f.file
        ? `<code class="location">${escape(f.file)}${f.line != null ? ':' + escape(f.line) : ''}</code>`
        : ''
      return `<div class="finding"><div>${badge(f.level)}${location}${f.code ? `<code class="rule">${escape(f.code)}</code>` : ''}</div>
      ${f.groupId ? '<small>' + escape(f.groupId) + ' · ' + escape(f.ids.join(', ')) + ' · ' +
        lookup({observed:'Измерено',inferred:'Косвенный признак',review:'Нужна проверка'}, f.confidence, 'Нужна проверка') + '</small>' : ''}
      <p>${escape(f.message)}</p>
      ${f.widths ? `<small>${escape(f.route)} · ${list(f.widths).map(escape).join(' / ')} px</small>` : ''}
      ${f.fix ? `<p><b>Как исправить</b> · ${escape(f.fix)}</p>` : ''}
      ${f.steps || f.selector || f.recovery ? `<details><summary>Как воспроизвести${f.selectors.length > 1 ? ' · примеров ' + f.selectors.length : ''}</summary><p>${escape(f.steps || '')}</p>${f.selectors.map((s) => `<p><code>${escape(s)}</code></p>`).join('')}${mobileAttempts(f.recovery)}</details>` : ''}</div>`
    })
    .join('')
}

function display(c) {
  if (c.status === 'pass' && list(c.details?.runs).some((run) => run.incomplete))
    return { ...c, status: 'info', caption: 'Частичная проверка' }
  if (c.status === 'pass' && c.id === 'bundle') {
    const sizes = list([c.details?.initial, ...list(c.details?.routes)])
    if (sizes.some((r) => r.overBudget)) return { ...c, status: 'fail' }
    if (!sizes.length || sizes.every((r) => r.limit == null))
      return { ...c, status: 'info', caption: 'Замер без лимитов' }
    if (sizes.some((r) => r.limit == null || r.delta == null))
      return { ...c, status: 'info', caption: 'Проверена часть путей' }
  }
  if (
    c.status === 'pass' &&
    c.id === 'race' &&
    c.details?.skipped &&
    !list(c.details?.scenarios).some((s) => s.status === 'fail')
  )
    return { ...c, status: 'info', caption: 'Частичная проверка' }
  if (c.status === 'pass' && c.id === 'race' && list(c.details?.scenarios).some((s) => s.status === 'fail'))
    return { ...c, status: 'fail' }
  return c
}

function mobilePath(path) {
  const method = lookup(
    {
      destination: 'Совпал адрес ссылки',
      panel: 'Через панель',
      menu: 'Через меню',
      'search-hash': 'Запрос через поле поиска',
      'search-escape': 'Очистка поиска с клавиатуры',
      'key-next': 'Вперёд с клавиатуры',
      'key-prev': 'Назад с клавиатуры',
      'scroll-next': 'Прокрутка вперёд',
      'scroll-prev': 'Прокрутка назад',
    },
    path.method,
    path.method
  )
  const via = list(path.via)
  const trail = [...via.map((step) => step.label || panelKind(step)), path.label || 'Цель']
  const steps = via.map(
    (step, i) =>
      '<p>Шаг ' +
      (i + 1) +
      ' · ' +
      escape(panelKind(step)) +
      '<br><code>' +
      escape(step.selector) +
      '</code></p>'
  )
  return (
    '<li><details><summary>' +
    escape(method) +
    ' · ' +
    trail.map(escape).join(' → ') +
    '</summary>' +
    '<p>На широком экране<br><code>' +
    escape(path.desktop) +
    '</code></p>' +
    steps.join('') +
    '<p>На узком экране<br><code>' +
    escape(path.target) +
    (path.replay ? '</code></p><p>390 px · ' + escape(path.replay.narrow) +
      ' · эмуляция касаний · <code>' + escape(path.replay.touch) : '') +
    '</code></p></details></li>'
  )
}

function mobileEvidence(run) {
  const group = (title, items, render) =>
    items.length
      ? '<details><summary>' +
        title +
        ' · ' +
        amount(items.length) +
        ' · ' +
        escape(run.route) +
        '</summary><ul>' +
        items.map(render).join('') +
        '</ul></details>'
      : ''
  const pending = list(run.unresolved)
  const observation = (item) =>
    '<li>' + mobileObservation(item) + '<br><code>' + escape(item.selector) + '</code></li>'
  return (
    (run.replay?.total ? '<p>Повтор в новых сессиях · ' + amount(run.replay.checked) + ' из ' +
      amount(run.replay.total) + '. Проверено попадание в цель после имитации раскрытия. Конечное действие не выполнялось.</p>' : '') +
    group('Найденные пути', list(run.paths), mobilePath) +
    group('Меняются и при той же ширине', list(run.unstable), (x) => '<li><code>'+escape(x.selector)+'</code></li>') +
    group(
      'Ограничения режима',
      pending.filter((x) => x.reason === 'hidden-mode'),
      observation
    ) +
    group(
      'Отключены в обоих окнах',
      pending.filter((x) => x.desktopDisabled && x.reason === 'disabled'),
      observation
    ) +
    group(
      'Путь не подтверждён',
      pending.filter((x) => x.reason !== 'hidden-mode' && !(x.desktopDisabled && x.reason === 'disabled')),
      observation
    )
  )
}

function responsive(details) {
  const rows = list(details.runs).flatMap((run) =>
    list(run.panels).map((panel, index) => [
      escape(run.route),
      '№ ' +
        (index + 1) +
        (panel.label ? ' · ' + escape(panel.label) : '') +
        '<br>' +
        (panel.parent ? '<small>Из панели ' + amount(panel.parent) + '</small><br>' : '') +
        '<code>' +
        escape(panel.selector) +
        '</code>',
      escape(panelKind(panel)),
      escape(lookup(panelStatuses, panel.status, 'Нет данных')),
      amount(panel.recovered) +
        (panel.textRecovered
          ? '<br><small>Ещё по тексту · ' + amount(panel.textRecovered) + '</small>'
          : '') +
        (panel.overflowPx > 0
          ? '<br><small>За краем экрана · ' + amount(panel.overflowPx) + ' px</small>'
          : ''),
      panel.evidence ? '<code>' + escape(panel.evidence) + '</code>' : '—',
    ])
  )
  const measured = list(details.runs).filter((run) => Number.isInteger(run.initialMissing))
  const evidence = list(details.runs).map(mobileEvidence).join('')
  if (!measured.length && !evidence) return ''
  return (
    table(
      'Видимые действия на 390 px',
      ['Экран', 'На компьютере', 'Сразу при 390 px', 'Через панели и другие пути', 'Без подтверждения'],
      measured.flatMap((run) =>
        [run, run.textActions]
          .filter(Boolean)
          .map((group) => [
            escape(run.route) + (group === run && run.labels !== 'text' ? ' · явные подписи' : ' · текст'),
            amount(group.desktop),
            amount(group.desktop - group.initialMissing),
            amount(group.recovered),
            amount(group.remaining),
          ])
      )
    ) +
    '<p class="hint">Совпадение подписи или адреса не доказывает результат действия. Ограничения режима входят в число действий без подтверждения.</p>' +
    (evidence
      ? '<p class="hint"><code>MOBILE_ACTION</code> даёт подсказки для ручной проверки и сам по себе не блокирует <code>--strict</code>. Предупреждения об обрезанных панелях оцениваются отдельно.</p>'
      : '') +
    evidence +
    (rows.length
      ? '<details><summary>Как раскрывались панели · ' +
        rows.length +
        '</summary>' +
        table(
          'Проверки на узком экране',
          ['Экран', 'Переключатель', 'Признак', 'Результат', 'Новых совпадений', 'Снимок'],
          rows
        ) +
        '</details>'
      : '')
  )
}
function runs(details) {
  const calls = list(details?.runs)
  if (!calls.length) return ''
  return table(
    'Браузерные сценарии',
    ['Экран', 'Ширина', 'Наблюдение', 'Статус'],
    calls.map((x) => [escape(x.route), amount(x.width) + ' px', escape(x.summary), badge(x.status)])
  )
}
function overview(checks) {
  if (checks.length <= 3) return ''
  const counts = [
    ['Проблемы', ['error', 'fail']],
    ['Проверить', ['warn']],
    ['Пройдено', ['pass']],
    ['Сведения', ['info']],
    ['Пропущено', ['skip']],
  ]
  const entries = checks
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => ['fail', 'warn', 'error'].includes(c.status))
    .sort((a, b) => Number(a.c.status === 'warn') - Number(b.c.status === 'warn'))
  return `<div class="stats">${counts.map(([label, ids]) => `<div><strong>${checks.filter((c) => ids.includes(c.status)).length}</strong>${label}</div>`).join('')}</div>
 ${entries.length ? `<div class="watch"><b>Сначала проверьте</b>${entries.map(({ c, i }) => `<a href="#check-${i}"><strong>${escape(c.title)}</strong> · ${escape(c.id === 'rollout' ? c.summary : c.findings?.[0]?.message || c.summary)}</a>`).join('')}</div>` : ''}`
}
function proof(details, directory) {
  const calls = list(details?.runs).filter((x) => Number.isInteger(x.tested))
  if (!calls.length) return ''
  const rows = [],
    files = new Set()
  const add = (name) => {
    if (typeof name === 'string' && /^probe-[a-zA-Z0-9_-]+\.png$/.test(name)) files.add(name)
  }
  const markers = (state) => list(state?.markers).map(escape).join(', ') || '—'
  for (const run of calls) {
    if (Array.isArray(run.evidence)) run.evidence.forEach(add)
    else add(run.evidence)
    for (const panel of list(run.panels)) add(panel.evidence)
    for (const sample of list(run.cases)) {
      add(sample.control)
      add(sample.shot)
      if (sample.scriptNumber) {
        rows.push([
          'Скрипт № ' + amount(sample.scriptNumber) + ' из ' + amount(sample.chunks),
          'Ответов 503 — ' + amount(sample.denied),
          sample.blank ? 'Пустой экран' : sample.feedback ? 'Есть сообщение' : 'Экран остался видимым',
        ])
      } else if (sample.sequence) {
        rows.push([
          escape(sample.name),
          list(sample.sequence).map(markers).join(' → '),
          sample.stale
            ? 'Замена результата'
            : sample.oldVisibleWhilePending
              ? 'Прежние данные в ожидании'
              : sample.sequence.at(-1)?.feedback
                ? 'Есть сообщение'
                : 'См. последовательность',
        ])
      } else if (sample.state) {
        const note = [
          sample.state.exception && 'исключение',
          sample.state.feedback && 'есть сообщение',
          sample.recovered && 'повтор → ' + markers(sample.recovered),
        ].filter(Boolean)
        rows.push([escape(sample.name), markers(sample.state), note.join(' · ') || '—'])
      }
    }
    for (const [index, field] of list(run.fields).entries()) {
      for (const r of list(field.results)) {
        add(r.before)
        add(r.after)
        rows.push([
          'Поле ' + (index + 1) + (field.percent ? ' (%)' : ''),
          r.value === '' ? 'Пустое значение' : escape(r.value),
          r.size
            ? list(r.size).map(escape).join(' × ')
            : r.invalid
              ? 'Отмечено как некорректное'
              : r.exceptions
                ? 'Исключение'
                : r.nonFinite
                  ? 'NaN или Infinity'
                  : 'Без измеримого изменения размера',
        ])
      }
    }
  }
  const linked =
    typeof directory === 'string' &&
    directory.length < 200 &&
    /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i.test(directory)
  const evidence = [...files]
    .map((f) =>
      linked
        ? '<li><a href="./' + directory + '/' + f + '">' + f + '</a></li>'
        : '<li><code>' + f + '</code></li>'
    )
    .join('')
  return (
    (rows.length
      ? '<details><summary>Наблюдения по шагам</summary>' +
        table('Контроль и повтор', ['Сценарий', 'Маркер или значение', 'Результат'], rows) +
        '</details>'
      : '') +
    (evidence
      ? '<details><summary>Снимки · ' + files.size + '</summary><ul>' + evidence + '</ul></details>'
      : '')
  )
}
function mobileFlows(details) {
  return '<p>Новые сессии браузера и эмуляция касаний. Чистую установку на устройстве подтверждает только команда.</p>' +
    list(details.runs).map(run => {
      const paths = list(run.paths).map((steps, n) => '<p>Путь ' + n + ' · <code>' + list(steps).map(s =>
        escape(s.click ? 'активация ' + s.click : 'ввод ' + s.fill + (s.enter ? ' + Enter' : ''))).join(' → ') + '</code></p>').join('')
      return '<details><summary>' + [run.id, run.decision?.state, run.decision?.reason].map(escape).join(' · ') +
        '</summary><p>Готовность · <code>' + escape(run.ready) + '</code> → видимый результат · <code>' +
        escape(run.outcome) + '</code></p>' + (run.teamEvidence ? '<p>Запись команды · ' +
          escape(run.teamEvidence.reference) + ' · ' + escape(run.teamEvidence.device) + '</p>' : '') +
        paths + '<ul>' + list(run.attempts).map(a => '<li>' + [a.profile, '№' + a.repeat, 'путь ' + a.path,
          a.result, a.failedAt && 'шаг ' + a.failedAt, a.reason, list(a.limits).join(', ')].filter(Boolean).map(escape).join(' · ') +
          '</li>').join('') + '</ul></details>'
    }).join('')
}
function check(c, i, directory) {
  const block = lookup({ bundle, race, rollout, responsive, mobileFlows }, c.id, () => '')
  return `<section id="check-${i}"><header><span class="ordinal">${String(i + 1).padStart(2, '0')}</span>
    <h2>${escape(c.title ?? c.id)}</h2>${badge(c.status, c.caption)}</header>
    ${c.summary ? `<p class="summary">${escape(c.summary)}</p>` : ''}
    ${block(c.details ?? {})}${c.id === 'mobileFlows' ? '' : runs(c.details)}${issues(c.findings)}${proof(c.details, directory)}</section>`
}

function impact(report) {
  const data = report.impact ?? {}
  const chains = list(data.chains)
    .map((item) => {
      const name = lookup(
        { entry: 'Точка входа', lazy: 'Отложенный импорт', test: 'Тест' },
        item.kind,
        'Импорт'
      )
      const steps = list(item.chain)
      if (item.file && steps.at(-1) !== item.file) steps.push(item.file)
      return `<li><small>${name}${item.revision === 'base' ? ' · база' : ''}</small><div>${steps.map((f) => `<code>${escape(f)}</code>`).join(' <span>→</span> ')}</div></li>`
    })
    .join('')
  const files =
    paths(report.mode === 'snapshot' ? 'Файлы снимка' : 'Файлы в изменениях', report.changes) +
    paths('Связанные тесты', data.tests) +
    paths('Не удалось разобрать', data.unparsed) +
    paths('Пропущенные файлы', report.omitted)
  return chains || files
    ? `<section><h2>Затронутые файлы</h2>${chains ? `<ul class="chains">${chains}</ul>` : ''}${files}</section>`
    : ''
}

export function renderHtml(report = {}, directory) {
  const checks = list(report.checks).map(display),
    notes = list(report.notes)
  const project = escape(report.project || 'Обзор проекта')
  const mode = lookup(
    {
      worktree: 'Рабочее дерево',
      explicit: 'Выбранная база',
      snapshot: 'Снимок',
      'last-commit': 'Последний коммит',
    },
    report.mode,
    'Снимок'
  )
  const partial = checks.some((c) => c.status === 'skip') && checks.some((c) => c.status !== 'skip')
  const status =
    checks.some((c) => ['fail', 'error'].includes(c.status)) || report.exitCode === 2
      ? 'fail'
      : report.exitCode || partial || checks.some((c) => c.status === 'warn')
        ? 'warn'
        : checks.some((c) => c.status === 'info')
          ? 'info'
          : checks.some((c) => c.status === 'pass')
            ? 'pass'
            : 'skip'
  const outcome = {
    fail: 'Есть ошибки',
    warn: 'Требует внимания',
    pass: 'Проверки пройдены',
    skip: 'Нет результатов',
    info: 'Проверка завершена',
  }[status]
  const ref = (x) => escape(/^[0-9a-f]{12,64}$/i.test(x) ? x.slice(0, 7) : x)
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${project} · Проверка фронтенда</title><style>${style}</style></head>
<body><main>
<div class="mast"><div><i aria-hidden="true"></i>Frontend Review${report.version ? ` <span>v${escape(report.version)}</span>` : ''}</div>${badge(status, outcome)}</div>
<h1>${project}</h1>
${list(report.evidence?.screenshots).length ? '<details><summary>Все снимки · ' + report.evidence.screenshots.length + '</summary>' +
  report.evidence.screenshots.map(file => directory && /^[\w-]+(?:\/[\w-]+)*$/.test(directory) && /^[a-z0-9_-]+\.png$/i.test(file)
    ? '<a href="./'+directory+'/'+file+'">'+escape(file)+'</a>' : '<code>'+escape(file)+'</code>').join(' · ') + '</details>' : ''}
<div class="meta"><span>${mode}</span>${
    report.base || report.head
      ? `<code>${report.base ? ref(report.base) + ' → ' : ''}${report.dirty || report.mode === 'worktree' ? 'рабочая копия' : ref(report.head)}</code>`
      : ''
  }
  ${report.dirty ? '<span>Есть незакоммиченные изменения</span>' : ''}${Array.isArray(report.changes) ? `<span>${report.mode === 'snapshot' ? 'Файлов в снимке' : 'Изменено файлов'} — ${report.changes.length}</span>` : ''}</div>
${report.evidence ? '<p>Сигналов — ' + escape(report.evidence.signals) + '. Групп по структуре — ' + list(report.evidence.groups).length + '. Уровень уверенности описывает наблюдение. Общую причину подтвердите вручную.</p>' : ''}
${overview(checks)}
${checks.length ? `<details class="contents" ${checks.length < 5 ? 'open' : ''}><summary>Все проверки · ${checks.length}</summary><nav aria-label="Проверки">${checks.map((c, i) => `<a href="#check-${i}">${badge(c.status, c.title)}</a>`).join('')}</nav></details>` : ''}
${
  notes.length
    ? `<aside><p>${escape(notes[0])}</p>${
        notes.length > 1
          ? `<details><summary>Дополнительные условия и ограничения <span>${notes.length - 1}</span></summary><ul>${notes
              .slice(1)
              .map((n) => `<li>${escape(n)}</li>`)
              .join('')}</ul></details>`
          : ''
      }</aside>`
    : ''
}
${checks.map((c, i) => check(c, i, directory)).join('') || '<p>Нет данных о выполненных проверках.</p>'}
${impact(report)}
<footer>Frontend Review${report.exitCode != null ? `<span>Код выхода ${escape(report.exitCode)}</span>` : ''}</footer>
</main></body></html>`
}

// All fonts are local. Tables become labelled rows on narrow screens.
const style = `
:root{color-scheme:light;--ink:#17273b;--muted:#54657a;--line:#dce4ec;--blue:#125d91;--wash:#f3f7fb;--red:#af2936;--green:#107051}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);background:white;font:15px/1.53 system-ui,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{width:min(1040px,93%);margin:0 auto}
code,.ordinal,footer,.mast span:not(.badge){font: .92em/1.5 "Cascadia Mono",Consolas,monospace}
.mast,header,nav,footer,.meta,.finding>div,.mast div{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.mast,footer{justify-content:space-between;border-bottom:1px solid var(--line);padding:21px 0}
.mast div{font-weight:680;letter-spacing:-.02em}
.mast i{width:21px;height:20px;display:inline-block;background:linear-gradient(90deg,#17476e 28%,transparent 28% 36%,#1976a4 36% 64%,transparent 64% 72%,#24a497 72%);clip-path:polygon(0 43%,34% 43%,34% 20%,68% 20%,68% 0,100% 0,100% 100%,0 100%)}
.mast span:not(.badge),.meta,small,footer,.hint,.rule,dt,.ordinal{color:var(--muted)}
h1,h2,p,ul,dl,dd{margin:0}
h1{font-size:clamp(27px,4vw,39px);line-height:1.15;letter-spacing:-.04em;margin:28px 0 10px}
h2{font-size:21px;line-height:1.28;letter-spacing:-.024em;flex:1}
.meta{gap:4px 20px;font-size:14px}
nav{margin:19px 0;gap:6px 21px}
nav a{text-decoration:none;border-bottom:1px solid transparent}
nav a:hover{border-color:var(--blue)}
nav a .badge{background:transparent;padding:2px 0;color:var(--ink)}
.badge{--tone:var(--muted);--shade:#eef2f6;display:inline-flex;align-items:center;gap:7px;line-height:1.5;background:var(--shade);padding:3px 9px;border-radius:5px;font-weight:600;font-size:13px;color:var(--tone)}
.badge:before{content:"";width:7px;height:7px;background:var(--tone);border-radius:50%;flex:none}
.error,.fail{--tone:var(--red);--shade:#ffedef}
.pass{--tone:var(--green);--shade:#e4f6ed}
.warning,.warn,.unknown{--tone:#8c5300;--shade:#fff3dc}
.info{--tone:var(--blue);--shade:#edf5fd}
aside{background:var(--wash);padding:10px 16px;font-size:14px;margin:12px 0 21px;border-left:3px solid #6793b2}
aside details{margin:6px 0 0}
ul{padding-left:19px;margin-top:8px}
section{padding:25px 0 28px;border-top:1px solid #bdcad7}
.summary{margin-top:10px;color:#37485d}
.hint{font-size:13px;margin:7px 0}
table{width:100%;border-collapse:collapse;font-size:14px;text-align:left;font-variant-numeric:tabular-nums}
caption{text-align:left;font-size:14px;font-weight:650;margin:20px 0 8px}
th,td{padding:9px 11px;border-bottom:1px solid var(--line);vertical-align:middle}
th{background:var(--wash);font-size:13px;color:#475c73;font-weight:600}
.sizes :is(th,td):not(:first-child){text-align:right;white-space:nowrap}
.sizes td:first-child{width:38%}
.over{color:var(--red)}
.lower{color:var(--green)}
.finding{margin-top:14px;border-top:1px dashed var(--line);padding-top:13px}
.finding>div{gap:6px 12px}
.finding p{margin-top:5px}
.rule{margin-left:auto;font-size:12px}
.location,.chains span,summary{color:var(--blue)}
.cases{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,395px),1fr));gap:0 36px}
.cases li{display:flex;align-items:center;justify-content:space-between;gap:10px;border-bottom:1px solid var(--line);padding:8px 0;font-size:14px;break-inside:avoid}
.cases .badge{flex:none}
dl{display:flex;flex-wrap:wrap;gap:5px 25px;margin-top:14px;font-size:13px}
dl div{display:flex;gap:7px}
dd{font-weight:650;font-variant-numeric:tabular-nums}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:7px;margin:17px 0}
.stats div{padding:10px 15px;background:#f3f7fb;border-radius:6px;color:var(--muted);font-size:13px}
.stats strong{display:block;color:var(--ink);font-size:25px;line-height:1.28}
.watch a{display:block;color:var(--ink);padding:7px 0;border-bottom:1px solid var(--line);font-size:14px;text-decoration:none}
.watch strong{color:var(--blue)}.watch a:hover{text-decoration:underline}.contents{margin:12px 0}
.chains{list-style:none;padding:0}
.chains li{display:flex;gap:7px;padding:9px 0;border-bottom:1px solid var(--line)}
.chains small{min-width:160px;font-size:14px}
.chains code:last-child{font-weight:bold}
details{margin-top:12px;font-size:14px}
summary{cursor:pointer;font-weight:600}
summary span{color:var(--muted);margin-left:7px}
footer{border-top:1px solid var(--line);border-bottom:0;font-size:13px}
@media screen and (max-width:720px){
 main{width:90%}body{font-size:14px}header{gap:8px}h2{font-size:18px}
 .mast{padding:14px 0}.ordinal{display:none}.meta{gap:4px 12px}.chains li{display:block}
 .mast span:not(.badge){display:none}header{align-items:flex-start}header h2{flex-basis:100%}
 h1{margin-top:17px}nav{gap:2px 15px;margin:12px 0}section{padding:18px 0}
 aside{padding:9px 10px;margin-bottom:12px}
 .rule{margin-left:0}table,tbody,tr,td,caption{display:block}thead{display:none}
 tr{border:1px solid var(--line);margin-bottom:10px;border-radius:6px}
 td,.sizes td:first-child{width:auto;border:none;white-space:normal;text-align:right;padding:5px 10px;display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}
 td:first-child{background:var(--wash);font-weight:600}
 td:before{content:attr(data-label);font-size:13px;color:var(--muted)}
}
@media print{
 @page{margin:14mm}body{font-size:10pt}main{width:auto}nav{display:none}
 section,.mast,footer{padding:10px 0}tr,.finding,.chains li,dl{break-inside:avoid}
 header,h2,caption,summary{break-after:avoid}table{font-size:9pt}th,td{padding:5px}
 details:not([open])>ul{display:block}details::details-content{content-visibility:visible}
 .badge{font-size:9pt;border:1px solid currentColor}.rule{font-size:8pt}
}
`
