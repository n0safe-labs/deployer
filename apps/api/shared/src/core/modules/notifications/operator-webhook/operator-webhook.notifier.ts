import { Context } from 'effect'

import { signWebhookPayload } from '../channels/adapters/adapters'

/**
 * The platform-wide operator chat relay (`DEPLOYER_NOTIFY_WEBHOOK_URL`).
 *
 * ── WHY THIS EXISTS BESIDE THE CHANNEL STORE ────────────────────────────────
 * The channel store (`NotificationDispatcher`) delivers to channels an operator
 * configured in a project's settings. This notifier is the platform's own relay: one
 * env-configured URL, the same one every node reads, meant to answer "deploy failed"
 * in the operator's chat even when no project channel was ever created. It reuses the
 * same HMAC scheme (`x-deployer-signature: sha256=<timestamp>.<body>`) as the
 * `webhook` channel adapter so a receiver needs one verification path.
 *
 * ── FAILURE IS ALWAYS SILENT TO THE CALLER ──────────────────────────────────
 * A deployment that succeeded must not be reported as failed because the chat relay
 * was down. The caller fire-and-forgets; `notify` resolves, never rejects. The warning
 * names the target HOST only: the URL may carry a token in its path and the payload may
 * carry service names, and neither belongs in the logs.
 */

export const OPERATOR_WEBHOOK_TIMEOUT_MS = 5_000

/** The events an operator chat hears about. Schedule success is not an incident. */
export type OperatorNotice =
    | {
          readonly event: 'deployment.succeeded' | 'deployment.failed'
          readonly serviceId: string
          readonly environment: string
          readonly deploymentId: string
          readonly status: 'success' | 'failed'
          readonly message: string
          readonly url?: string
      }
    | {
          readonly event: 'schedule.failed'
          readonly serviceId: string
          readonly environment: string
          readonly scheduleId: string
          readonly status: 'failed'
          readonly message: string
          readonly url?: string
      }

export type OperatorWebhookNotifierShape = {
    /** Best-effort delivery. Resolves after the attempt; never rejects. */
    readonly notify: (notice: OperatorNotice) => Promise<void>
}

export type NotifierFetch = (
    url: string,
    init: RequestInit
) => Promise<Response>

export type OperatorWebhookNotifierDeps = {
    /** Injectable so a spec records the call instead of using the network. */
    readonly fetch?: NotifierFetch
    readonly now?: () => Date
    /** Injectable warning sink; production writes to the console. */
    readonly warn?: (message: string) => void
}

const hostOf = (url: string): string => {
    try {
        return new URL(url).host
    } catch {
        return 'invalid-url'
    }
}

export class OperatorWebhookNotifier extends Context.Service<
    OperatorWebhookNotifier,
    OperatorWebhookNotifierShape
>()('shared/OperatorWebhookNotifier') {
    static readonly live = class OperatorWebhookNotifierImpl implements OperatorWebhookNotifierShape {
        /** Per-process replay guard, bounded: the outbox and the queue may repeat a terminal write. */
        private readonly delivered = new Set<string>()
        private readonly warn: (message: string) => void
        private readonly fetchImpl: NotifierFetch
        private readonly now: () => Date

        constructor(
            /** `null`/empty means disabled: the notifier is a no-op, like every absent integration. */
            private readonly url: string | null,
            private readonly secret: string | null = null,
            deps: OperatorWebhookNotifierDeps = {}
        ) {
            this.warn =
                deps.warn ??
                ((message) => {
                    console.warn(message)
                })
            this.fetchImpl = deps.fetch ?? ((input, init) => fetch(input, init))
            this.now = deps.now ?? (() => new Date())
        }

        private remember(key: string): boolean {
            if (this.delivered.has(key)) return false
            if (this.delivered.size >= 1024) {
                const oldest = this.delivered.values().next()
                if (!oldest.done) this.delivered.delete(oldest.value)
            }
            this.delivered.add(key)
            return true
        }

        private async post(
            body: string,
            headers: Record<string, string>
        ): Promise<boolean> {
            for (let attempt = 0; attempt <= 1; attempt += 1) {
                try {
                    const response = await this.fetchImpl(this.url ?? '', {
                        method: 'POST',
                        headers,
                        body,
                        // A redirect is a second, unvalidated destination; refuse it.
                        redirect: 'manual',
                        signal: AbortSignal.timeout(
                            OPERATOR_WEBHOOK_TIMEOUT_MS
                        ),
                    })
                    // Only the status matters; never buffer what the receiver returns.
                    await response.body?.cancel().catch(() => undefined)
                    if (response.status >= 200 && response.status < 300)
                        return true
                    // Exactly one retry, and only for a server-side failure: a 4xx or a
                    // network error will answer the same way the second time.
                    if (response.status >= 500 && attempt === 0) continue
                    return false
                } catch {
                    return false
                }
            }
            return false
        }

        async notify(notice: OperatorNotice): Promise<void> {
            if (this.url === null || this.url.trim() === '') return

            try {
                const id =
                    notice.event === 'schedule.failed'
                        ? notice.scheduleId
                        : notice.deploymentId
                if (!this.remember(`${notice.event}:${id}`)) return

                const payload = {
                    event: notice.event,
                    serviceId: notice.serviceId,
                    environment: notice.environment,
                    ...(notice.event === 'schedule.failed'
                        ? { scheduleId: notice.scheduleId }
                        : { deploymentId: notice.deploymentId }),
                    status: notice.status,
                    message: notice.message,
                    ...(notice.url === undefined ? {} : { url: notice.url }),
                }
                const body = JSON.stringify(payload)
                const timestamp = this.now().toISOString()
                const headers: Record<string, string> = {
                    'content-type': 'application/json',
                    'user-agent': 'deployer-notifications/1',
                    'x-deployer-event': notice.event,
                    'x-deployer-timestamp': timestamp,
                }
                if (this.secret !== null && this.secret !== '') {
                    headers['x-deployer-signature'] =
                        `sha256=${signWebhookPayload(
                            this.secret,
                            timestamp,
                            body
                        )}`
                }

                const delivered = await this.post(body, headers)
                if (!delivered)
                    this.warn(
                        `Operator notification webhook to ${hostOf(this.url)} failed (not retried)`
                    )
            } catch {
                // Nothing here is allowed to escape: the caller already committed its row.
                this.warn(
                    `Operator notification webhook to ${hostOf(this.url)} failed (not retried)`
                )
            }
        }
    }
}
