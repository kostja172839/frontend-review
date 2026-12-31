import { appendFileSync, lstatSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const labels = {
  gateway: 'HTML вместо JSON',
  empty: 'Пустые списки',
  responsive: 'Действия на телефоне',
  bundle: 'Загрузка',
  race: 'Ответы API',
  rollout: 'Контракты версий',
  types: 'Типы',
  tests: 'Тесты',
  interaction: 'Интерактивные элементы',
  state: 'Состояние React',
  coverage: 'Пропуски тестов',
  browser: 'Браузер',
  runtime: 'Открытие страницы',
  network: 'Ресурсы',
  links: 'Переходы',
  recovery: 'Отказ API',
  layout: 'Вёрстка',
  names: 'Доступные имена',
  images: 'Изображения',
  keyboard: 'Клавиатура',
  contrast: 'Контраст',
  document: 'Документ',
  metadata: 'Метаданные',
  build: 'Сборка',
  meta: 'Метаданные',
  quality: 'Проектные проверки',
  forms: 'Валидация форм',
}
const hints = {
  gateway:
    'Верните HTML с кодом 503 вместо JSON. Проверьте текст сбоя и повтор после восстановления сервиса.',
  empty:
    'Верните HTTP 200 и пустой массив с данными списка. Убедитесь, что приложение не читает поля первой записи.',
  responsive:
    'Проверьте доступность тех же пользовательских действий в узком окне или их наличие в мобильном меню.',
  bundle: 'Сравните стартовые чанки до и после изменения. Проверьте новые синхронные импорты.',
  race: 'Задержите первый ответ API и проверьте, что он не заменяет результат второго запроса.',
  rollout:
    'Если модули выходят отдельно, проверьте старого потребителя с новым поставщиком и обратную пару. Сохраните прежний экспорт на время перехода.',
  types: 'Повторите проверку типов и начните с первой ошибки в изменённом модуле.',
  tests: 'Повторите первый упавший тест отдельно и сравните результат с базовой веткой.',
  forms: 'Проверьте пустой и некорректный ввод, отправку по Enter и фокус после ошибки.',
  interaction: 'Проверьте действие мышью и клавиатурой, включая состояние загрузки.',
  state: 'Повторите переход между состояниями компонента и проверьте зависимости эффектов.',
  coverage: 'Добавьте тест, который воспроизводит изменённое поведение.',
  browser: 'Проверьте доступность Playwright и исполняемого файла Chrome.',
  runtime: 'Откройте страницу в новом профиле и проверьте первую ошибку консоли.',
  network: 'В панели Network найдите первый неуспешный запрос и проверьте путь ресурса.',
  links: 'Откройте изменённую ссылку напрямую и обновите страницу.',
  recovery: 'Сымитируйте отказ API и проверьте повторную попытку без перезагрузки.',
  layout: 'Проверьте узкий экран и найдите элемент, выходящий за границы окна.',
  names: 'Проверьте имя элемента в дереве доступности браузера.',
  images: 'Проверьте загрузку изображений и альтернативное описание.',
  keyboard: 'Пройдите сценарий с Tab, Shift+Tab, Enter и Escape.',
  contrast: 'Измерьте контраст текста с фоном в проблемном состоянии.',
  document: 'Проверьте язык документа и структуру заголовков.',
  metadata: 'Проверьте заголовок и метаданные отрендеренной страницы.',
  build: 'Повторите сборку из чистого checkout с зафиксированными зависимостями.',
}
const statusText = {
  pass: 'Пройдено',
  info: 'Рекомендация',
  skip: 'Пропуск',
  warn: 'Проверить',
  fail: 'Не пройдено',
  error: 'Ошибка запуска',
}
const modes = {
  auto: 'Автоматический запуск',
  extended: 'Статический анализ',
  fallback: 'Статический анализ после ошибки установки',
}
const assert = (ok) => {
  if (!ok) throw Error('Некорректная сводка Frontend Review.')
}
const number = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e7
const revision = (sha) => typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha)
const known = (dict, key) => typeof key === 'string' && Object.hasOwn(dict, key)

// The write job treats every job output as untrusted, even on an internal PR.
// Copy only bounded numbers, fixed enums and the expected commit.
export function validate(data, head) {
  assert(revision(head) && data?.head === head && data.v === 1)
  assert(known(modes, data.mode) && [0, 1, 2].includes(data.code))
  assert(Array.isArray(data.rows) && data.rows.length <= 64 && (data.rows.length || data.code === 2))
  const rows = data.rows.map((row) => {
    assert(Array.isArray(row) && row.length === 4)
    const [id, status, errors, warnings] = row
    assert((id === 'other' || known(labels, id)) && known(statusText, status))
    assert(number(errors) && number(warnings))
    return [id, status, errors, warnings]
  })
  return { v: 1, head, mode: data.mode, code: data.code, rows }
}

export function projectReport(report, head, mode, exit) {
  const code = exit === 0 || exit === 1 ? exit : 2
  const empty = { v: 1, head, mode, code: 2, rows: [] }
  if (
    report?.reportKind !== 'frontend-review' ||
    report.head !== head ||
    !Array.isArray(report.checks) ||
    !report.checks.length ||
    report.checks.length > 64
  )
    return validate(empty, head)
  const rows = report.checks.map((c) => {
    assert(Array.isArray(c.findings))
    const count = (level) => c.findings.filter((f) => f.level === level).length
    return [known(labels, c.id) ? c.id : 'other', c.status, count('error'), count('warning')]
  })
  const effective =
    mode === 'fallback' || report.exitCode !== code || rows.some((r) => r[1] === 'error')
      ? 2
      : rows.some((r) => r[1] === 'fail')
        ? 1
        : code
  return validate({ ...empty, rows, code: effective }, head)
}

export function render(payload, head) {
  const { mode, code, rows } = validate(payload, head)
  const outcome = [
    'Нет блокирующих результатов',
    'Есть блокирующие результаты',
    'Проверка завершена не полностью',
  ][code]
  const lines = [
    '## Frontend Review',
    '',
    modes[mode] + ' · ' + head.slice(0, 12) + ' · **' + outcome + '**',
    '',
  ]
  if (rows.length) {
    lines.push('| Проверка | Итог | Ошибок | Предупреждений |', '|---|---|---:|---:|')
    rows.forEach(([id, status, e, w], i) => {
      lines.push(
        '| ' +
          (labels[id] || 'Проверка ' + (i + 1)) +
          ' | ' +
          statusText[status] +
          ' | ' +
          e +
          ' | ' +
          w +
          ' |'
      )
    })
    lines.push('', 'Указаны замечания, попавшие в отчёт. Пропущенные проверки не подтверждают корректность.')
  } else lines.push('Отчёт не получен. Проверьте конфигурацию и доступность исходников.')
  const tips = new Set()
  if (mode === 'fallback') tips.add('Проверьте установку по lock-файлу и доступность реестра пакетов.')
  for (const s of ['error', 'fail', 'warn', 'info'])
    for (const [id, status] of rows) {
      if (status !== s || tips.size >= 3) continue
      if (s === 'error')
        tips.add('Проверьте окружение и повторите запуск для шага «' + (labels[id] || 'другое') + '».')
      else if (known(hints, id)) tips.add(hints[id])
    }
  if (tips.size) lines.push('', '**Что проверить в первую очередь**', '', ...[...tips].map((t) => '- ' + t))
  lines.push(
    '',
    'Для повтора откройте Actions → Frontend Review → Re-run jobs. Сверьте SHA с текущей версией PR.'
  )
  return lines.join('\n')
}

function run() {
  const { FR_HEAD: head, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output } = process.env
  const [file, mode, exit] = process.argv.slice(2)
  let data
  try {
    const stat = lstatSync(file)
    assert(stat.isFile() && stat.size <= 32 * 1024 * 1024)
    data = projectReport(JSON.parse(readFileSync(file, 'utf8')), head, mode, Number(exit))
  } catch {
    data = projectReport(null, head, mode, 2)
  }
  appendFileSync(summary, render(data, head) + '\n')
  appendFileSync(output, 'payload=' + JSON.stringify(data) + '\ncode=' + data.code + '\n')
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    run()
  } catch {
    console.error('Не удалось записать сводку.')
    process.exitCode = 2
  }
}
