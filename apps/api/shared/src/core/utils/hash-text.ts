/**
 * A short, deterministic fingerprint for a text payload.
 *
 * FNV-1a is enough: these are change markers (a compose snapshot, a service
 * configuration), not signatures. The output is pinned by specs, so the
 * algorithm and its formatting do not change.
 */
const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

export function hashText(text: string): string {
    let hash = FNV_OFFSET
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index)
        hash = Math.imul(hash, FNV_PRIME)
    }
    return (hash >>> 0).toString(16).padStart(8, '0')
}
