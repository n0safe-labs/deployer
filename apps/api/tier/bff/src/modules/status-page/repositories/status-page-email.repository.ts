import { Effect } from 'effect'

import { resolveSmtpConfig, sendSmtpMail } from '@deployer/shared/core/modules/notifications/channels/smtp/smtp'

import type { StatusPageEmailSender } from '../status-page.port'

/**
 * The status-page email face, over the platform SMTP transport.
 *
 * Subscription mail (confirmation links, incident updates) is ordinary outgoing
 * mail, so it reuses the shared notification SMTP sender — the same resolver,
 * timeouts and failure naming every other channel uses — instead of a second
 * mailer. An unconfigured SMTP stack is a typed delivery failure the caller
 * records, never a swallowed success. Tests substitute `StatusPageEmailPort`
 * with a fake, so no spec opens a socket.
 */
class StatusPageEmailRepositoryImpl implements StatusPageEmailSender {
    send(
        input: Parameters<StatusPageEmailSender['send']>[0]
    ): ReturnType<StatusPageEmailSender['send']> {
        return Effect.promise(async () => {
            const resolved = resolveSmtpConfig(process.env)
            if (resolved.status !== 'configured') {
                throw new Error(`smtp_${resolved.status}: ${resolved.reason}`)
            }
            const result = await sendSmtpMail(resolved.config, {
                to: [input.to],
                subject: input.subject,
                text: input.text,
                html: '',
            })
            if (!result.delivered) {
                throw new Error(result.error ?? 'email delivery failed')
            }
        })
    }
}

export class StatusPageEmailRepository {
    static readonly live = StatusPageEmailRepositoryImpl
}
