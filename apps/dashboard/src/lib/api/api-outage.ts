/**
 * Outage detection for the browser's API reads.
 *
 * A single failed query is normal (a deploy restart, a flaky read). Two gateway failures
 * close together mean the API itself is not answering, and the tab should stop retrying
 * route after route and show the recovery page instead. The tracker is pure so the window
 * can be tested with an injected clock.
 */

export const OUTAGE_WINDOW_MS = 20_000
export const OUTAGE_FAILURE_THRESHOLD = 2

export type GatewayStatus = 502 | 503 | 504

function isGatewayStatus(status: number): status is GatewayStatus {
    return status === 502 || status === 503 || status === 504
}

/**
 * The gateway status carried by an ORPC/TanStack error, in any of the shapes it arrives:
 * a top-level `status` or a nested `data.status` (numeric or numeric string).
 */
export function gatewayStatusOf(error: unknown): GatewayStatus | undefined {
    if (typeof error !== 'object' || error === null) return undefined
    const { status, data } = error as {
        status?: unknown
        data?: { status?: unknown } | null
    }
    const nested =
        typeof data === 'object' && data !== null ? data.status : undefined
    const candidate = status ?? nested
    const numeric =
        typeof candidate === 'string' ? Number(candidate) : candidate
    return typeof numeric === 'number' && isGatewayStatus(numeric)
        ? numeric
        : undefined
}

/**
 * Counts 502/503/504 answers inside a sliding window.
 *
 * `record` returns true once the same outage has produced at least two failures. The
 * caller navigates once; further calls keep returning true until the window empties.
 */
export class OutageTracker {
    private readonly failures: number[] = []

    constructor(
        private readonly now: () => number = Date.now,
        private readonly windowMs: number = OUTAGE_WINDOW_MS,
        private readonly threshold: number = OUTAGE_FAILURE_THRESHOLD
    ) {}

    /** Record one gateway failure; true when the window now holds an outage. */
    record(status: number): boolean {
        if (!isGatewayStatus(status)) return false
        const at = this.now()
        for (;;) {
            const oldest = this.failures[0]
            if (oldest === undefined || at - oldest < this.windowMs) break
            this.failures.shift()
        }
        this.failures.push(at)
        return this.failures.length >= this.threshold
    }

    /** Forget the current run, e.g. after a successful probe. */
    reset(): void {
        this.failures.length = 0
    }
}
