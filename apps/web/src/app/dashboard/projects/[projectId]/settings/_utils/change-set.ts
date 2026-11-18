/**
 * The subset of a flat record whose values differ from the snapshot it was
 * seeded from.
 *
 * A settings form spans four write endpoints (`/config/general`, `deployment`,
 * `security`, `resource`). Each takes a partial body, so the form sends only the
 * fields the operator touched — never the whole object. That is what keeps a
 * save from writing a stored default back as an explicit value (the class of
 * defect `P0-3` names: `?? false` turning a retention policy off).
 */
export function changedValues<T extends object>(
    initial: T,
    current: T
): Partial<T> {
    const changes: Partial<T> = {}
    for (const key of Object.keys(initial) as (keyof T)[]) {
        if (!same(initial[key], current[key])) changes[key] = current[key]
    }
    return changes
}

export function changedCount<T extends object>(initial: T, current: T): number {
    return Object.keys(changedValues(initial, current)).length
}

export function isEmptyChangeSet(changes: object): boolean {
    return Object.keys(changes).length === 0
}

/** Structural compare for the flat values these drafts hold (strings, numbers, booleans). */
function same(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b)
}
