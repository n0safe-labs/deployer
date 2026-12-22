import { Effect } from 'effect'

import {
    isValidEmailAddress,
    normalizeRecipients,
    resolveSmtpConfig,
    sendSmtpMail,
} from '@deployer/shared/core/modules/notifications/index'

import {
    REMINDER_MANUAL_PATH,
    REMINDER_NO_RECIPIENTS_DEPENDENCY,
    REMINDER_SMTP_DELIVERY_FAILED_DEPENDENCY,
    REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY,
    type AccessReviewMailDelivery,
    type AccessReviewMailPortShape,
} from '../access-review.ports'

function bounded(text: string): string {
    return text.replace(/\s+/g, ' ').trim().slice(0, 500)
}

function refusalReason(dependency: string, detail: string): string {
    return `${dependency}: ${bounded(detail)}. ${REMINDER_MANUAL_PATH}`
}

class AccessReviewMailRepositoryImpl implements AccessReviewMailPortShape {
    send(
        input: Parameters<AccessReviewMailPortShape['send']>[0]
    ): ReturnType<AccessReviewMailPortShape['send']> {
        return Effect.promise<AccessReviewMailDelivery>(async () => {
            try {
                const recipients = normalizeRecipients(input.to).filter(
                    (address) => isValidEmailAddress(address)
                )
                if (recipients.length === 0) {
                    return {
                        delivered: false,
                        dependency: REMINDER_NO_RECIPIENTS_DEPENDENCY,
                        reason: refusalReason(
                            REMINDER_NO_RECIPIENTS_DEPENDENCY,
                            'no live capable reviewer has a valid email address'
                        ),
                    }
                }
                const resolved = resolveSmtpConfig(process.env)
                if (resolved.status !== 'configured') {
                    return {
                        delivered: false,
                        dependency: REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY,
                        reason: refusalReason(
                            REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY,
                            `SMTP is ${resolved.status}: ${resolved.reason}`
                        ),
                    }
                }
                const result = await sendSmtpMail(resolved.config, {
                    to: recipients,
                    subject: input.subject,
                    text: input.text,
                    html: '',
                })
                if (!result.delivered) {
                    return {
                        delivered: false,
                        dependency: REMINDER_SMTP_DELIVERY_FAILED_DEPENDENCY,
                        reason: refusalReason(
                            REMINDER_SMTP_DELIVERY_FAILED_DEPENDENCY,
                            result.error ??
                                'the SMTP server did not accept the message'
                        ),
                    }
                }
                return { delivered: true }
            } catch (error: unknown) {
                return {
                    delivered: false,
                    dependency: REMINDER_SMTP_DELIVERY_FAILED_DEPENDENCY,
                    reason: refusalReason(
                        REMINDER_SMTP_DELIVERY_FAILED_DEPENDENCY,
                        error instanceof Error
                            ? error.message
                            : 'SMTP delivery failed'
                    ),
                }
            }
        })
    }
}

export class AccessReviewMailRepository {
    static readonly live = AccessReviewMailRepositoryImpl
}
