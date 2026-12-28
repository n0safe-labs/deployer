import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Stream } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import type { HealthRegistryShape } from './health-registry.service'
import type { HealthSnapshot } from './types'

/** What the subscriber may publish; structural so the health package does not depend on the outbox's class. */
export type HealthEventPublisher = {
    readonly enqueue: (input: {
        readonly topic: string
        readonly payload: Record<string, unknown>
    }) => Effect.Effect<void, unknown>
}

export type HealthTransitionSubscriberShape = Pick<ServiceLifecycleShape, 'run'>

/** Small, safe diagnostic fields copied from an indicator's detail into transition logs/events. */
const SAFE_DETAIL_KEYS = [
    'threshold',
    'heapRatio',
    'consecutiveOverThreshold',
    'heapUsedMb',
    'heapTotalMb',
    'rssMb',
    'containerLimitMb',
    'containerRatio',
    'freeRatio',
    'freeGb',
    'totalGb',
    'applied',
    'expected',
    'latest',
    'version',
    'cause',
    'hint',
    'path',
    'latencyMs',
] as const

const MAX_MESSAGE_LENGTH = 240
const MAX_DETAIL_VALUE_LENGTH = 80
const MAX_DETAIL_KEYS = 12
const MAX_NAME_LENGTH = 64

export type SafeHealthDetailValue = string | number | boolean

export type HealthTransitionIndicator = {
    readonly name: string
    readonly status: 'up' | 'down'
    readonly message?: string
    readonly detail?: Record<string, SafeHealthDetailValue>
}

function truncate(value: string, maxLength: number): string {
    return value.length <= maxLength
        ? value
        : `${value.slice(0, maxLength - 1)}…`
}

/** Keep one readable line and strip credentials from free-form text before logging/publishing. */
export function sanitizeHealthMessage(raw: string): string {
    const normalized = raw
        .replace(/\s+/g, ' ')
        .replace(
            /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^\s/@]+(?::[^\s/@]*)?@)/g,
            '$1***@'
        )
        .replace(
            /\b(password|passwd|secret|token|apikey|api_key)=([^\s&]+)/gi,
            '$1=***'
        )
        .trim()
    return truncate(normalized, MAX_MESSAGE_LENGTH)
}

/** Whitelist small primitive metrics only; unknown/secret/object fields never leave the indicator. */
export function sanitizeIndicatorDetail(
    detail: Record<string, unknown> | undefined
): Record<string, SafeHealthDetailValue> | undefined {
    if (detail === undefined) return undefined
    const safe: Record<string, SafeHealthDetailValue> = {}
    let count = 0
    for (const key of SAFE_DETAIL_KEYS) {
        if (count >= MAX_DETAIL_KEYS) break
        if (!Object.prototype.hasOwnProperty.call(detail, key)) continue
        const value = detail[key]
        if (typeof value === 'number') {
            if (!Number.isFinite(value)) continue
            safe[key] = value
        } else if (typeof value === 'boolean') {
            safe[key] = value
        } else if (typeof value === 'string') {
            const bounded = truncate(
                sanitizeHealthMessage(value),
                MAX_DETAIL_VALUE_LENGTH
            )
            if (bounded.length === 0) continue
            safe[key] = bounded
        } else {
            continue
        }
        count += 1
    }
    return count === 0 ? undefined : safe
}

/** Build the bounded indicator list shared by the log line and the outbox payload. */
export function toHealthEventIndicators(
    indicators: HealthSnapshot['indicators']
): HealthTransitionIndicator[] {
    return indicators.map((indicator) => {
        const name = truncate(
            indicator.name.replace(/\s+/g, ' ').trim(),
            MAX_NAME_LENGTH
        )
        const message =
            indicator.message === undefined
                ? undefined
                : sanitizeHealthMessage(indicator.message)
        const detail = sanitizeIndicatorDetail(indicator.detail)
        return {
            name,
            status: indicator.status,
            ...(message === undefined || message.length === 0
                ? {}
                : { message }),
            ...(detail === undefined ? {} : { detail }),
        }
    })
}

/**
 * One readable transition line. Up transitions keep the long-standing
 * `svc platform.health.up (all indicators up)` shape; down transitions append
 * each failing indicator's bounded message and selected metrics.
 */
export function formatHealthTransition(input: {
    readonly serviceName: string
    readonly eventType: string
    readonly indicators: readonly HealthTransitionIndicator[]
}): string {
    const down = input.indicators.filter(
        (indicator) => indicator.status !== 'up'
    )
    if (down.length === 0) {
        return `${input.serviceName} ${input.eventType} (all indicators up)`
    }
    const summary = down
        .map((indicator) => {
            const metrics =
                indicator.detail === undefined
                    ? ''
                    : ` [${Object.entries(indicator.detail)
                          .map(([key, value]) => `${key}=${String(value)}`)
                          .join(', ')}]`
            const message =
                indicator.message === undefined
                    ? ''
                    : `: ${indicator.message}`
            return `${indicator.name}${message}${metrics}`
        })
        .join('; ')
    const names = down.map((indicator) => indicator.name).join(', ')
    return `${input.serviceName} ${input.eventType} (${names}) — ${summary}`
}

/**
 * The `changes` consumer: turns a health transition into a log line and one outbox event.
 *
 * ── WHY A SUBSCRIBER AND NOT THE SSE CONTROLLER ─────────────────────────────
 * `registry.changes` is lazy: nothing happens unless someone reads it, and the only reader was the
 * SSE endpoint. A dependency could go down while nobody was watching and no record existed. This
 * subscribes at boot, so a transition is always logged and always offered to the bus.
 *
 * ── PUBLISHING IS BEST-EFFORT ───────────────────────────────────────────────
 * A logging or database failure must not kill the subscriber (the next transition would be lost).
 * `run` catches every cause and keeps reading.
 */
export class HealthTransitionSubscriber extends Context.Service<
    HealthTransitionSubscriber,
    HealthTransitionSubscriberShape
>()('shared/HealthTransitionSubscriber') {
    static readonly live = class HealthTransitionSubscriberImpl implements HealthTransitionSubscriberShape {
        constructor(
            private readonly registry: Pick<HealthRegistryShape, 'changes'>,
            private readonly publisher: HealthEventPublisher | null,
            private readonly serviceName: string = process.env.SERVICE_NAME ??
                process.env.OTEL_SERVICE_NAME ??
                'unknown-service',
            private readonly now: () => Date = () => new Date()
        ) {}

        run(): Effect.Effect<void> {
            return Stream.runForEach(this.registry.changes, (snapshot) =>
                this.publish(snapshot).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `health transition sink failed: ${Cause.pretty(cause)}`
                        )
                    )
                )
            )
        }

        private publish(snapshot: HealthSnapshot): Effect.Effect<void> {
            // This snapshot is the PROCESS's own dependency health, not a deployed project
            // service. `service.down` belongs to fleet's probe; reusing it made the tier's
            // own memory/disk transitions appear in the /projects attention inbox.
            const eventType =
                snapshot.status === 'up'
                    ? 'platform.health.up'
                    : 'platform.health.down'
            const indicators = toHealthEventIndicators(snapshot.indicators)
            const message = formatHealthTransition({
                serviceName: this.serviceName,
                eventType,
                indicators,
            })

            return Effect.gen({ self: this }, function* () {
                yield* snapshot.status === 'up'
                    ? Effect.logInfo(message)
                    : Effect.logWarning(message)

                if (this.publisher === null) return

                const envelope = {
                    eventId: randomUUID(),
                    aggregateType: 'service',
                    aggregateId: this.serviceName,
                    eventType,
                    version: '1',
                    occurredAt: this.now().toISOString(),
                    payload: {
                        service: this.serviceName,
                        status: snapshot.status,
                        indicators,
                    },
                }
                yield* this.publisher
                    .enqueue({
                        topic: eventType,
                        payload: envelope,
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `health event publish failed: ${Cause.pretty(cause)}`
                            )
                        )
                    )
            })
        }
    }
}
