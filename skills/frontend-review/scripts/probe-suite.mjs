import { createProbeSession } from './probe-session.mjs'
import { probeJourney } from './probe-journey.mjs'
import { probeRequests } from './probe-requests.mjs'
import { probeChunks } from './probe-chunks.mjs'
import { probeDialogs } from './probe-dialog.mjs'
import { probeNavigation } from './probe-navigation.mjs'

const checks = {
  navigation: ['Раскрытие меню на узком экране', 'Подходящие пункты или кнопки меню не найдены.'],
  journey: ['Пользовательский сценарий', 'Не подтверждён результат ввода, фильтра или изменения настройки.'],
  ordering: [
    'Порядок ответов в интерфейсе',
    'Не удалось воспроизвести несколько одновременных запросов с проверяемым результатом.',
  ],
  resilience: [
    'Ошибки при загрузке данных',
    'Нет подходящей формы с подтверждённым результатом контрольного GET.',
  ],
  modules: [
    'Отказ отложенного JS-модуля',
    'Не обнаружена подходящая панель с подтверждённой загрузкой отдельного скрипта.',
  ],
  dialogs: [
    'Фокус в модальном окне',
    'Не обнаружено доступное модальное окно в пределах безопасных действий.',
  ],
  bounds: ['Границы числовых полей', 'Нет подходящих полей или не пройден контрольный ввод.'],
}
const flows = {
  table: 'Ввод таблицы',
  filter: 'Изменение фильтра и сброс',
  slider: 'Изменение и восстановление значения стрелками',
}
const labels = {
  reverse: 'A → B',
  aba: 'A → B → A',
  'late-error': 'поздняя ошибка',
  pending: 'ожидание B',
  'http-500': 'HTTP 500',
  'http-503': 'HTTP 503',
  'offline-retry': 'обрыв связи и повтор',
  refresh: 'обновление',
}
function describe(id, details, count) {
  if (!count) return checks[id][1]
  if (id === 'navigation')
    return (
      (details.dismissed ? 'Закрыто информационное окно. ' : '') +
      'Раскрыто меню — ' +
      details.opened +
      '. Проверены подписи видимых пунктов.'
    )
  if (id === 'journey')
    return (
      (flows[details.flow] || 'Изменение состояния') +
      (details.output ? ' и построение SVG с проверкой подписей.' : '.')
    )
  if (id === 'bounds')
    return 'Проверено граничных значений — ' + count + '. Полей в сценарии — ' + details.fields.length + '.'
  if (id === 'dialogs')
    return (
      'Проверен переход фокуса. ' +
      (details.escapeDismissed ? 'Escape закрыл окно.' : 'После Escape окно осталось открытым.')
    )
  if (id === 'modules')
    return 'Успешное открытие и повтор с отказом JS. Сопоставлено попыток — ' + count + '.'
  const matched = details.cases.map((c) => labels[c.name]).filter(Boolean)
  const retry = details.cases.find((c) => c.retry)?.retry
  const ack = retry
    ? retry === 'observed'
      ? ' Успешный повтор подтверждён.'
      : ' Восстановление не подтверждено.'
    : ''
  return 'Сценарии с синтетическими ответами — ' + matched.join(', ') + '.' + ack
}

function row(id, outcome, reason) {
  const title = checks[id][0]
  if (reason)
    return {
      id,
      title,
      status: 'skip',
      findings: [],
      summary: reason,
      details: { tested: 0, incomplete: true },
    }
  const { findings, details } = outcome
  // A successful control GET by itself does not test recovery.
  const tested =
    id === 'resilience' ? details.cases.filter((c) => !c.name.startsWith('control')).length : outcome.tested
  const status = findings.some((f) => f.level === 'error')
    ? 'fail'
    : findings.length
      ? 'warn'
      : tested
        ? 'pass'
        : 'skip'
  const incomplete = Boolean(
    details.incomplete ||
      details.interrupted ||
      details.limited ||
      details.missed ||
      details.skipped?.some((s) => !s.startsWith('control')) ||
      details.cases?.some((c) => c.retry && c.retry !== 'observed')
  )
  const summary = describe(id, details, tested) + (tested && incomplete ? ' Покрытие частичное.' : '')
  return { id, title, status, summary, findings, details: { ...details, tested, incomplete } }
}
export async function activeChecks(config, unavailable) {
  const narrow = config.width === 390
  if (unavailable)
    return Object.keys(checks)
      .filter((id) => (id === 'navigation') === narrow)
      .map((id) => row(id, null, unavailable))
  async function run(probe, ids, ms) {
    const ctx = createProbeSession({ ...config, group: ids[0] })
    if (narrow) ctx.observe = config.observe
    let timer
    try {
      const result = await Promise.race([
        probe(ctx),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('timeout')), ms)
        }),
      ])
      return ids.map((id) => row(id, result[id]))
    } catch (e) {
      if (process.env.FR_BUILD_DEBUG === '1') console.error(ids.join('/'), e)
      return ids.map((id) =>
        row(
          id,
          null,
          e.message === 'timeout'
            ? 'Исчерпано время сценария. Результат не установлен.'
            : 'Не удалось воспроизвести сценарий в изолированной копии. Включите FR_BUILD_DEBUG=1 для диагностики.'
        )
      )
    } finally {
      clearTimeout(timer)
      await ctx.close()
    }
  }
  // At most two fresh contexts concurrently. All state belongs to this run.
  if (narrow) return run(probeNavigation, ['navigation'], 15000)
  const [requests, others] = await Promise.all([
    run(probeRequests, ['ordering', 'resilience'], 39000),
    (async () => [
      ...(await run(probeJourney, ['journey'], 17500)),
      ...(await run(probeChunks, ['modules'], 22500)),
      ...(await run(probeDialogs, ['dialogs', 'bounds'], 43500)),
    ])(),
  ])
  return [others[0], ...requests, ...others.slice(1)]
}
