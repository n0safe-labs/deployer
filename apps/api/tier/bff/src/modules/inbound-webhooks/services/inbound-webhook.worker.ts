import { Context, Effect, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    InboundWebhooksService,
    type InboundWebhookRequirements,
} from './inbound-webhooks.service'

export const INBOUND_WEBHOOK_WORKER_INTERVAL_ENV =
    'INBOUND_WEBHOOK_WORKER_INTERVAL_MS'
export const INBOUND_WEBHOOK_WORKER_INTERVAL_DEFAULT_MS = 30_000
export const INBOUND_WEBHOOK_WORKER_INTERVAL_MIN_MS = 1_000

export function readInboundWebhookWorkerIntervalMs(
    env: Readonly<Record<string, string | undefined>> = process.env
): number {
    const raw = env[INBOUND_WEBHOOK_WORKER_INTERVAL_ENV]
    if (raw === undefined) return INBOUND_WEBHOOK_WORKER_INTERVAL_DEFAULT_MS
    const value = Number(raw.trim())
    if (!Number.isSafeInteger(value) || value <= 0) {
        return INBOUND_WEBHOOK_WORKER_INTERVAL_DEFAULT_MS
    }
    return Math.max(value, INBOUND_WEBHOOK_WORKER_INTERVAL_MIN_MS)
}

export type InboundWebhookWorkerOptions = {
    readonly intervalMs?: number
}

export type InboundWebhookWorkerRequirements =
    InboundWebhooksService | InboundWebhookRequirements

export type InboundWebhookWorkerShape =
    ServiceLifecycleShape<InboundWebhookWorkerRequirements> & {
        readonly tick: () => Effect.Effect<
            { readonly processed: number },
            unknown,
            InboundWebhookWorkerRequirements
        >
    }

/**
 * Background recovery/retry loop for persisted `received` inbound webhook
 * events. Inline intake normally settles a row immediately; if the process
 * crashes or loses the lease, this bounded tick claims due rows (conditional
 * lease update) and settles them through the same processing path. No client
 * polling is involved.
 */
export class InboundWebhookWorker extends Context.Service<
    InboundWebhookWorker,
    InboundWebhookWorkerShape
>()('bff/InboundWebhookWorker') {
    static readonly live = class InboundWebhookWorkerImpl implements InboundWebhookWorkerShape {
        constructor(
            private readonly options: InboundWebhookWorkerOptions = {}
        ) {}

        private intervalMs(): number {
            return (
                this.options.intervalMs ?? readInboundWebhookWorkerIntervalMs()
            )
        }

        tick(): ReturnType<InboundWebhookWorkerShape['tick']> {
            return Effect.gen(function* () {
                const service = yield* InboundWebhooksService
                return yield* service.processPending()
            })
        }

        run(): Effect.Effect<void, never, InboundWebhookWorkerRequirements> {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Inbound webhook worker tick failed: ${String(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }
    }
}
