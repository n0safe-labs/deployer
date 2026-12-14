import type { Json } from '../ids'

/** A value that is not present at all, distinct from `null` (which is a value). */
export const ABSENT = Symbol('capabilities/absent')

export type MaybeValue = Json | typeof ABSENT

/**
 * Structural equality for JSON values. Key order does not matter; `undefined` is not a value.
 *
 * The same rule is used by settings enforcement, the impact engine and the registry evaluator;
 * three separate `JSON.stringify` comparisons is how a value becomes "equal" on one screen and
 * "changed" on another.
 */
export function sameValue(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (typeof a !== typeof b || a === null || b === null) return false
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
            return false
        return a.every((item, index) => sameValue(item, b[index]))
    }
    if (typeof a === 'object') {
        const left = a as Record<string, unknown>
        const right = b as Record<string, unknown>
        const leftKeys = Object.keys(left)
        if (leftKeys.length !== Object.keys(right).length) return false
        return leftKeys.every(
            (key) =>
                Object.prototype.hasOwnProperty.call(right, key) &&
                sameValue(left[key], right[key])
        )
    }
    return false
}

/**
 * Canonical JSON: sorted keys, no `undefined` properties.
 *
 * This is the hash input. It is deliberately NOT `JSON.stringify`: two objects built by different
 * code paths must serialise identically, or a no-op save produces a new impact hash. The encoding
 * lives in `@deployer/shared-utils` (re-exported here so `./json` keeps its API); it formats
 * numbers with `JSON.stringify` rather than the `toPrecision(15)` re-rounding this copy used to
 * do, and a top-level `undefined` now throws instead of encoding as `'null'`.
 */
export { canonicalJson } from '@deployer/shared-utils/canonical-json'

/**
 * Whether `next` still contains everything `inherited` set: a lower level may add, never remove.
 * Compared by value, not reference — `Array.includes` made an enforced list of rows uneditable.
 */
export function containsSettingValue(
    inherited: unknown,
    next: unknown
): boolean {
    if (Array.isArray(inherited)) {
        return (
            Array.isArray(next) &&
            inherited.every((item) =>
                next.some((candidate) => sameValue(item, candidate))
            )
        )
    }
    if (typeof inherited === 'object' && inherited !== null) {
        if (typeof next !== 'object' || next === null || Array.isArray(next))
            return false
        return Object.entries(inherited).every(([key, value]) =>
            sameValue(value, (next as Record<string, unknown>)[key])
        )
    }
    return inherited === next
}
