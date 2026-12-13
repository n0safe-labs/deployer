/** The `approval:` prefix the attention derivation puts on an approval row's id. */
const APPROVAL_PREFIX = 'approval:'

/**
 * The approval request behind a row, or null for every other kind.
 *
 * The derivation carries the request in the row's id (`approval:<id>`); both the
 * inbox and the board open its decision sheet from here, so the prefix is parsed
 * in one place.
 */
export function approvalIdOf(item: {
    readonly id: string
    readonly kind: string
}): string | null {
    if (item.kind !== 'approval' || !item.id.startsWith(APPROVAL_PREFIX)) {
        return null
    }
    const id = item.id.slice(APPROVAL_PREFIX.length)
    return id === '' ? null : id
}
