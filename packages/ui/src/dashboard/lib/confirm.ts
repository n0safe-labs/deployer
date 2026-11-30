/**
 * Type-to-confirm: the destructive button unlocks only when the person has typed the name of the
 * thing they are about to destroy. Exact match after trimming surrounding spaces; case counts,
 * because names do. No phrase means nothing to type.
 */
export function phraseMatches(
    typed: string,
    phrase: string | undefined
): boolean {
    return phrase === undefined || typed.trim() === phrase
}
