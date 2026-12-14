/**
 * Carrying the trace across an async job boundary.
 *
 * A job runs after the request that scheduled it has answered, so the HTTP
 * context is gone. Storing the W3C headers on the payload is what makes the
 * job's work appear under the trace that created it instead of as an
 * unexplained root.
 *
 * A job with no stored traceparent is NOT broken: it starts a new trace. The
 * link is what is missing, not the work — losing a trace link must never lose
 * or delay a job.
 */

import {
    outboundTraceHeaders,
    runWithExtractedTrace,
} from '../propagation/propagation'

/**
 * The payload plus the active trace's W3C headers. Returns the original object
 * when no span is active, so enqueueing is free when tracing is off. The input
 * is never mutated.
 */
export function injectJobTraceContext<T extends Record<string, unknown>>(
    payload: T
): T {
    const headers = outboundTraceHeaders()
    const traceparent = headers.traceparent
    if (traceparent === undefined) return payload
    return {
        ...payload,
        traceparent,
        ...(headers.tracestate === undefined
            ? {}
            : { tracestate: headers.tracestate }),
    }
}

/**
 * Run a job under the trace its payload carries. A dropped or invalid
 * traceparent runs the job as a root rather than failing it.
 */
export function withJobTraceContext<T>(
    payload: Readonly<Record<string, unknown>>,
    run: () => Promise<T> | T
): Promise<T> {
    return runWithExtractedTrace(
        {
            traceparent: stringField(payload, 'traceparent'),
            tracestate: stringField(payload, 'tracestate'),
        },
        run
    )
}

function stringField(
    payload: Readonly<Record<string, unknown>>,
    key: string
): string | undefined {
    const value = payload[key]
    return typeof value === 'string' ? value : undefined
}
