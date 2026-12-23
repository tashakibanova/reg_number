import { api } from './api'

export async function sendEmail({ trackingNumber, email, subject, htmlBody, attemptId }) {
  const rendered = htmlBody
    .replace(/\{\{tracking_number\}\}/g, trackingNumber)
    .replace(/\{\{email\}\}/g, email)

  return api.sendEmail({ email, subject, html_body: rendered, ...(attemptId ? { attempt_id: attemptId } : {}) })
}
