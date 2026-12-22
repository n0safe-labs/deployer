import { Context, Effect } from 'effect'

/**
 * Feature-local mail port for access-review reminders.
 *
 * The live implementation wraps the shared SMTP helper (`resolveSmtpConfig` /
 * `sendSmtpMail`); specs provide a fake so no socket is opened. A delivery
 * result never throws: `delivered: true` is only returned when the SMTP server
 * accepted the message, everything else names a stable dependency.
 */
export type AccessReviewMailMessage = {
    readonly to: readonly string[]
    readonly subject: string
    readonly text: string
}

export type AccessReviewMailDelivery =
    | { readonly delivered: true }
    | {
          readonly delivered: false
          readonly dependency: string
          readonly reason: string
      }

export type AccessReviewMailPortShape = {
    readonly send: (
        input: AccessReviewMailMessage
    ) => Effect.Effect<AccessReviewMailDelivery>
}

export class AccessReviewMailPort extends Context.Service<
    AccessReviewMailPort,
    AccessReviewMailPortShape
>()('bff/AccessReviewMailPort') {}

export const REMINDER_SMTP_NOT_CONFIGURED_DEPENDENCY = 'smtp_not_configured'
export const REMINDER_SMTP_DELIVERY_FAILED_DEPENDENCY = 'smtp_delivery_failed'
export const REMINDER_NO_RECIPIENTS_DEPENDENCY = 'no_reviewer_recipients'
export const REMINDER_MANUAL_PATH =
    'Notify reviewers manually (mail client) and record the reminder manually.'
export const REMINDER_SYSTEM_ACTOR = 'system:access-review-reminder-scheduler'
