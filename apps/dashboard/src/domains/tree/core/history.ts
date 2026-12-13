/**
 * Undo history: a bounded stack, newest last. Pure helpers; they never mutate their input.
 */

export const HISTORY_LIMIT = 20

/** The stack with `entry` on top, dropping the oldest entries beyond `limit`. */
export function pushHistory<T>(
    stack: readonly T[],
    entry: T,
    limit: number = HISTORY_LIMIT
): T[] {
    const next = [...stack, entry]
    return limit <= 0 ? [] : next.slice(-limit)
}

/** The stack without its newest entry, and that entry (undefined when the stack is empty). */
export function popHistory<T>(stack: readonly T[]): {
    stack: T[]
    entry: T | undefined
} {
    if (stack.length === 0) return { stack: [], entry: undefined }
    return { stack: stack.slice(0, -1), entry: stack[stack.length - 1] }
}
