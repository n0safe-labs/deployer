/**
 * Deterministic fake clock for new specs.
 *
 * Do not read the wall clock (`Date.now()`, `new Date()` with no argument) in
 * new specs: create a clock per test and advance it explicitly. The clock starts
 * at a fixed instant so timestamps, IDs, and snapshots stay reproducible.
 */
export interface TestClock {
    /** Current instant as a fresh Date copy. */
    now(): Date
    /** Current instant as epoch milliseconds. */
    nowMs(): number
    /** Current instant as an ISO-8601 string. */
    iso(): string
    /** Move forward by a non-negative finite safe integer of milliseconds. */
    advance(ms: number): Date
    /** Jump to a specific instant. */
    set(value: Date | string | number): Date
    /** Return to the initial instant. */
    reset(): Date
}

const DEFAULT_START_MS = Date.parse('2026-01-01T00:00:00.000Z')

function toEpochMs(value: Date | string | number): number {
    let ms: number
    if (value instanceof Date) {
        ms = value.getTime()
    } else if (typeof value === 'number') {
        if (!Number.isSafeInteger(value)) {
            throw new RangeError(
                'TestClock: numeric instants must be finite safe integers'
            )
        }
        ms = value
    } else {
        ms = Date.parse(value)
    }
    if (!Number.isFinite(ms)) {
        throw new RangeError('TestClock: invalid date value')
    }
    return ms
}

export function createTestClock(
    start: Date | string | number = DEFAULT_START_MS
): TestClock {
    const initial = toEpochMs(start)
    let current = initial
    const snapshot = (): Date => new Date(current)

    return {
        now: snapshot,
        nowMs: () => current,
        iso: () => new Date(current).toISOString(),
        advance(ms) {
            if (!Number.isSafeInteger(ms) || ms < 0) {
                throw new RangeError(
                    'TestClock.advance: ms must be a non-negative finite safe integer'
                )
            }
            const next = current + ms
            if (
                !Number.isSafeInteger(next) ||
                Number.isNaN(new Date(next).getTime())
            ) {
                throw new RangeError(
                    'TestClock.advance: resulting instant is out of range'
                )
            }
            current = next
            return snapshot()
        },
        set(value) {
            const next = toEpochMs(value)
            current = next
            return snapshot()
        },
        reset() {
            current = initial
            return snapshot()
        },
    }
}
