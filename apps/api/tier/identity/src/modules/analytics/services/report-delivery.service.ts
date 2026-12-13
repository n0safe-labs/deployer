import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import { ApiEnvironment } from '@deployer/shared/config/env/env.module'
import {
    isValidEmailAddress,
    normalizeRecipients,
    resolveSmtpConfig,
    sendSmtpMail,
} from '@deployer/shared/core/modules/notifications/index'

/** One scheduled report's mail. The rendered file is attached as text in the body. */
export type ReportDeliveryInput = {
    readonly recipients: readonly string[]
    readonly subject: string
    readonly text: string
    readonly filename: string
    readonly format: string
}

export type ReportDeliveryOutcome = {
    readonly delivered: boolean
    readonly statusCode: number | null
    readonly error: string | null
    /** True when the transport proved the destination is gone (a hard address failure). */
    readonly permanent: boolean
}

export type ReportDeliveryPortShape = {
    readonly send: (
        input: ReportDeliveryInput
    ) => Effect.Effect<ReportDeliveryOutcome, never, ApiEnvironment>
}

/**
 * The scheduled-report transport.
 *
 * It uses the SAME SMTP configuration and client as the `email` notification
 * channel, so a schedule cannot report "sent" through a path the operator never
 * configured. There are no attachments in that client: the rendered file is the
 * body (`text/plain`), and the report row stays downloadable from Usage.
 */
export class ReportDeliveryPort extends Context.Service<
    ReportDeliveryPort,
    ReportDeliveryPortShape
>()('identity/ReportDeliveryPort') {
    static readonly live = class ReportDeliveryPortImpl implements ReportDeliveryPortShape {
        send(
            input: ReportDeliveryInput
        ): ReturnType<ReportDeliveryPortShape['send']> {
            return Effect.gen(function* () {
                const env = yield* ApiEnvironment
                const recipients = normalizeRecipients(
                    input.recipients.filter((address) =>
                        isValidEmailAddress(address)
                    )
                ).slice(0, 50)
                if (recipients.length === 0) {
                    return {
                        delivered: false,
                        statusCode: null,
                        error: 'No valid recipient address is configured.',
                        permanent: true,
                    }
                }

                const config = resolveSmtpConfig(
                    {
                        get: (key: string) =>
                            env.get(key as Parameters<typeof env.get>[0]),
                    },
                    { timeoutMs: 15_000, clientName: 'deployer-reports' }
                )
                if (config.status !== 'configured') {
                    return {
                        delivered: false,
                        statusCode: null,
                        error: config.reason,
                        permanent: true,
                    }
                }

                const text = input.text.slice(0, 300_000)
                const result = yield* fromAbortable(
                    () =>
                        sendSmtpMail(config.config, {
                            to: recipients,
                            subject: input.subject,
                            text,
                            html: `<pre style="font:12px/1.45 ui-monospace,monospace">${escapeHtml(
                                text
                            )}</pre>`,
                        }),
                    (error) => ({
                        delivered: false,
                        statusCode: null,
                        error:
                            error instanceof Error
                                ? error.message
                                : String(error),
                        permanent: false,
                    })
                ).pipe(
                    Effect.catch(() =>
                        Effect.succeed({
                            delivered: false,
                            statusCode: null,
                            error: 'The SMTP send failed.',
                            permanent: false,
                        })
                    )
                )

                return {
                    delivered: result.delivered,
                    statusCode: result.statusCode ?? null,
                    error: result.error ?? null,
                    permanent: result.delivered
                        ? false
                        : result.statusCode === 550 ||
                          result.statusCode === 551 ||
                          result.statusCode === 553,
                }
            })
        }
    }
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
}
