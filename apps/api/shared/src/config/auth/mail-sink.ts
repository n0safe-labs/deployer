import { Logger } from '@nestjs/common'

import type { MailSink } from '@deployer/auth/mail'

import {
    resolveSmtpConfig,
    sendSmtpMail,
} from '../../core/modules/notifications/channels/smtp/smtp'

const logger = new Logger('AuthMail')

/** A plain, dependency-free HTML body for a message the auth package wrote as text. */
function textToHtml(text: string): string {
    const escaped = text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
    return `<!doctype html><html><body style="margin:0;background:#f8fafc;padding:32px 16px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif"><div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px"><pre style="margin:0;white-space:pre-wrap;line-height:1.6;color:#334155;font-family:inherit">${escaped}</pre></div></body></html>`
}

/**
 * The deployment's mail transport (`AUTH-015`).
 *
 * ── ONE TRANSPORT, TWO CONFIGURATIONS ───────────────────────────────────────
 * `MAIL_WEBHOOK_URL` wins when set: a provider-agnostic HTTP relay receives `{ to, subject, text, kind }`, so Resend,
 * Postmark, a sidecar or an internal service plug in without this package knowing their API.
 *
 * Otherwise the platform's OWN SMTP client is used — the same `sendSmtpMail` behind the `email` notification channel.
 * That is deliberately one implementation, not a second transport: `SMTP_HOST`/`SMTP_*` already exist for alert mail,
 * and an operator who configured them expects password reset and email verification to use them too.
 *
 * Without either, development logs the message (a reset link nobody can read is a dead end) and production returns NO
 * sink — Better Auth still answers the request the same way (no account enumeration), but nobody is told an email was
 * sent.
 */
export function makeMailSink(options: {
    url: string | undefined
    nodeEnv: string | undefined
}): MailSink | undefined {
    if (options.url !== undefined && options.url.length > 0) {
        const url = options.url
        return {
            send: async (message) => {
                const response = await fetch(url, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(message),
                })
                if (!response.ok) {
                    throw new Error(
                        `mail relay answered ${String(response.status)}`
                    )
                }
            },
        }
    }

    const smtp = resolveSmtpConfig(process.env)
    if (smtp.status === 'configured') {
        return {
            send: async (message) => {
                const result = await sendSmtpMail(smtp.config, {
                    to: [message.to],
                    subject: message.subject,
                    text: message.text,
                    html: textToHtml(message.text),
                })
                if (!result.delivered) {
                    throw new Error(
                        result.error ?? 'the SMTP server refused the message'
                    )
                }
            },
        }
    }

    if (options.nodeEnv !== 'production') {
        return {
            send: (message) => {
                logger.warn(
                    `[dev mail] to=${message.to} subject="${message.subject}"\n${message.text}`
                )
                return Promise.resolve()
            },
        }
    }

    return undefined
}
