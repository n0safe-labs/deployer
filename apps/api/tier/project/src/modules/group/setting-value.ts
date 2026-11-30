/**
 * Whether `next` still contains everything `inherited` set.
 *
 * A lower level may add to an enforced value, never remove from it. Comparison is by VALUE,
 * not reference: `Array.includes` made an enforced list of objects uneditable, because two
 * structurally equal rows built from JSON are different references.
 *
 * The dashboard mirrors this rule in `apps/dashboard/src/domains/tree/settings.ts`; the two are
 * kept identical by the same fixtures in both specs.
 */
export function containsSettingValue(inherited: unknown, next: unknown): boolean {
    if (Array.isArray(inherited)) {
        return (
            Array.isArray(next) &&
            inherited.every((item) =>
                next.some((candidate) => sameValue(item, candidate))
            )
        )
    }
    if (typeof inherited === 'object' && inherited !== null) {
        if (
            typeof next !== 'object' ||
            next === null ||
            Array.isArray(next)
        )
            return false
        return Object.entries(inherited).every(([key, value]) =>
            sameValue(value, (next as Record<string, unknown>)[key])
        )
    }
    return inherited === next
}

/** Structural equality for JSON values: key order does not matter, prototypes do not exist here. */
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
                Object.hasOwn(right, key) && sameValue(left[key], right[key])
        )
    }
    return false
}
