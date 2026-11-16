/**
 * Contracts for the handover phase.
 *
 * Kept in their own file so the phase's vocabulary is readable in one place —
 * what a probe reports, and what the whole handover reports — rather than spread
 * across the services that produce them.
 */

/**
 * One readiness probe against the full API.
 *
 * `ready: false` is DATA, not an error: the API answering 503 while it
 * provisions is the expected state for most of onboarding. A discriminated
 * result (rather than a boolean plus an optional reason) means the reason is
 * always available on the failure branch instead of being a second lookup.
 */
export type ApiProbeResult =
    { ready: true; reason: string } | { ready: false; reason: string }

/**
 * How the handover finished.
 *
 * The `failed` branch carries no partial state on purpose: the plan requires
 * that a failed handover leaves the platform RETRYABLE (setup does not exit, the
 * stream stays open, the wizard offers a retry), so the only thing a consumer
 * needs is the reason to show. Anything already accomplished — the cluster, the
 * provisioned database — is idempotent and is re-converged by the next attempt.
 */
export type HandoverResult =
    { ok: true; apiBackend: string } | { ok: false; reason: string }
