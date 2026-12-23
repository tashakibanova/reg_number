const PROXY_URL = 'https://functions.yandexcloud.net/d4eek1ftd2na8efo1rhs'

async function call(action, payload = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45000)
  try {
  const res = await fetch(PROXY_URL, {
    signal: controller.signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...payload }),
  })
  if (!res.ok) {
    if (action === 'send_email' && res.status === 422) {
      const data = await res.json().catch(() => null)
      if (data?.outcome === 'rejected') return { status: 'rejected', outcome: 'rejected', accepted: false }
    }
    const error = new Error(`HTTP ${res.status}`)
    if (res.status === 504 || res.status === 408) error.kind = 'timeout'
    throw error
  }
  const data = await res.json()
  if (action !== 'send_email' && (data?.error || data?.success === false || data?.ok === false)) throw new Error('Ошибка сервиса')
  return data
  } catch (error) {
    if (controller.signal.aborted) {
      const timeout = new Error('Нет ответа от сервиса')
      timeout.kind = 'timeout'
      throw timeout
    }
    throw error
  } finally { clearTimeout(timer) }
}

export const api = {
  sendEmail: (data) => call('send_email', data),
  getHistory: () => call('get_history'),
  addHistory: (entry) => call('add_history', { entry }),
  clearHistory: () => call('clear_history'),
  getTemplates: () => call('get_templates'),
  saveTemplates: (templates) => call('save_templates', { templates }),
}
