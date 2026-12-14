/**
 * Tracing and trace-context helpers shared by every tier.
 *
 * The modules stay individually importable (a service that only needs
 * `runInSpan` should not load the SDK bootstrap), so this barrel exposes the
 * public functions and the two result types, not internals.
 */

export {
    injectJobTraceContext,
    withJobTraceContext,
} from './job-context/job-context'

export {
    activeTraceparent,
    extractTraceContext,
    outboundTraceHeaders,
    runInSpan,
    runWithExtractedTrace,
    startLinkedSpan,
} from './propagation/propagation'

export {
    DEFAULT_SAMPLING_RATIO,
    DEFAULT_SAMPLING_STRATEGY,
    resolveSampling,
} from './sampling/sampling'
export type { SamplingResolution, SamplingStrategy } from './sampling/sampling'

export { shutdownTracing, startTracing } from './tracing'
export type { TracingStartReason, TracingStartResult } from './tracing'
