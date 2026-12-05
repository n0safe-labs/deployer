import { Effect } from 'effect'

import {
    isValidEmailAddress,
    normalizeRecipients,
    renderNotificationEmail,
    resolveSmtpConfig,
    sendSmtpMail,
    SmtpMessageInvalid,
    SmtpProtocolError,
    type SmtpEnvSource,
} from './smtp'

import type {
    ChannelAdapter,
    ChannelTarget,
    DeliveryOutcome,
    NotificationMessage,
} from '../types'

/**
 * The `email` channel adapter.
 *
 * Recipients are NON-SECRET configuration (`config.recipients`): an address is
 * not a credential, and an operator must be able to see who will be paged. The
 * SMTP credential itself never leaves the environment, so changing it does not
 * require rewriting every channel row.
 *
 * Delivery failures are outcomes, never throws: a missing SMTP server is a named
 * `smtp_not_configured` result, and a rejected message records the phase/status
 * without echoing the password or the body.
 */
export function createEmailChannelAdapter(env: SmtpEnvSource): ChannelAdapter {
    return {
        kind: 'email',
        send: (
            target: ChannelTarget,
            message: NotificationMessage
        ): Effect.Effect<DeliveryOutcome> =>
            Effect.promise(async (): Promise<DeliveryOutcome> => {
                const recipients = normalizeRecipients(target.recipients)
                if (recipients.length === 0)
                    return {
                        delivered: false,
                        error: 'email channel has no recipients',
                    }
                if (
                    recipients.some(
                        (recipient) => !isValidEmailAddress(recipient)
                    )
                )
                    return {
                        delivered: false,
                        error: 'email channel has an invalid recipient address',
                    }

                const resolved = resolveSmtpConfig(env)
                if (resolved.status !== 'configured')
                    return {
                        delivered: false,
                        error: `smtp_${resolved.status}: ${resolved.reason}`,
                    }

                try {
                    const rendered = renderNotificationEmail(message)
                    const result = await sendSmtpMail(resolved.config, {
                        to: recipients,
                        ...rendered,
                    })
                    return result
                } catch (error) {
                    if (
                        error instanceof SmtpMessageInvalid ||
                        error instanceof SmtpProtocolError
                    )
                        return { delivered: false, error: error.message }
                    return {
                        delivered: false,
                        error: 'email delivery failed',
                    }
                }
            }),
    }
}
