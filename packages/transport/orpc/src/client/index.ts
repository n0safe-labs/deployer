/**
 * The client-side transport primitives every Deployer SDK shares: a bounded
 * `fetch`, guarded abort-signal combinators, credential redaction, and the
 * error-classification core.
 *
 * Error *classes* deliberately stay per-SDK — each client keeps its own kinds,
 * messages and retryable rules — while the reading of an upstream failure
 * (`classifyError`) and its helpers live here once.
 */
export * from './fetch-with-timeout'
export * from './redact'
export * from './normalize-error'
