import { Context, Effect } from 'effect'

import { signWebhookPayload } from '@deployer/shared/core/modules/notifications/channels/adapters/adapters'

/**
 * The operator alert relay for scheduled secret rotation.
 *
 * ── WHY THIS IS NOT `OperatorWebhookNotifier` ──────────────────────────────
 * That relay's notice union is deployment/schedule events, and its payload is
 * consumed by the same dashboard cards. A rotation failure is a platform
 * configuration incident with different fields and a different event name; it
 * reuses the SAME transport contract instead: one env-configured URL, the same
 * `x-deployer-signature: sha256=<timestamp>.<body>` HMAC, a 5 s timeout, one
 * retry for a 5xx, and a warning that names the target host only.
 *
 * ── WHAT IT NEVER CARRIES ─────────────────────────────────────────────────
 * A policy name, kind, target ids and a bounded reason. Never a credential, a
 * resolved value, a password or a key. The run row keeps the same detail.
 *
 * ── ONCE PER TRANSITION ───────────────────────────────────────────────────
 * The caller supplies a `dedupeKey` (a run id for a failure, the last success
 * instant for a stale transition). A bounded in-process set keeps a repeated
 * transition from spamming the chat when a replica re-reads the same state.
 */

export const SECRET_ROTATION_WEBHOOK_TIMEOUT_MS = 5_000

export type SecretRotationNotice =
    | {
          readonly event: 'secret-rotation.failed'
          readonly policyId: string
          readonly policyName: string
          readonly targetKind: string
          readonly attempt: number
          readonly message: string
          readonly dedupeKey: string
      }
    | {
          readonly event: 'secret-rotation.unsupported'
          readonly policyId: string
          readonly policyName: string
          readonly targetKind: string
          readonly message: string
          readonly dedupeKey: string
      }
    | {
          /**
           * The scheduler lease or a policy's lease is stale. `policyId` is null
           * for a scheduler-wide transition.
           */
          readonly event: 'secret-rotation.stale'
          readonly policyId: string | null
          readonly policyName: string | null
          readonly targetKind: string | null
          readonly message: string
          readonly dedupeKey: string
      }
    | {
          readonly event: 'secret-rotation.recovered'
          readonly policyId: string | null
          readonly policyName: string | null
          readonly targetKind: string | null
          readonly message: string
          readonly dedupeKey: string
      }

export type SecretRotationNotifierShape = {
    /** Best-effort delivery. `false` means disabled or not delivered; it never rejects. */
    readonly notify: (notice: SecretRotationNotice) => Effect.Effect<boolean>
}

export type SecretRotationNotifierFetch = (
    url: string,
    init: RequestInit
) => Promise<Response>

export type SecretRotationNotifierDeps = {
    readonly fetch?: SecretRotationNotifierFetch
    readonly now?: () => Date
    readonly warn?: (message: string) => void
}

const hostOf = (url: string): string => {
    try {
        return new URL(url).host
    } catch {
        return 'invalid-url'
    }
}

export class SecretRotationNotifier extends Context.Service<
    SecretRotationNotifier,
    SecretRotationNotifierShape
>()('runtime/SecretRotationNotifier') {
    static readonly live = class SecretRotationNotifierImpl implements SecretRotationNotifierShape {
        private readonly delivered = new Set<string>()
        private readonly warn: (message: string) => void
        private readonly fetchImpl: SecretRotationNotifierFetch
        private readonly now: () => Date

        constructor(
            /** `null`/empty means disabled: the notifier is a no-op, like every absent integration. */
            private readonly url: string | null,
            private readonly secret: string | null = null,
            deps: SecretRotationNotifierDeps = {}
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
                            SECRET_ROTATION_WEBHOOK_TIMEOUT_MS
                        ),
                    })
                    await response.body?.cancel().catch(() => undefined)
                    if (response.status >= 200 && response.status < 300) {
                        return true
                    }
                    if (response.status >= 500 && attempt === 0) continue
                    return false
                } catch {
                    return false
                }
            }
            return false
        }

        notify(
            notice: SecretRotationNotice
        ): ReturnType<SecretRotationNotifierShape['notify']> {
            return Effect.gen({ self: this }, function* () {
                if (this.url === null || this.url.trim() === '') return false
                if (!this.remember(`${notice.event}:${notice.dedupeKey}`)) {
                    return true
                }

                const payload = {
                    event: notice.event,
                    policyId: notice.policyId,
                    policyName: notice.policyName,
                    targetKind: notice.targetKind,
                    ...(notice.event === 'secret-rotation.failed'
                        ? { attempt: notice.attempt }
                        : {}),
                    message: notice.message,
                }
                const body = JSON.stringify(payload)
                const timestamp = this.now().toISOString()
                const headers: Record<string, string> = {
                    'content-type': 'application/json',
                    'user-agent': 'deployer-secret-rotation/1',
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

                const delivered = yield* Effect.promise(() =>
                    this.post(body, headers)
                )
                if (!delivered) {
                    this.warn(
                        `Secret-rotation alert to ${hostOf(this.url)} failed (not retried)`
                    )
                }
                return delivered
            })
        }
    }
}
