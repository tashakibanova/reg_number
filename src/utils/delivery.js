const KEY = 'tns_delivery_attempts_v1'

const attempts = () => JSON.parse(localStorage.getItem(KEY) || '{}')
const identity = row => JSON.stringify([row.tracking.trim(), row.email.trim().toLowerCase()])
export function getAttempt(row) { return attempts()[identity(row)] }
export function isBlocked(row) { return Boolean(getAttempt(row)) }
export function deliveryStatus(row) {
  const status = getAttempt(row)?.status
  return status === 'sending' ? 'unknown' : (status || 'idle')
}
function store(row, attempt) {
  const all = attempts()
  all[identity(row)] = attempt
  localStorage.setItem(KEY, JSON.stringify(all))
  return attempt
}
export function unresolvedAttempts() {
  return Object.values(attempts()).filter(a => !['sent', 'rejected'].includes(a.status))
}
function validId(id) {
  return (typeof id === 'string' || typeof id === 'number') && String(id).trim() && String(id) !== '0' ? String(id) : null
}
// Documented Go request-validation/auth refusals; internal errors remain unknown.
const GO_REJECT_CODES = new Set([101, 102, 105, 106, 111, 114, 199, 201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212, 213, 215, 216, 217, 218, 219, 220, 221])
function providerResult(data, email) {
  if (!data || typeof data !== 'object') return { status: 'unknown' }
  const normalized = String(email).trim().toLowerCase()
  if (data.outcome === 'rejected' || data.status === 'rejected' || (data.status === 'error' && GO_REJECT_CODES.has(data.code))) return { status: 'rejected' }
  const isGo = 'job_id' in data || 'failed_emails' in data || 'emails' in data
  if (isGo) {
    const failed = data.failed_emails
    if (failed != null && (typeof failed !== 'object' || Array.isArray(failed))) return { status: 'unknown' }
    const failedKeys = Object.keys(failed || {})
    if (failedKeys.some(address => address.trim().toLowerCase() === normalized)) return { status: 'rejected' }
    const jobId = typeof data.job_id === 'string' ? validId(data.job_id) : null
    if (data.status !== 'success' || data.error || data.accepted === false || !jobId || failedKeys.length) return { status: 'unknown' }
    if (data.emails != null && (!Array.isArray(data.emails) || !data.emails.some(address => typeof address === 'string' && address.trim().toLowerCase() === normalized))) return { status: 'unknown' }
    return { status: 'accepted', receipt_id: jobId, job_id: jobId, receipt_kind: 'unisender_go_job_id' }
  }
  if (data.error || data.accepted === false || data.status === 'unverified') return { status: 'unknown' }
  const item = Array.isArray(data.result) && data.result.length === 1 ? data.result[0] : data.result
  const id = validId(item?.email_id ?? data.email_id)
  return id ? { status: 'accepted', receipt_id: id, receipt_kind: data.receipt_kind || 'unisender_email_id' } : { status: 'unknown' }
}
export async function sendAndRecord(row, tpl, { sendEmail, addHistory }) {
  if (isBlocked(row)) return getAttempt(row)
  const attempt = store(row, {
    id: crypto.randomUUID(), date: new Date().toISOString(), tracking: row.tracking.trim(),
    email: row.email.trim(), subject: tpl.subject, status: 'sending'
  })
  let response
  try {
    response = await sendEmail({ trackingNumber: attempt.tracking, email: attempt.email, subject: tpl.subject, htmlBody: tpl.html, attemptId: attempt.id })
  } catch (error) {
    return store(row, { ...attempt, status: 'unknown', reason: error?.kind === 'timeout' ? 'timeout' : 'response_unknown' })
  }
  const result = providerResult(response, attempt.email)
  if (result.status === 'rejected') {
    const rejected = store(row, { ...attempt, status: 'rejected_unlogged', reason: 'recipient_rejected' })
    try {
      const ack = await addHistory({ tracking: rejected.tracking, email: rejected.email, subject: rejected.subject,
        status: 'error', reason: 'recipient_rejected', attempt_id: attempt.id })
      if (!ack?.error && ack?.success !== false && ack?.ok !== false) return store(row, { ...rejected, history_ack: true })
    } catch { /* rejection remains explicit, history unconfirmed */ }
    return rejected
  }
  if (result.status !== 'accepted') {
    // Proxy versions may acknowledge without forwarding the provider receipt.
    // Keep a factual, unverified history row, never a successful delivery claim.
    const unknown = store(row, { ...attempt, status: 'unknown', reason: 'receipt_unconfirmed' })
    try {
      await addHistory({ tracking: unknown.tracking, email: unknown.email,
        subject: unknown.subject, status: 'unverified', attempt_id: unknown.id })
    } catch { /* local evidence is retained; no retry or resend */ }
    return unknown
  }
  const accepted = store(row, { ...attempt, ...result, status: 'sent_unlogged' })
  try {
    const result = await addHistory({ tracking: accepted.tracking, email: accepted.email,
      subject: accepted.subject, status: 'success', receipt_id: accepted.receipt_id, receipt_kind: accepted.receipt_kind, ...(accepted.job_id ? { job_id: accepted.job_id } : {}), attempt_id: attempt.id })
    if (result?.error || result?.success === false || result?.ok === false) return accepted
    return store(row, { ...accepted, history_ack: true })
  } catch { return accepted }
}
export function confirmRecorded(rows, history) {
  if (!Array.isArray(history)) throw new Error('History response has unexpected shape')
  for (const row of rows) {
    const a = getAttempt(row)
    if (!a || !['sent_unlogged', 'rejected_unlogged'].includes(a.status)) continue
    const rejected = a.status === 'rejected_unlogged'
    const found = history.some(h => {
      if (h.status !== (rejected ? 'error' : 'success') || h.tracking !== a.tracking || h.email?.trim().toLowerCase() !== a.email.toLowerCase() || h.subject !== a.subject) return false
      if (h.receipt_id != null) return String(h.receipt_id) === a.receipt_id
      if (h.job_id != null) return String(h.job_id) === a.job_id
      if (h.attempt_id != null) return h.attempt_id === a.id
      return a.history_ack === true && Date.parse(h.date) >= Date.parse(a.date)
    })
    if (found) store(row, { ...a, status: rejected ? 'rejected' : 'sent' })
  }
}
