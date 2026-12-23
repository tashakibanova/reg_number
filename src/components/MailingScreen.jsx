import { useState, useEffect, useRef } from 'react'
import { getRows, saveRows, DEFAULT_TEMPLATES } from '../utils/storage'
import { api } from '../utils/api'
import { sendEmail } from '../utils/unisender'
import { sendAndRecord, confirmRecorded, isBlocked, deliveryStatus } from '../utils/delivery'
import ConfirmDialog from './ConfirmDialog'

function createRow(init = {}) {
  return { id: Date.now() + Math.random(), tracking: '', email: '', status: 'idle', ...init }
}

const STATUS_LABEL = { sent: 'Принято', sent_unlogged: 'Принято', rejected: 'Не отправлено', rejected_unlogged: 'Не отправлено', unknown: 'Нет подтверждения' }
const STATUS_COLOR = { sent: 'text-green-700', sent_unlogged: 'text-green-700', rejected: 'text-red-700', rejected_unlogged: 'text-red-700', unknown: 'text-amber-700' }
const STATUS_ICON = { idle: '', pending: '⏳', sending: '⏳', sent: '✅', sent_unlogged: '✅', unknown: '⚠️', rejected: '❌', rejected_unlogged: '❌', error: '❌' }

export default function MailingScreen() {
  const [rows, setRows] = useState(() => {
    const stored = getRows()
    return stored.length ? stored.map(r => ({ ...r, status: deliveryStatus(r) })) : [createRow()]
  })
  const [templates, setTemplates] = useState([])
  const [templatesLoading, setTemplatesLoading] = useState(true)
  const [selectedId, setSelectedId] = useState('')
  const [sending, setSending] = useState(false)
  const [progress, setProgress] = useState({ sent: 0, total: 0 })
  const [showConfirm, setShowConfirm] = useState(false)
  const fileInputRef = useRef(null)

  useEffect(() => {
    api.getTemplates()
      .then(data => {
        const tpls = data.length > 0 ? data : DEFAULT_TEMPLATES
        if (data.length === 0) api.saveTemplates(DEFAULT_TEMPLATES).catch(() => {})
        setTemplates(tpls)
        setSelectedId(tpls[0]?.id || '')
      })
      .catch(() => {
        setTemplates(DEFAULT_TEMPLATES)
        setSelectedId(DEFAULT_TEMPLATES[0]?.id || '')
      })
      .finally(() => setTemplatesLoading(false))
  }, [])

  function persist(newRows) {
    setRows(newRows)
    saveRows(newRows.map(r => ({ ...r, status: 'idle' })))
  }

  function addRow() { persist([...rows, createRow()]) }
  function updateRow(id, field, value) { persist(rows.map(r => r.id === id ? { ...r, [field]: value } : r)) }
  function removeRow(id) {
    const filtered = rows.filter(r => r.id !== id)
    persist(filtered.length ? filtered : [createRow()])
  }
  function clearTable() { persist([createRow()]) }

  function handlePaste(e, rowId, field) {
    const text = e.clipboardData.getData('text')
    const lines = text.split(/\r?\n/).filter(l => l.trim())
    if (lines.length === 1 && !text.includes('\t')) return // одиночное значение — обычная вставка
    e.preventDefault()

    const parsed = lines.map(line => line.split('\t').map(s => s.trim()))
    const hasTwoColumns = parsed.some(parts => parts.length >= 2 && parts[1])
    const idx = rows.findIndex(r => r.id === rowId)
    const newRows = [...rows]

    for (let i = 0; i < parsed.length; i++) {
      const targetIdx = idx + i
      if (hasTwoColumns) {
        const [col1, col2] = parsed[i]
        if (targetIdx < newRows.length) {
          newRows[targetIdx] = { ...newRows[targetIdx], tracking: col1 || newRows[targetIdx].tracking, email: col2 || newRows[targetIdx].email }
        } else {
          newRows.push(createRow({ tracking: col1, email: col2 || '' }))
        }
      } else {
        const value = parsed[i][0]
        if (targetIdx < newRows.length) {
          // заполняем только нужное поле в существующей строке — остальное не трогаем
          newRows[targetIdx] = { ...newRows[targetIdx], [field]: value }
        } else {
          newRows.push(createRow({ [field]: value }))
        }
      }
    }

    persist(newRows.length ? newRows : [createRow()])
  }

  function importCSV(e) {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = ev => {
      const imported = ev.target.result
        .split(/\r?\n/).filter(l => l.trim())
        .map(line => {
          const parts = line.split(/[,;]/)
          return createRow({ tracking: (parts[0] || '').trim(), email: (parts[1] || '').trim() })
        })
        .filter(r => r.tracking || r.email)
      if (imported.length) persist(imported)
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  async function doSend() {
    setShowConfirm(false)
    const valid = rows.filter(r => r.tracking.trim() && r.email.trim() && !isBlocked(r))
    if (!valid.length) return
    const tpl = templates.find(t => t.id === selectedId)
    if (!tpl) return

    setSending(true)
    setProgress({ sent: 0, total: valid.length })
    setRows(prev => prev.map(r => ({ ...r, status: valid.some(v => v.id === r.id) ? 'pending' : r.status })))

    for (let i = 0; i < valid.length; i++) {
      const row = valid[i]
      setRows(prev => prev.map(r => r.id === row.id ? { ...r, status: 'sending' } : r))
      try {
        const result = await sendAndRecord(row, tpl, { sendEmail, addHistory: api.addHistory })
        setRows(prev => prev.map(r => r.id === row.id ? { ...r, status: result.status } : r))
      } catch {
        setRows(prev => prev.map(r => r.id === row.id ? { ...r, status: 'unknown' } : r))
      }
      setProgress({ sent: i + 1, total: valid.length })
      if (i < valid.length - 1) await new Promise(res => setTimeout(res, 500))
    }
    try {
      confirmRecorded(valid, await api.getHistory())
    } catch { /* сохранённая попытка остаётся видна как неподтверждённая */ }
    setRows(prev => prev.map(r => ({ ...r, status: deliveryStatus(r) })))
    setSending(false)
  }

  const validCount = rows.filter(r => r.tracking.trim() && r.email.trim() && !isBlocked(r)).length
  const pct = progress.total ? Math.round((progress.sent / progress.total) * 100) : 0

  return (
    <div className="flex flex-col gap-6">
      {showConfirm && (
        <ConfirmDialog
          message={`Отправить письма ${validCount} получател${validCount === 1 ? 'ю' : 'ям'}? Это действие нельзя отменить.`}
          onConfirm={doSend}
          onCancel={() => setShowConfirm(false)}
        />
      )}

      <div className="bg-white rounded-2xl shadow-sm p-5">
        <label className="block text-sm font-medium text-gray-700 mb-2">Шаблон письма</label>
        {templatesLoading ? (
          <div className="text-sm text-gray-400">Загрузка шаблонов...</div>
        ) : templates.length === 0 ? (
          <p className="text-sm text-gray-400">Нет шаблонов — создайте на вкладке «Шаблон письма»</p>
        ) : (
          <select value={selectedId} onChange={e => setSelectedId(e.target.value)} disabled={sending}
            className="w-full border border-gray-300 rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm disabled:bg-gray-50 bg-white">
            {templates.map(t => (
              <option key={t.id} value={t.id}>{t.name} — {t.subject}</option>
            ))}
          </select>
        )}
      </div>

      <div className="bg-white rounded-2xl shadow-sm p-5">
        <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
          <div>
            <h2 className="font-semibold text-gray-800">
              Получатели <span className="text-sm font-normal text-gray-400">({rows.length})</span>
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">Можно вставить строки из Google Таблицы (Ctrl+V в поле)</p>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button onClick={addRow} disabled={sending}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 hover:bg-gray-50 disabled:opacity-50 transition-colors">
              + Добавить строку
            </button>
            <button onClick={() => fileInputRef.current?.click()} disabled={sending}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 hover:bg-gray-50 disabled:opacity-50 transition-colors">
              Импорт CSV
            </button>
            <button onClick={clearTable} disabled={sending}
              className="px-3 py-1.5 text-sm rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors">
              Очистить
            </button>
            <input ref={fileInputRef} type="file" accept=".csv,.txt" onChange={importCSV} className="hidden" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left">
                <th className="pb-2 pr-3 text-gray-400 font-medium w-8">№</th>
                <th className="pb-2 pr-3 text-gray-500 font-medium">Трек-номер</th>
                <th className="pb-2 pr-3 text-gray-500 font-medium">Email</th>
                <th className="pb-2 pr-3 text-gray-500 font-medium text-center w-16">Статус</th>
                <th className="pb-2 w-6"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={row.id} className="border-b border-gray-100 last:border-0">
                  <td className="py-2 pr-3 text-gray-400 text-xs">{idx + 1}</td>
                  <td className="py-2 pr-3">
                    <input type="text" value={row.tracking}
                      onChange={e => updateRow(row.id, 'tracking', e.target.value)}
                      onPaste={e => handlePaste(e, row.id, 'tracking')}
                      disabled={sending} placeholder="RA000000000RU"
                      className="w-full border border-gray-200 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50" />
                  </td>
                  <td className="py-2 pr-3">
                    <input type="email" value={row.email}
                      onChange={e => updateRow(row.id, 'email', e.target.value)}
                      onPaste={e => handlePaste(e, row.id, 'email')}
                      disabled={sending} placeholder="user@example.com"
                      className="w-full border border-gray-200 rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:bg-gray-50" />
                  </td>
                  <td className="py-2 pr-3 text-center text-base" title={({ sent: "Принято UniSender, история подтверждена; доставка не проверялась", sent_unlogged: "Принято UniSender, запись истории не подтверждена. Не отправлять повторно.", rejected: "UniSender явно отклонил адрес. Проверьте получателя.", rejected_unlogged: "UniSender отклонил адрес, запись истории не подтверждена.", unknown: "Нет подтверждённого ответа или ID UniSender (возможен таймаут). Не отправлять повторно." })[deliveryStatus(row)] || ""}>
                    {STATUS_ICON[sending ? row.status : deliveryStatus(row)] || <span className="text-gray-300">—</span>}
                    {STATUS_LABEL[sending ? row.status : deliveryStatus(row)] && <span className={`block text-xs whitespace-nowrap font-medium ${STATUS_COLOR[sending ? row.status : deliveryStatus(row)] || ""}`}>{STATUS_LABEL[sending ? row.status : deliveryStatus(row)]}</span>}
                    {['sent_unlogged', 'rejected_unlogged'].includes(sending ? row.status : deliveryStatus(row)) && <span className="block text-amber-700 text-xs whitespace-nowrap">⚠ История не подтверждена</span>}
                  </td>
                  <td className="py-2">
                    <button onClick={() => removeRow(row.id)} disabled={sending}
                      className="text-gray-300 hover:text-red-400 disabled:opacity-30 leading-none text-lg">×</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-2xl shadow-sm p-5 flex flex-col gap-4">
        {sending && (
          <div>
            <div className="flex justify-between text-sm text-gray-600 mb-2">
              <span>Обработано {progress.sent} из {progress.total}...</span>
              <span className="text-gray-400">{pct}%</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-2">
              <div className="bg-blue-600 h-2 rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
        <button onClick={() => setShowConfirm(true)}
          disabled={sending || validCount === 0 || !selectedId || templatesLoading}
          className="w-full bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:bg-gray-200 disabled:text-gray-400 text-white font-semibold py-3 rounded-xl transition-colors text-base">
          {sending ? `Отправка... (${progress.sent}/${progress.total})` : `Отправить всем (${validCount})`}
        </button>
        {!sending && rows.some(r => ['sent_unlogged', 'unknown', 'rejected_unlogged'].includes(deliveryStatus(r))) && (
          <p className="text-sm text-amber-700" role="alert">⚠ Есть письма без подтверждённой истории или ответа UniSender. Повторная отправка заблокирована до сверки. Красный отказ означает, что провайдер отклонил адрес.</p>
        )}
        {validCount === 0 && !sending && (
          <p className="text-xs text-gray-400 text-center -mt-2">Нет новых получателей, готовых к отправке</p>
        )}
      </div>
    </div>
  )
}
