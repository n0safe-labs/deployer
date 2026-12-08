/**
 * FEAT-143 — a tiny bounded TTL cache for provider responses.
 *
 * It never writes anywhere: the entries live in the client closure that the
 * process already holds. A provider document change creates a new client (the
 * probe keys its cache by a hash of the document), which drops the old values,
 * so rotating a credential does not wait for the TTL.
 *
 * Missing keys are NOT cached: a secret added a second after a failed deploy
 * must be visible on the next attempt.
 */
export type ProviderCacheOptions = {
    readonly ttlMs?: number
    readonly maxEntries?: number
    readonly now?: () => number
}

export class ProviderValueCache<T> {
    private readonly entries = new Map<
        string,
        { readonly value: T; readonly storedAt: number }
    >()
    private readonly ttlMs: number
    private readonly maxEntries: number
    private readonly now: () => number

    constructor(options: ProviderCacheOptions = {}) {
        this.ttlMs = options.ttlMs ?? 30_000
        this.maxEntries = options.maxEntries ?? 200
        this.now = options.now ?? Date.now
    }

    get(key: string): T | null {
        const entry = this.entries.get(key)
        if (entry === undefined) return null
        if (this.now() - entry.storedAt >= this.ttlMs) {
            this.entries.delete(key)
            return null
        }
        return entry.value
    }

    set(key: string, value: T): void {
        if (this.entries.size >= this.maxEntries) {
            const oldest = this.entries.keys().next()
            if (!oldest.done) this.entries.delete(oldest.value)
        }
        this.entries.set(key, { value, storedAt: this.now() })
    }

    clear(): void {
        this.entries.clear()
    }
}
