/**
 * W3C trace context at the tier's request and job boundaries.
 *
 * The API is the contract, the SDK is the implementation: `propagation` writes
 * the headers the installed propagator knows, and `runInSpan` asks the
 * registered tracer provider for a span. Before `startTracing` starts a
 * provider neither exists, so every helper degrades honestly rather than
 * inventing ids: `activeTraceparent()` is null, `outboundTraceHeaders()` is a
 * copy of its input, and a job runs as the root of a new trace.
 *
 * A trace id from this module is therefore meaningful only where a provider is
 * running. A UI must render "no trace" instead of formatting an empty id.
 */

import {
    SpanStatusCode,
    context,
    isSpanContextValid,
    propagation,
    trace,
    type Attributes,
    type Span,
    type SpanContext,
} from '@opentelemetry/api'

/** The tracer name spans started by shared code are grouped under. */
const TRACER_NAME = 'deployer/shared'

/**
 * The `traceparent` of the span active right now, or null when there is no
 * valid active span (including a process with no tracer provider).
 */
export function activeTraceparent(): string | null {
    if (trace.getActiveSpan() === undefined) return null
    return outboundTraceHeaders().traceparent ?? null
}

/**
 * The caller's headers plus the active trace context, without mutating the
 * argument. With no active span the installed propagator writes nothing, so
 * the result is a plain copy.
 */
export function outboundTraceHeaders(
    headers: Readonly<Record<string, string>> = {}
): Record<string, string> {
    const carrier: Record<string, string> = { ...headers }
    propagation.inject(context.active(), carrier)
    return carrier
}

/**
 * The parent context a message/row carries, or null when there is none.
 *
 * A durable queue breaks the synchronous context by design. The stored carrier
 * is therefore used as a span LINK when the consumer resumes, not as a parent:
 * the publish is not the child of the request that enqueued it hours earlier.
 */
export function extractTraceContext(
    headers: Readonly<Record<string, string | undefined>> | undefined
): SpanContext | null {
    const extracted = propagation.extract(context.active(), headers ?? {})
    const parent = trace.getSpanContext(extracted)
    return parent !== undefined && isSpanContextValid(parent) ? parent : null
}

/**
 * Start a span linked to a stored context. The caller owns `end()`; with no
 * tracer provider this is the no-op span and `end()` is safe.
 */
export function startLinkedSpan(
    name: string,
    attributes: Attributes,
    parent: SpanContext | null
): Span {
    return trace.getTracer(TRACER_NAME).startSpan(name, {
        attributes,
        ...(parent === null ? {} : { links: [{ context: parent }] }),
    })
}

/**
 * Continue the trace an incoming request or message carries.
 *
 * A missing, invalid or foreign propagator header is not an error: the work
 * still runs, as the root of a new trace, because refusing a working request
 * over a header would be worse than losing one link in the graph.
 */
export function runWithExtractedTrace<T>(
    headers: Readonly<Record<string, string | undefined>> | undefined,
    fn: () => Promise<T> | T
): Promise<T> {
    const extracted = propagation.extract(context.active(), headers ?? {})
    const parent = trace.getSpanContext(extracted)
    const run = () => Promise.resolve().then(fn)
    if (parent === undefined || !isSpanContextValid(parent)) return run()
    return context.with(extracted, run)
}

/**
 * Run work as one named span: a child of the active context, marked OK on
 * success or ERROR (with the exception recorded) on failure, and always ended.
 *
 * With no tracer provider this is a no-op span around the same function; the
 * return value and the thrown error are unchanged, so instrumentation never
 * changes a request's outcome.
 */
export function runInSpan<T>(
    name: string,
    attributes: Attributes,
    fn: (span: Span) => Promise<T> | T
): Promise<T> {
    const tracer = trace.getTracer(TRACER_NAME)
    return tracer.startActiveSpan(name, { attributes }, async (span) => {
        try {
            const result = await fn(span)
            span.setStatus({ code: SpanStatusCode.OK })
            return result
        } catch (error) {
            span.recordException(error instanceof Error ? error : String(error))
            span.setStatus({
                code: SpanStatusCode.ERROR,
                message: errorMessage(error),
            })
            throw error
        } finally {
            span.end()
        }
    })
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
