import { Context, Effect } from 'effect'

import { renderInvitationEmail } from '@deployer/auth/server'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    resolveSmtpConfig,
    sendSmtpMail,
    type SmtpConfig,
    type SmtpConfigResult,
    type SmtpSendResult,
} from '@deployer/shared/core/modules/notifications/channels/smtp/smtp'

import {
    EmailOutboxRepository,
    type EmailOutboxFailure,
} from './email-outbox.repository'

/** The two calls the outbox needs from a transport. Injected so a spec never opens a socket. */
export type EmailTransport = {
    readonly resolveConfig: () => SmtpConfigResult
    readonly send: (
        config: SmtpConfig,
        message: {
            readonly to: readonly string[]
            readonly subject: string
            readonly text: string
            readonly html: string
        }
    ) => Promise<SmtpSendResult>
}

/** The platform's existing SMTP client. No second SMTP implementation lives in identity. */
export const smtpTransport: EmailTransport = {
    resolveConfig: () => resolveSmtpConfig(process.env),
    send: (config, message) => sendSmtpMail(config, message),
}

/** How many failures before the outbox stops retrying automatically. */
export const MAX_EMAIL_ATTEMPTS = 5

/** A retry grows: 1 min, 4 min, 9 min … capped at an hour. */
export function backoffFor(attempts: number): Date {
    const minutes = Math.min(attempts * attempts, 60)
    return new Date(Date.now() + minutes * 60_000)
}

/** The public base URL for an invitation link. Never derived from a request header. */
export function invitationBaseUrl(): string | null {
    const base = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL
    return base === undefined || base === '' ? null : base.replace(/\/+$/, '')
}

export function invitationUrl(token: string): string | null {
    const base = invitationBaseUrl()
    return base === null ? null : `${base}/invite/${encodeURIComponent(token)}`
}

export type InvitationEmailInput = {
    readonly invitationId: string
    readonly email: string
    readonly role: string
    readonly invitedBy: string | null
    readonly expiresAt: Date
    readonly token: string
    /** Replace the outbox row for this invitation (resend rotates the link). */
    readonly refresh?: boolean
}

export type InvitationEmailResult = {
    readonly outboxId: string | null
    /** True only when the mail transport accepted the message during this request. */
    readonly delivered: boolean
    /** Why it was not delivered, safe to log and to show an operator. */
    readonly reason: string | null
}

export type OutboxMessageInput = {
    readonly kind: string
    readonly template: string
    readonly recipient: string
    readonly subject: string
    readonly bodyText: string
    readonly bodyHtml: string
    readonly payload?: Readonly<Record<string, unknown>>
    readonly dedupeKey: string
}

export type OutboxMessageResult = {
    readonly outboxId: string
    readonly delivered: boolean
    readonly reason: string | null
}

export type EmailOutboxServiceShape = {
    readonly queueInvitation: (
        input: InvitationEmailInput
    ) => Effect.Effect<InvitationEmailResult, EmailOutboxFailure, DatabasePort>
    /**
     * Queue an arbitrary rendered transactional message (password reset). The
     * message is persisted first; delivery is attempted immediately and its
     * result is recorded honestly. A missing transport names the dependency in
     * `reason` and never claims `delivered: true`.
     */
    readonly queueMessage: (
        input: OutboxMessageInput
    ) => Effect.Effect<OutboxMessageResult, EmailOutboxFailure, DatabasePort>
    readonly flush: (
        limit: number
    ) => Effect.Effect<
        { readonly sent: number; readonly failed: number },
        EmailOutboxFailure,
        DatabasePort
    >
}

const failureText = (result: SmtpSendResult): string =>
    result.error ?? 'SMTP delivery failed'

/** Render + enqueue + best-effort deliver, with the copy-link fallback always available to the caller. */
export class EmailOutboxService extends Context.Service<
    EmailOutboxService,
    EmailOutboxServiceShape
>()('identity/EmailOutboxService') {
    static readonly live = class EmailOutboxServiceImpl implements EmailOutboxServiceShape {
        private readonly repository: EmailOutboxRepository['Service']
        private readonly transport: EmailTransport

        constructor(
            repository: EmailOutboxRepository['Service'],
            transport: EmailTransport = smtpTransport
        ) {
            this.repository = repository
            this.transport = transport
        }

        queueInvitation(
            input: InvitationEmailInput
        ): ReturnType<EmailOutboxServiceShape['queueInvitation']> {
            const repository = this.repository
            const transport = this.transport
            return Effect.gen(function* () {
                const url = invitationUrl(input.token)
                if (url === null) {
                    // No public URL: the caller still has the token and shows the copy-link fallback.
                    return {
                        outboxId: null,
                        delivered: false,
                        reason: 'APP_URL is not set, so the invitation cannot be mailed; share the link instead',
                    }
                }
                const rendered = renderInvitationEmail({
                    url,
                    role: input.role,
                    invitedBy: input.invitedBy,
                    expiresAt: input.expiresAt,
                })
                const queued = yield* repository.enqueue({
                    kind: 'invite',
                    template: 'invitation',
                    recipient: input.email,
                    subject: rendered.subject,
                    bodyText: rendered.text,
                    bodyHtml: rendered.html,
                    payload: {
                        invitationId: input.invitationId,
                        role: input.role,
                    },
                    dedupeKey: `invite:${input.invitationId}:${input.email}`,
                    ...(input.refresh === true ? { refresh: true } : {}),
                })

                const resolved = transport.resolveConfig()
                if (resolved.status !== 'configured') {
                    const reason = `smtp_${resolved.status}: ${resolved.reason}`
                    yield* repository.markFailed(queued.id, {
                        error: reason,
                        nextAttemptAt: backoffFor(1),
                        retry: true,
                    })
                    yield* repository.recordDelivery({
                        outboxId: queued.id,
                        status: 'failed',
                        error: reason,
                    })
                    return { outboxId: queued.id, delivered: false, reason }
                }

                yield* repository.markSending(queued.id)
                const sent = yield* Effect.promise(() =>
                    transport.send(resolved.config, {
                        to: [input.email],
                        subject: rendered.subject,
                        text: rendered.text,
                        html: rendered.html,
                    })
                )
                if (sent.delivered) {
                    yield* repository.markSent(queued.id)
                    yield* repository.recordDelivery({
                        outboxId: queued.id,
                        status: 'sent',
                    })
                    return {
                        outboxId: queued.id,
                        delivered: true,
                        reason: null,
                    }
                }
                const reason = failureText(sent)
                yield* repository.markFailed(queued.id, {
                    error: reason,
                    nextAttemptAt: backoffFor(1),
                    retry: true,
                })
                yield* repository.recordDelivery({
                    outboxId: queued.id,
                    status: 'failed',
                    error: reason,
                })
                return { outboxId: queued.id, delivered: false, reason }
            })
        }

        queueMessage(
            input: OutboxMessageInput
        ): ReturnType<EmailOutboxServiceShape['queueMessage']> {
            const repository = this.repository
            const transport = this.transport
            return Effect.gen(function* () {
                const queued = yield* repository.enqueue({
                    kind: input.kind,
                    template: input.template,
                    recipient: input.recipient,
                    subject: input.subject,
                    bodyText: input.bodyText,
                    bodyHtml: input.bodyHtml,
                    ...(input.payload === undefined
                        ? {}
                        : { payload: input.payload }),
                    dedupeKey: input.dedupeKey,
                })
                const markFailed = (reason: string) =>
                    Effect.gen(function* () {
                        yield* repository.markFailed(queued.id, {
                            error: reason,
                            nextAttemptAt: backoffFor(1),
                            retry: true,
                        })
                        yield* repository.recordDelivery({
                            outboxId: queued.id,
                            status: 'failed',
                            error: reason,
                        })
                    })

                const resolved = transport.resolveConfig()
                if (resolved.status === 'configured') {
                    yield* repository.markSending(queued.id)
                    const sent = yield* Effect.promise(() =>
                        transport.send(resolved.config, {
                            to: [input.recipient],
                            subject: input.subject,
                            text: input.bodyText,
                            html: input.bodyHtml,
                        })
                    )
                    if (sent.delivered) {
                        yield* repository.markSent(queued.id)
                        yield* repository.recordDelivery({
                            outboxId: queued.id,
                            status: 'sent',
                        })
                        return {
                            outboxId: queued.id,
                            delivered: true,
                            reason: null,
                        }
                    }
                    const reason = failureText(sent)
                    yield* markFailed(reason)
                    return {
                        outboxId: queued.id,
                        delivered: false,
                        reason,
                    }
                }

                const webhookUrl = process.env.MAIL_WEBHOOK_URL?.trim()
                if (webhookUrl !== undefined && webhookUrl.length > 0) {
                    yield* repository.markSending(queued.id)
                    const outcome = yield* Effect.promise(async () => {
                        try {
                            const response = await fetch(webhookUrl, {
                                method: 'POST',
                                headers: { 'content-type': 'application/json' },
                                body: JSON.stringify({
                                    to: input.recipient,
                                    subject: input.subject,
                                    text: input.bodyText,
                                    kind: input.kind,
                                }),
                            })
                            return response.ok
                                ? ({ delivered: true } as const)
                                : ({
                                      delivered: false,
                                      reason: `mail_webhook_failed: relay answered ${String(response.status)}`,
                                  } as const)
                        } catch (error) {
                            return {
                                delivered: false,
                                reason: `mail_webhook_failed: ${error instanceof Error ? error.message : 'request failed'}`,
                            } as const
                        }
                    })
                    if (outcome.delivered) {
                        yield* repository.markSent(queued.id)
                        yield* repository.recordDelivery({
                            outboxId: queued.id,
                            status: 'sent',
                        })
                        return {
                            outboxId: queued.id,
                            delivered: true,
                            reason: null,
                        }
                    }
                    yield* markFailed(outcome.reason)
                    return {
                        outboxId: queued.id,
                        delivered: false,
                        reason: outcome.reason,
                    }
                }

                const reason = `mail_transport_missing: ${resolved.reason}`
                yield* markFailed(reason)
                return { outboxId: queued.id, delivered: false, reason }
            })
        }

        flush(limit: number): ReturnType<EmailOutboxServiceShape['flush']> {
            const repository = this.repository
            const transport = this.transport
            return Effect.gen(function* () {
                const due = yield* repository.due(limit, new Date())
                if (due.length === 0) return { sent: 0, failed: 0 }
                const resolved = transport.resolveConfig()
                if (resolved.status !== 'configured') {
                    const reason = `smtp_${resolved.status}: ${resolved.reason}`
                    for (const message of due) {
                        yield* repository.markFailed(message.id, {
                            error: reason,
                            nextAttemptAt: backoffFor(message.attempts + 1),
                            retry: false,
                        })
                        yield* repository.recordDelivery({
                            outboxId: message.id,
                            status: 'failed',
                            error: reason,
                        })
                    }
                    return { sent: 0, failed: due.length }
                }
                let sent = 0
                let failed = 0
                for (const message of due) {
                    yield* repository.markSending(message.id)
                    const result = yield* Effect.promise(() =>
                        transport.send(resolved.config, {
                            to: [message.recipient],
                            subject: message.subject,
                            text: message.bodyText,
                            html: message.bodyHtml,
                        })
                    )
                    if (result.delivered) {
                        sent += 1
                        yield* repository.markSent(message.id)
                        yield* repository.recordDelivery({
                            outboxId: message.id,
                            status: 'sent',
                        })
                    } else {
                        failed += 1
                        const reason = failureText(result)
                        yield* repository.markFailed(message.id, {
                            error: reason,
                            nextAttemptAt:
                                message.attempts + 1 >= MAX_EMAIL_ATTEMPTS
                                    ? new Date(Date.now() + 60 * 60_000)
                                    : backoffFor(message.attempts + 1),
                            retry: message.attempts + 1 < MAX_EMAIL_ATTEMPTS,
                        })
                        yield* repository.recordDelivery({
                            outboxId: message.id,
                            status: 'failed',
                            error: reason,
                        })
                    }
                }
                return { sent, failed }
            })
        }
    }
}
