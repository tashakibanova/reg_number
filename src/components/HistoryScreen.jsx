import { useState, useEffect } from 'react'
import { api } from '../utils/api'
import { unresolvedAttempts, confirmRecorded } from '../utils/delivery'

export default function HistoryScreen() {
  const [history, setHistory] = useState([])
  const [readError, setReadError] = useState(false)
  const [pending, setPending] = useState(() => unresolvedAttempts())
  const [loading, setLoading] = useState(true)
  const [clearing, setClearing] = useState(false)
  const [emailSearch, setEmailSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  function loadHistory() {
    setLoading(true)
    setReadError(false)
    api.getHistory()
      .then(data => {
        if (!Array.isArray(data)) throw new Error('Некорректный ответ истории')
        setHistory(data)
        confirmRecorded(unresolvedAttempts(), data)
        setPending(unresolvedAttempts())
      })
      .catch(() => setReadError(true))
      .finally(() => setLoading(false))
  }
  useEffect(() => { loadHistory() }, [])

  async function handleClear() {
    setClearing(true)
    try {
      await api.clearHistory()
      setHistory([])
    } finally {
      setClearing(false)
    }
  }

  const filtered = history.filter(h => {
    if (emailSearch && !h.email.toLowerCase().includes(emailSearch.toLowerCase())) return false
    if (dateFrom && new Date(h.date) < new Date(dateFrom)) return false
    if (dateTo && new Date(h.date) > new Date(dateTo + 'T23:59:59')) return false
    return true
  })

  const hasFilter = emailSearch || dateFrom || dateTo
  const total = filtered.length
  const success = filtered.filter(h => h.status === 'success').length
  const errors = filtered.filter(h => h.status === 'error').length
  const unverified = total - success - errors

  if (loading) {
    return <div className="text-center text-gray-400 py-20">Загрузка истории...</div>
  }

  return (
    <div className="flex flex-col gap-6">
      {readError && <p className="text-red-700" role="alert">Не удалось загрузить историю. Данные могут быть неполными. <button onClick={loadHistory} className="underline">Обновить</button></p>}
      {pending.length > 0 && <div className="bg-amber-50 rounded-xl p-4 text-amber-900"><p className="font-semibold">Требуют сверки с Unisender ({pending.length})</p>
        <p className="text-sm">Не отправляйте эти письма повторно. Подтверждение приёма и запись истории являются разными этапами.</p>
        <ul className="text-xs mt-2">{pending.map(a => <li key={a.id} className="py-1">{a.tracking} · {a.email} · {a.status === 'rejected_unlogged' ? 'Отказ UniSender, история не подтверждена' : a.receipt_id ? `ID UniSender: ${a.receipt_id} (приём подтверждён, история — нет)` : a.reason === 'timeout' ? 'Таймаут: нет подтверждения, не повторять' : 'Нет подтверждённого ответа или ID, не повторять'}</li>)}</ul>
      </div>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl shadow-sm p-5 text-center">
          <p className="text-3xl font-bold text-gray-800">{total}</p>
          <p className="text-sm text-gray-500 mt-1">{hasFilter ? 'Найдено' : 'Всего'}</p>
        </div>
        <div className="bg-white rounded-2xl shadow-sm p-5 text-center">
          <p className="text-3xl font-bold text-green-600">{success}</p>
          <p className="text-sm text-gray-500 mt-1">Принято / прежний статус</p>
        </div>
        <div className="bg-white rounded-2xl shadow-sm p-5 text-center">
          <p className="text-3xl font-bold text-red-500">{errors}</p>
          <p className="text-sm text-gray-500 mt-1">Ошибок</p>
        </div>
        <div className="bg-white rounded-2xl shadow-sm p-5 text-center">
          <p className="text-3xl font-bold text-amber-700">{unverified}</p>
          <p className="text-sm text-gray-500 mt-1">Не подтверждено</p>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm p-5">
        <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
          <h2 className="font-semibold text-gray-800">История отправок</h2>
          <button onClick={handleClear} disabled={history.length === 0 || clearing}
            className="px-3 py-1.5 text-sm rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
            {clearing ? 'Очистка...' : 'Очистить историю'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <input type="text" placeholder="Поиск по Email..." value={emailSearch}
            onChange={e => setEmailSearch(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-600" />
          <div className="flex gap-2">
            <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
              className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 text-gray-600" />
            {hasFilter && (
              <button onClick={() => { setEmailSearch(''); setDateFrom(''); setDateTo('') }}
                className="px-3 py-2 text-sm rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors shrink-0"
                title="Сбросить фильтры">✕</button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <p className="text-gray-400 text-sm text-center py-10">
            {readError ? 'История недоступна' : hasFilter ? 'Ничего не найдено' : 'История отправок пуста'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left">
                  <th className="pb-2 pr-3 text-gray-500 font-medium whitespace-nowrap">Дата</th>
                  <th className="pb-2 pr-3 text-gray-500 font-medium">Трек-номер</th>
                  <th className="pb-2 pr-3 text-gray-500 font-medium">Email</th>
                  <th className="pb-2 pr-3 text-gray-500 font-medium">Тема</th>
                  <th className="pb-2 text-gray-500 font-medium text-center w-16">Статус</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry, idx) => (
                  <tr key={idx} className="border-b border-gray-100 last:border-0">
                    <td className="py-2 pr-3 text-gray-400 text-xs whitespace-nowrap">
                      {new Date(entry.date).toLocaleString('ru-RU')}
                    </td>
                    <td className="py-2 pr-3 font-mono text-xs">{entry.tracking}</td>
                    <td className="py-2 pr-3 text-xs">{entry.email}</td>
                    <td className="py-2 pr-3 max-w-xs">
                      <span className="block truncate text-gray-600 text-xs" title={entry.subject}>{entry.subject}</span>
                    </td>
                    <td className="py-2 text-center text-base">{entry.status === 'success' ? '✅' : entry.status === 'error' ? '❌' : '❔'}<span className="block text-xs whitespace-nowrap">{entry.status === 'success' ? 'Принято / прежний статус' : entry.status === 'error' ? 'Ошибка / отказ' : 'Не подтверждено'}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
