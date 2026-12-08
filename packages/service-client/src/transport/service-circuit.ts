/**
 * A per-source circuit breaker for degraded reads.
 *
 * ── WHY THE BREAKER IS KEYED BY NAME ────────────────────────────────────────
 * One screen reads several sources; a single wedged runtime must not spend the read
 * budget of the other three on every request. State therefore lives per source NAME
 * (`analytics`, `runtime`, …), so opening the breaker for one dependency leaves the
 * rest of the screen's sources callable.
 *
 * ── WHY ONLY TRANSPORT FAILURES MAY TRIP IT ─────────────────────────────────
 * A validation, not-found or forbidden answer proves the source is ALIVE: it read the
 * request and answered. Counting those would open the breaker for a dependency that is
 * merely refusing one call, turning a user error into an outage. The caller decides
 * which failures are transport failures; this class only counts what it is told.
 *
 * ── WHY HALF-OPEN IS A SINGLE PROBE ─────────────────────────────────────────
 * Once `cooldownMs` has passed, one call is allowed through. A success closes the
 * breaker; a failure restarts the cooldown. This is the only way a recovered source
 * heals without a manual reset, and it bounds the load a recovering source receives.
 *
 * Pure and framework-free: no Effect dependency, and the clock is injectable so a
 * test can advance the cooldown instead of sleeping through it.
 */

export type SourceCircuitDecision =
    | { readonly allowed: true }
    | { readonly allowed: false; readonly retryInMs: number }

export type SourceCircuitOptions = {
    /** Consecutive transport failures that open the breaker. Defaults to 3. */
    readonly failureThreshold?: number
    /** How long the breaker stays open before a probe is allowed. Defaults to 15 s. */
    readonly cooldownMs?: number
    /** The clock, injected so tests need not wait. Defaults to `Date.now`. */
    readonly now?: () => number
}

/** Three consecutive timeouts is already a dead dependency, not a slow request. */
export const DEFAULT_CIRCUIT_FAILURE_THRESHOLD = 3
/** Long enough for a restarting replica, short enough that a screen recovers on its own. */
export const DEFAULT_CIRCUIT_COOLDOWN_MS = 15_000

type CircuitState = {
    failures: number
    /** `null` while closed; the opening time while open (or probing). */
    openedAt: number | null
}

export class SourceCircuit {
    private readonly failureThreshold: number
    private readonly cooldownMs: number
    private readonly now: () => number
    private readonly states = new Map<string, CircuitState>()

    public constructor(options: SourceCircuitOptions = {}) {
        this.failureThreshold = Math.max(
            1,
            options.failureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD
        )
        this.cooldownMs = Math.max(
            0,
            options.cooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS
        )
        this.now = options.now ?? Date.now
    }

    /**
     * Whether a read of `name` may run now.
     *
     * While open, `retryInMs` is the remaining cooldown so the caller can say WHEN the
     * source will be tried again. When the cooldown has elapsed the call is let through:
     * that call is the half-open probe.
     */
    public allow(name: string): SourceCircuitDecision {
        const state = this.states.get(name)
        if (state?.openedAt == null) {
            return { allowed: true }
        }

        const elapsed = this.now() - state.openedAt
        if (elapsed >= this.cooldownMs) {
            return { allowed: true }
        }

        return {
            allowed: false,
            retryInMs: Math.max(0, this.cooldownMs - elapsed),
        }
    }

    /** A source that answered has healed: clear its history and close the breaker. */
    public recordSuccess(name: string): void {
        this.states.delete(name)
    }

    /** Count one transport failure, opening (or re-opening) the breaker at the threshold. */
    public recordFailure(name: string): void {
        const state = this.states.get(name) ?? { failures: 0, openedAt: null }
        state.failures += 1

        if (state.openedAt !== null) {
            // A failed probe restarts the cooldown instead of letting the next request
            // immediately probe a still-dead source.
            state.openedAt = this.now()
        } else if (state.failures >= this.failureThreshold) {
            state.openedAt = this.now()
        }

        this.states.set(name, state)
    }

    /** Forget one source's state, or every source's, so a test starts closed. */
    public reset(name?: string): void {
        if (name === undefined) this.states.clear()
        else this.states.delete(name)
    }
}
