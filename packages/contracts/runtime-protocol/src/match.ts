import type { SseFrame } from './sse'
import type { VectorSseFrameExpect } from './vector-schema'

/** Recursive JSON subset match: objects allow extra keys; arrays are exact. */
export function matchesJsonSubset(expected: unknown, actual: unknown): boolean {
    if (Array.isArray(expected)) {
        if (!Array.isArray(actual) || actual.length !== expected.length) {
            return false
        }
        return expected.every((item, index) =>
            matchesJsonSubset(item, actual[index])
        )
    }
    if (expected !== null && typeof expected === 'object') {
        if (
            actual === null ||
            typeof actual !== 'object' ||
            Array.isArray(actual)
        ) {
            return false
        }
        const expectedObject = expected as Record<string, unknown>
        const actualObject = actual as Record<string, unknown>
        return Object.entries(expectedObject).every(
            ([key, value]) =>
                Object.prototype.hasOwnProperty.call(actualObject, key) &&
                matchesJsonSubset(value, actualObject[key])
        )
    }
    return Object.is(expected, actual)
}

/**
 * Header subset match. Names are lower-case already in vectors and are looked
 * up case-insensitively. A string matches exactly, or as a prefix when it ends
 * with `*` (the asterisk is not part of the prefix).
 */
export function matchesHeaders(
    expected: Readonly<Record<string, string>>,
    actual: Readonly<Record<string, string | string[] | undefined>>
):
    | { ok: true }
    | {
          ok: false
          header: string
          expected: string
          actual: string | undefined
      } {
    const lowerActual: Record<string, string | undefined> = {}
    for (const [name, value] of Object.entries(actual)) {
        lowerActual[name.toLowerCase()] = Array.isArray(value)
            ? value.join(', ')
            : value
    }
    for (const [rawName, expectedValue] of Object.entries(expected)) {
        const name = rawName.toLowerCase()
        const actualValue = lowerActual[name]
        if (actualValue === undefined) {
            return {
                ok: false,
                header: name,
                expected: expectedValue,
                actual: undefined,
            }
        }
        const matches = expectedValue.endsWith('*')
            ? actualValue.startsWith(expectedValue.slice(0, -1))
            : actualValue === expectedValue
        if (!matches) {
            return {
                ok: false,
                header: name,
                expected: expectedValue,
                actual: actualValue,
            }
        }
    }
    return { ok: true }
}

export function matchesSseFrames(
    expected: readonly VectorSseFrameExpect[],
    actual: readonly SseFrame[]
): { ok: true } | { ok: false; message: string } {
    if (expected.length !== actual.length) {
        return {
            ok: false,
            message: `expected ${String(expected.length)} SSE frame(s), got ${String(actual.length)}`,
        }
    }
    for (let index = 0; index < expected.length; index += 1) {
        const want = expected[index]
        const got = actual[index]
        if (want === undefined || got === undefined) continue
        if (want.event !== got.event) {
            return {
                ok: false,
                message: `SSE frame ${String(index)}: expected event ${JSON.stringify(want.event)}, got ${JSON.stringify(got.event)}`,
            }
        }
        if (want.id !== undefined && want.id !== got.id) {
            return {
                ok: false,
                message: `SSE frame ${String(index)}: expected id ${JSON.stringify(want.id)}, got ${JSON.stringify(got.id)}`,
            }
        }
        if (
            want.data !== undefined &&
            !matchesJsonSubset(want.data, got.data)
        ) {
            return {
                ok: false,
                message: `SSE frame ${String(index)}: data did not match (got ${got.rawData})`,
            }
        }
    }
    return { ok: true }
}
