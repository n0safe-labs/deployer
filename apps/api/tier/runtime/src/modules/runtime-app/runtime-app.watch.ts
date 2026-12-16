import { createHash } from 'node:crypto'

export type RuntimeAppWatchCursorErrorKind = 'invalid' | 'expired'

/** Typed cursor refusal: malformed/foreign cursor or past the retained ring. */
export class RuntimeAppWatchCursorError extends Error {
    readonly kind: RuntimeAppWatchCursorErrorKind

    constructor(kind: RuntimeAppWatchCursorErrorKind, message?: string) {
        super(
            message ??
                (kind === 'invalid'
                    ? 'Malformed watch cursor'
                    : 'Watch cursor has expired')
        )
        this.name = 'RuntimeAppWatchCursorError'
        this.kind = kind
    }
}

export type SnapshotWatchLoaded<TEvent> = {
    readonly revision: string
    readonly etag?: string
    readonly event: TEvent
}

export type SnapshotWatchEvent<TEvent> = TEvent & {
    readonly changedKeys: string[]
}

export type SnapshotWatchItem<TEvent> = {
    readonly cursor: string
    readonly event: SnapshotWatchEvent<TEvent>
}

export type SnapshotWatchOpenInput<TEvent> = {
    readonly scopeKey: string
    readonly cursorPrefix: string
    readonly after?: string | null
    readonly load: () => Promise<SnapshotWatchLoaded<TEvent>>
    readonly diff: (previous: TEvent, next: TEvent) => readonly string[]
    readonly initialKeys: (event: TEvent) => readonly string[]
    readonly listen?: (
        onChange: () => void
    ) => Promise<() => Promise<void> | void>
    readonly historyLimit?: number
}

export type SnapshotWatchHubOptions = {
    readonly historyLimit?: number
}

type HistoryEntry<TEvent> = {
    readonly seq: number
    readonly cursor: string
    readonly revision: string
    readonly etag?: string
    readonly event: SnapshotWatchEvent<TEvent>
}

type WatchChannel<TEvent> = {
    readonly key: string
    readonly scopeKey: string
    readonly scopeHash: string
    readonly cursorPrefix: string
    readonly historyLimit: number
    readonly load: () => Promise<SnapshotWatchLoaded<TEvent>>
    readonly diff: (previous: TEvent, next: TEvent) => readonly string[]
    readonly initialKeys: (event: TEvent) => readonly string[]
    readonly entries: HistoryEntry<TEvent>[]
    readonly subscribers: Set<SnapshotWatchIterator<TEvent>>
    latestSeq: number
    latestRevision: string | undefined
    latestEtag: string | undefined
    listenerClose: (() => Promise<void> | void) | null
    listenerAttached: boolean
    syncing: Promise<void> | null
    pending: boolean
    closed: boolean
}

const DEFAULT_HISTORY_LIMIT = 64

function normalizeHistoryLimit(limit: number | undefined): number {
    if (
        limit === undefined ||
        !Number.isFinite(limit) ||
        !Number.isInteger(limit) ||
        limit < 1
    ) {
        return DEFAULT_HISTORY_LIMIT
    }
    return limit
}

function normalizeChangedKeys(keys: readonly string[]): string[] {
    return [...new Set(keys.filter((key) => typeof key === 'string'))].sort()
}

function scopeHashOf(scopeKey: string): string {
    return createHash('sha256').update(scopeKey).digest('hex').slice(0, 16)
}

function parseCursor(
    cursorPrefix: string,
    scopeHash: string,
    after: string
): { readonly seq: number } {
    const base = `${cursorPrefix}_`
    if (typeof after !== 'string' || !after.startsWith(base)) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    const parts = after.slice(base.length).split('_')
    if (parts.length !== 2) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    const [hash, seqRaw] = parts
    if (
        typeof hash !== 'string' ||
        !/^[0-9a-f]{16}$/.test(hash) ||
        typeof seqRaw !== 'string' ||
        !/^\d+$/.test(seqRaw)
    ) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    const seq = Number(seqRaw)
    if (!Number.isSafeInteger(seq) || seq < 0) {
        throw new RuntimeAppWatchCursorError('invalid')
    }
    if (hash !== scopeHash) {
        throw new RuntimeAppWatchCursorError('expired')
    }
    return { seq }
}

export class SnapshotWatchIterator<TEvent> implements AsyncIterableIterator<
    SnapshotWatchItem<TEvent>
> {
    private readonly queue: SnapshotWatchItem<TEvent>[] = []
    private wake: (() => void) | null = null
    private closed = false
    private disposed = false

    constructor(private readonly onDispose: () => Promise<void>) {}

    push(item: SnapshotWatchItem<TEvent>): void {
        if (this.closed) return
        this.queue.push(item)
        const wake = this.wake
        this.wake = null
        wake?.()
    }

    /** End the stream after queued items drain (live snapshot failure). */
    end(): void {
        this.closed = true
        const wake = this.wake
        this.wake = null
        wake?.()
    }

    private async dispose(): Promise<void> {
        if (this.disposed) return
        this.disposed = true
        await this.onDispose()
    }

    [Symbol.asyncIterator](): AsyncIterableIterator<SnapshotWatchItem<TEvent>> {
        return this
    }

    async next(): Promise<IteratorResult<SnapshotWatchItem<TEvent>>> {
        for (;;) {
            if (this.queue.length > 0) {
                return {
                    value: this.queue.shift() as SnapshotWatchItem<TEvent>,
                    done: false,
                }
            }
            if (this.closed) {
                await this.dispose()
                return { value: undefined as never, done: true }
            }
            await new Promise<void>((resolve) => {
                this.wake = resolve
            })
        }
    }

    async return(): Promise<IteratorResult<SnapshotWatchItem<TEvent>>> {
        this.queue.length = 0
        this.closed = true
        const wake = this.wake
        this.wake = null
        wake?.()
        await this.dispose()
        return { value: undefined as never, done: true }
    }

    async throw(
        error?: unknown
    ): Promise<IteratorResult<SnapshotWatchItem<TEvent>>> {
        await this.return()
        throw error
    }
}

/**
 * Event-driven snapshot watch hub: one shared channel/history ring per scope,
 * async iterators fed by a queue + wake promise, and zero timers or polling.
 *
 * A change notification only schedules a reload; the loaded revision/etag
 * decides whether a new event exists, so duplicate notifications are ignored.
 */
export class SnapshotWatchHub {
    private readonly channels = new Map<string, WatchChannel<unknown>>()
    private readonly defaultHistoryLimit: number

    constructor(options: SnapshotWatchHubOptions = {}) {
        this.defaultHistoryLimit = normalizeHistoryLimit(options.historyLimit)
    }

    async open<TEvent>(
        input: SnapshotWatchOpenInput<TEvent>
    ): Promise<SnapshotWatchIterator<TEvent>> {
        const scopeHash = scopeHashOf(input.scopeKey)
        const parsedAfter =
            input.after === undefined || input.after === null
                ? null
                : parseCursor(input.cursorPrefix, scopeHash, input.after)
        const channelKey = `${input.cursorPrefix}\u0000${input.scopeKey}`
        let channel = this.channels.get(channelKey) as
            WatchChannel<TEvent> | undefined

        const created = channel === undefined
        if (channel === undefined) {
            const createdChannel: WatchChannel<TEvent> = {
                key: channelKey,
                scopeKey: input.scopeKey,
                scopeHash,
                cursorPrefix: input.cursorPrefix,
                historyLimit: normalizeHistoryLimit(
                    input.historyLimit ?? this.defaultHistoryLimit
                ),
                load: input.load,
                diff: input.diff,
                initialKeys: input.initialKeys,
                entries: [],
                subscribers: new Set(),
                latestSeq: 0,
                latestRevision: undefined,
                latestEtag: undefined,
                listenerClose: null,
                listenerAttached: false,
                syncing: null,
                pending: false,
                closed: false,
            }
            this.channels.set(
                channelKey,
                createdChannel as WatchChannel<unknown>
            )
            channel = createdChannel
        }

        try {
            if (!channel.listenerAttached && input.listen !== undefined) {
                await this.attachListener(channel, input.listen)
            }
            if (created || channel.subscribers.size === 0) {
                await this.syncChannel(channel)
            }
        } catch (error) {
            if (created) {
                await this.discardChannel(channelKey, channel)
            } else if (channel.subscribers.size === 0) {
                await this.closeListener(channel)
            }
            throw error
        }

        if (parsedAfter !== null) {
            const oldest = channel.entries[0]?.seq
            const latest = channel.latestSeq
            if (
                channel.entries.length === 0 ||
                oldest === undefined ||
                parsedAfter.seq < oldest ||
                parsedAfter.seq > latest
            ) {
                if (created && channel.subscribers.size === 0) {
                    await this.discardChannel(channelKey, channel)
                }
                throw new RuntimeAppWatchCursorError('expired')
            }
        }

        let iterator: SnapshotWatchIterator<TEvent>
        iterator = new SnapshotWatchIterator<TEvent>(async () => {
            await this.removeSubscriber(channelKey, channel!, iterator)
        })
        channel.subscribers.add(iterator)

        if (parsedAfter !== null) {
            for (const entry of channel.entries) {
                if (entry.seq > parsedAfter.seq) {
                    iterator.push({ cursor: entry.cursor, event: entry.event })
                }
            }
        } else {
            const latest = channel.entries[channel.entries.length - 1]
            if (latest !== undefined) {
                iterator.push({ cursor: latest.cursor, event: latest.event })
            }
        }

        return iterator
    }

    /** Close every channel and listener (tests / shutdown). */
    async close(): Promise<void> {
        const entries = [...this.channels.entries()]
        for (const [key, channel] of entries) {
            channel.closed = true
            for (const subscriber of [...channel.subscribers]) {
                subscriber.end()
                channel.subscribers.delete(subscriber)
            }
            await this.closeListener(channel)
            this.channels.delete(key)
        }
    }

    private async attachListener<TEvent>(
        channel: WatchChannel<TEvent>,
        listen: SnapshotWatchOpenInput<TEvent>['listen']
    ): Promise<void> {
        if (listen === undefined) return
        const close = await listen(() => {
            if (!channel.listenerAttached || channel.closed) return
            void this.syncChannel(channel).catch(() => undefined)
        })
        channel.listenerClose = close ?? null
        channel.listenerAttached = true
    }

    private async closeListener<TEvent>(
        channel: WatchChannel<TEvent>
    ): Promise<void> {
        const close = channel.listenerClose
        channel.listenerClose = null
        channel.listenerAttached = false
        if (close === null) return
        try {
            await close()
        } catch {
            // Cleanup is best effort; the stream is already ending.
        }
    }

    private async removeSubscriber<TEvent>(
        _channelKey: string,
        channel: WatchChannel<TEvent>,
        subscriber: SnapshotWatchIterator<TEvent>
    ): Promise<void> {
        if (!channel.subscribers.delete(subscriber)) return
        if (channel.subscribers.size === 0) {
            await this.closeListener(channel)
        }
    }

    private async discardChannel<TEvent>(
        channelKey: string,
        channel: WatchChannel<TEvent>
    ): Promise<void> {
        if (this.channels.get(channelKey) === channel) {
            this.channels.delete(channelKey)
        }
        channel.closed = true
        await this.closeListener(channel)
    }

    private async syncChannel<TEvent>(
        channel: WatchChannel<TEvent>
    ): Promise<void> {
        if (channel.closed) return
        if (channel.syncing !== null) {
            channel.pending = true
            return channel.syncing
        }
        const run = (async () => {
            try {
                do {
                    channel.pending = false
                    const loaded = await channel.load()
                    if (channel.closed) return
                    this.applyLoaded(channel, loaded)
                } while (channel.pending && !channel.closed)
            } catch (error) {
                for (const subscriber of [...channel.subscribers]) {
                    subscriber.end()
                }
                throw error
            } finally {
                channel.syncing = null
            }
        })()
        channel.syncing = run
        return run
    }

    private applyLoaded<TEvent>(
        channel: WatchChannel<TEvent>,
        loaded: SnapshotWatchLoaded<TEvent>
    ): void {
        const changed =
            channel.latestRevision === undefined ||
            loaded.revision !== channel.latestRevision ||
            (loaded.etag ?? undefined) !== (channel.latestEtag ?? undefined)
        if (!changed) return

        const previous = channel.entries[channel.entries.length - 1]
        const changedKeys = normalizeChangedKeys(
            previous === undefined
                ? channel.initialKeys(loaded.event)
                : channel.diff(previous.event, loaded.event)
        )

        channel.latestRevision = loaded.revision
        channel.latestEtag = loaded.etag
        const seq = channel.latestSeq + 1
        channel.latestSeq = seq
        const cursor = `${channel.cursorPrefix}_${channel.scopeHash}_${seq}`
        const event = {
            ...(loaded.event as object),
            changedKeys,
        } as SnapshotWatchEvent<TEvent>
        const entry: HistoryEntry<TEvent> = {
            seq,
            cursor,
            revision: loaded.revision,
            ...(loaded.etag === undefined ? {} : { etag: loaded.etag }),
            event,
        }
        channel.entries.push(entry)
        if (channel.entries.length > channel.historyLimit) {
            channel.entries.splice(
                0,
                channel.entries.length - channel.historyLimit
            )
        }

        for (const subscriber of [...channel.subscribers]) {
            subscriber.push({ cursor, event })
        }
    }
}
