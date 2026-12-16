/** True when a tree save was refused because another writer moved the version. */
export function isTreeVersionConflict(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const candidate = error as {
        message?: unknown
        data?: { message?: unknown; reason?: unknown } | null
    }
    const text = [
        typeof candidate.message === 'string' ? candidate.message : '',
        typeof candidate.data?.message === 'string'
            ? candidate.data.message
            : '',
        typeof candidate.data?.reason === 'string' ? candidate.data.reason : '',
    ].join(' ')
    return /group tree changed since it was read|expected version|stale.*tree/i.test(
        text
    )
}
