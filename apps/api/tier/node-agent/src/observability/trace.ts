import { randomBytes } from 'node:crypto'

import { Context, Effect, Exit } from 'effect'

import { logger } from '@n0safe-labs/logger'

/**
 * Spans for the calls that cross a node boundary.
 *
 * ── WHY NOT `@opentelemetry/api` ─────────────────────────────────────────────
 * The agent ships no collector and no SDK: a hop is traced so two agents can be
 * correlated in the same log stream, and the wire format that makes that possible
 * is W3C `traceparent`. This module implements exactly that subset — ids, the
 * `traceparent` header in and out, and one finished-span record per operation —
 * with the field names an OTel exporter expects, so wiring a real exporter later
 * is a sink swap, not a rewrite.
 *
 * Cardinality is bounded at the type level: {@link SpanAttributes} is a closed
 * record. A peer id is not a label on a metric here; it is one attribute on one
 * span, and a span is a log line, not a time series.
 */

/** A trace id is 16 bytes, a span id 8: the widths `traceparent` fixes. */
const TRACE_ID_BYTES = 16
const SPAN_ID_BYTES = 8
const TRACEPARENT =
    /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/

/** The closed attribute set a hop span may carry. */
export type SpanAttributes = {
    readonly 'node.id'?: string
    readonly 'peer.node'?: string
    readonly 'hop.index'?: number
    readonly 'relay.max_hops'?: number
    readonly 'rpc.method'?: string
    readonly 'rpc.service'?: string
}

export type ActiveSpan = {
    readonly traceId: string
    readonly spanId: string
    readonly parentSpanId: string | null
    readonly sampled: boolean
}

/** A finished span, named as an OTel span reader expects to receive it. */
export type FinishedSpan = ActiveSpan & {
    readonly name: string
    readonly startedAt: number
    readonly durationMs: number
    readonly status: 'ok' | 'error'
    readonly attributes: SpanAttributes
}

/**
 * The current span, ambient for everything the effect starts.
 *
 * A `Context.Reference` with a null default, so a test (or a code path outside a
 * hop) needs no provider: `withSpan` mints a root trace when it finds no parent.
 */
export const CurrentSpan: Context.Reference<ActiveSpan | null> =
    Context.Reference<ActiveSpan | null>(
        'node-agent/observability/CurrentSpan',
        {
            defaultValue: () => null,
        }
    )

const hex = (bytes: number) => randomBytes(bytes).toString('hex')

/**
 * The span sink: one JSON line at debug level, like the rest of the agent's
 * decisions. Mutable so a spec captures spans without threading a service through
 * every relay signature; the only writer is a test.
 *
 * ponytail: a debug line stands in for an OTel exporter; swap `traceSink.current`
 * when a collector is part of the deployment, the records already carry its fields.
 */
export const traceSink: { current: (span: FinishedSpan) => void } = {
    current: (span) => {
        logger.scope('node-agent/trace').debug('span', { ...span })
    },
}

/** The ids in a `traceparent` header, or null when it is absent or malformed. */
export function parseTraceparent(
    header: string | readonly string[] | undefined
): ActiveSpan | null {
    const raw = typeof header === 'string' ? header : header?.[0]
    if (raw === undefined) return null
    const match = TRACEPARENT.exec(raw.trim().toLowerCase())
    if (match === null) return null
    const [, version, traceId, spanId, flags] = match
    // An all-zero trace id or span id is invalid per the spec: refuse it rather than build a trace on it.
    if (
        version === undefined ||
        traceId === undefined ||
        spanId === undefined ||
        flags === undefined ||
        /^0+$/.test(traceId) ||
        /^0+$/.test(spanId)
    ) {
        return null
    }
    return {
        traceId,
        spanId,
        parentSpanId: null,
        sampled: (Number.parseInt(flags, 16) & 1) === 1,
    }
}

/** The `traceparent` header that makes the next hop a child of `span`. */
export function formatTraceparent(span: ActiveSpan): string {
    return `00-${span.traceId}-${span.spanId}-${span.sampled ? '01' : '00'}`
}

/**
 * Continue the trace a caller started, from the headers it sent.
 *
 * A hop that receives no (or an invalid) `traceparent` starts its own trace: a
 * refusal here would drop a working call over a header.
 */
export const withIncomingTrace = <A, E, R>(
    headers: Readonly<Record<string, string | undefined>> | undefined,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> => {
    const parent = parseTraceparent(headers?.traceparent)
    return parent === null
        ? effect
        : effect.pipe(Effect.provideService(CurrentSpan, parent))
}

/**
 * Run `effect` as one span: a child of the ambient span, or the root of a new
 * trace. The span is emitted whether the effect succeeds or fails, so a hop that
 * timed out is as visible as one that answered.
 */
export const withSpan = <A, E, R>(
    name: string,
    attributes: SpanAttributes,
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
        const parent = yield* CurrentSpan
        const active: ActiveSpan = {
            traceId: parent?.traceId ?? hex(TRACE_ID_BYTES),
            spanId: hex(SPAN_ID_BYTES),
            parentSpanId: parent?.spanId ?? null,
            sampled: parent?.sampled ?? true,
        }
        const startedAt = Date.now()
        const emit = (exit: Exit.Exit<A, E>) =>
            Effect.sync(() => {
                traceSink.current({
                    ...active,
                    name,
                    startedAt,
                    durationMs: Date.now() - startedAt,
                    status: Exit.isSuccess(exit) ? 'ok' : 'error',
                    attributes,
                })
            })
        return yield* effect.pipe(
            Effect.provideService(CurrentSpan, active),
            Effect.onExit(emit)
        )
    })

/** The caller's headers plus the `traceparent` of the ambient span, so the next hop joins this trace. */
export const traceHeaders = (
    headers: Readonly<Record<string, string>> | undefined
): Effect.Effect<Readonly<Record<string, string>>> =>
    Effect.map(CurrentSpan, (span) =>
        span === null
            ? (headers ?? {})
            : { ...headers, traceparent: formatTraceparent(span) }
    )
