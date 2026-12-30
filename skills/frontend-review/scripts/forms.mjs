// Read only. Inspect native validity without dispatching invalid or submit events.
export async function inspectForms(page) {
  const stats = await page.evaluate(() => {
    const forms = [...document.forms]
    const issues = []
    let fields = 0
    function add(code, n) {
      if (issues.length >= 10) return
      const path = []
      for (let current = n; current?.parentElement; current = current.parentElement)
        path.unshift(':nth-child(' + ([...current.parentElement.children].indexOf(current) + 1) + ')')
      issues.push({ code, selector: 'html > ' + path.join(' > ') })
    }
    const ids = new Map()
    for (const node of document.querySelectorAll('[id]')) ids.set(node.id, (ids.get(node.id) || 0) + 1)
    for (const field of document.querySelectorAll('input:not([type=hidden]),textarea,select')) {
      if (field.disabled) continue
      const visible = field.getClientRects().length && getComputedStyle(field).visibility === 'visible'
      if (
        field.form &&
        !field.form.noValidate &&
        field.willValidate &&
        !field.validity.valid &&
        !visible &&
        !field.closest('details,[inert]')
      )
        add('INVALID_HIDDEN', field)
      if (!visible) continue
      fields++
      if (
        field.id &&
        ids.get(field.id) > 1 &&
        document.querySelector('label[for="' + CSS.escape(field.id) + '"]')
      )
        add('DUP_LABEL_TARGET', field)
      for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-errormessage']) {
        const refs = field.getAttribute(attr)?.trim().split(/\s+/).filter(Boolean)
        if (refs?.some((ref) => !ids.has(ref))) add('MISSING_HINT', field)
      }
      if (
        field.getAttribute('aria-invalid') === 'true' &&
        !field.hasAttribute('aria-errormessage') &&
        !field.hasAttribute('aria-describedby')
      )
        add('INVALID_WITHOUT_HINT', field)
    }
    return { issues, fields, forms: forms.length }
  })
  const rules = {
    INVALID_HIDDEN: [
      'Скрытое невалидное поле способно заблокировать отправку формы.',
      'При скрытии отключайте ненужное поле или показывайте его до проверки формы.',
    ],
    DUP_LABEL_TARGET: [
      'Подпись ссылается на повторяющийся id. Нажатие может перевести фокус в другое поле.',
      'Создайте уникальный id для каждого экземпляра поля и обновите for.',
    ],
    MISSING_HINT: [
      'Поле ссылается на отсутствующую подпись или подсказку.',
      'Сверьте идентификаторы ARIA со смонтированными элементами.',
    ],
    INVALID_WITHOUT_HINT: [
      'Поле помечено ошибочным, но нет ссылки на объяснение ошибки.',
      'Свяжите с полем текст ошибки и проверьте озвучивание при навигации.',
    ],
  }
  const findings = stats.issues.map(({ code, selector }) => ({
    code,
    selector,
    level: 'warning',
    message: rules[code][0],
    fix: rules[code][1],
    steps:
      'Осмотреть поле в DOM, его подпись и состояние validity. Проверить доступность ошибки с клавиатуры на тестовых данных.',
  }))
  return {
    id: 'forms',
    title: 'Валидация форм и подсказки',
    status: findings.length ? 'warn' : stats.fields ? 'pass' : 'skip',
    summary: 'Форм — ' + stats.forms + ', видимых полей — ' + stats.fields + '. Отправка не выполнялась.',
    findings,
  }
}
