export type RuntimeAppWatchCursorErrorKind = 'invalid' | 'expired'

/** Typed cursor refusal: malformed/foreign cursor or past retained history. */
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

export type SnapshotWatchLoadedEvent<TEvent> = {
    readonly sequence: number
    readonly event: TEvent
}

export type SnapshotWatchCommit<TEvent> = {
    readonly headSequence: number
    readonly event: SnapshotWatchLoadedEvent<TEvent> | null
}

export type SnapshotWatchItem<TEvent> = {
    readonly cursor: string
    readonly event: TEvent
}

export type SnapshotWatchOpenInput<TEvent> = {
    readonly scopeKey: string
    readonly afterSequence?: number | null
    readonly commit: () => Promise<SnapshotWatchCommit<TEvent>>
    readonly latestEvent: () => Promise<SnapshotWatchLoadedEvent<TEvent> | null>
    readonly listEventsAfter: (
        afterSequence: number,
        limit: number
    ) => Promise<readonly SnapshotWatchLoadedEvent<TEvent>[]>
    readonly issueCursor: (lastSequence: number) => Promise<string>
    readonly listen?: (
        onChange: () => void
    ) => Promise<() => Promise<void> | void>
}

const REPLAY_PAGE_SIZE = 200

type WatchChannel<TEvent> = {
    readonly key: string
    readonly commit: () => Promise<SnapshotWatchCommit<TEvent>>
    readonly latestEvent: () => Promise<SnapshotWatchLoadedEvent<TEvent> | null>
    readonly listEventsAfter: (
        afterSequence: number,
        limit: number
    ) => Promise<readonly SnapshotWatchLoadedEvent<TEvent>[]>
    readonly issueCursor: (lastSequence: number) => Promise<string>
    readonly listen?: (
        onChange: () => void
    ) => Promise<() => Promise<void> | void>
    readonly subscribers: Set<SnapshotWatchIterator<TEvent>>
    listenerClose: (() => Promise<void> | void) | null
    listenerAttached: boolean
    tail: Promise<void>
    closed: boolean
    lastBroadcastSequence: number
}

export class SnapshotWatchIterator<TEvent> implements AsyncIterableIterator<
    SnapshotWatchItem<TEvent>
> {
    private readonly queue: SnapshotWatchItem<TEvent>[] = []
    private wake: (() => void) | null = null
    private closed = false
    private disposed = false
    private disposal: Promise<void> | null = null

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
        this.disposal = this.onDispose()
        await this.disposal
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
 * Durable-watch live fan-out hub: one LISTEN connection per active scope, a
 * serialized per-scope sync queue, and async iterators fed by push + wake.
 *
 * History and cursors live in the repository; the hub only replays persisted
 * events on open and broadcasts freshly committed events to subscribers.
 */
export class SnapshotWatchHub {
    private readonly channels = new Map<string, WatchChannel<unknown>>()

    async open<TEvent>(
        input: SnapshotWatchOpenInput<TEvent>
    ): Promise<SnapshotWatchIterator<TEvent>> {
        const channelKey = input.scopeKey
        let channel = this.channels.get(channelKey) as
            WatchChannel<TEvent> | undefined
        const created = channel === undefined
        if (channel === undefined) {
            channel = {
                key: channelKey,
                commit: input.commit,
                latestEvent: input.latestEvent,
                listEventsAfter: input.listEventsAfter,
                issueCursor: input.issueCursor,
                ...(input.listen === undefined ? {} : { listen: input.listen }),
                subscribers: new Set(),
                listenerClose: null,
                listenerAttached: false,
                tail: Promise.resolve(),
                closed: false,
                lastBroadcastSequence: 0,
            }
            this.channels.set(channelKey, channel as WatchChannel<unknown>)
        }
        const activeChannel = channel

        let iterator: SnapshotWatchIterator<TEvent> | null = null
        try {
            await enqueueChannel(activeChannel, async () => {
                if (activeChannel.closed) {
                    throw new RuntimeAppWatchCursorError('expired')
                }
                if (
                    !activeChannel.listenerAttached &&
                    activeChannel.listen !== undefined
                ) {
                    await attachListener(this, activeChannel)
                }
                const committed = await activeChannel.commit()
                if (activeChannel.subscribers.size > 0) {
                    await broadcastPending(
                        activeChannel,
                        committed.headSequence
                    )
                } else if (
                    committed.headSequence > activeChannel.lastBroadcastSequence
                ) {
                    activeChannel.lastBroadcastSequence = committed.headSequence
                }

                const postponed: SnapshotWatchItem<TEvent>[] = []
                if (
                    input.afterSequence === undefined ||
                    input.afterSequence === null
                ) {
                    const latest = await activeChannel.latestEvent()
                    if (latest !== null) postponed.push(await toItem(latest))
                } else {
                    let cursor = input.afterSequence
                    for (;;) {
                        const batch = await activeChannel.listEventsAfter(
                            cursor,
                            REPLAY_PAGE_SIZE
                        )
                        if (batch.length === 0) break
                        for (const loaded of batch) {
                            postponed.push(await toItem(loaded))
                        }
                        const last = batch[batch.length - 1]
                        if (last === undefined) break
                        cursor = last.sequence
                        if (batch.length < REPLAY_PAGE_SIZE) break
                    }
                }

                let subscriber: SnapshotWatchIterator<TEvent> | null = null
                subscriber = new SnapshotWatchIterator<TEvent>(async () => {
                    await this.removeSubscriber(
                        channelKey,
                        activeChannel,
                        subscriber as SnapshotWatchIterator<TEvent>
                    )
                })
                iterator = subscriber
                activeChannel.subscribers.add(subscriber)
                for (const item of postponed) subscriber.push(item)

                async function toItem(
                    loaded: SnapshotWatchLoadedEvent<TEvent>
                ): Promise<SnapshotWatchItem<TEvent>> {
                    const cursor = await activeChannel.issueCursor(
                        loaded.sequence
                    )
                    return { cursor, event: loaded.event }
                }
            })
        } catch (error) {
            if (
                created &&
                activeChannel.subscribers.size === 0 &&
                this.channels.get(channelKey) === activeChannel
            ) {
                this.channels.delete(channelKey)
                activeChannel.closed = true
                await closeListener(activeChannel)
            }
            throw error
        }

        if (iterator === null) {
            throw new Error('Snapshot watch iterator was not created')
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
            await closeListener(channel)
            this.channels.delete(key)
        }
    }

    private async removeSubscriber<TEvent>(
        channelKey: string,
        channel: WatchChannel<TEvent>,
        subscriber: SnapshotWatchIterator<TEvent>
    ): Promise<void> {
        if (!channel.subscribers.delete(subscriber)) return
        if (channel.subscribers.size === 0) {
            if (this.channels.get(channelKey) === channel) {
                this.channels.delete(channelKey)
            }
            channel.closed = true
            await closeListener(channel)
        }
    }

    private scheduleSync<TEvent>(channel: WatchChannel<TEvent>): void {
        void enqueueChannel(channel, async () => {
            if (channel.closed) return
            try {
                const committed = await channel.commit()
                await broadcastPending(channel, committed.headSequence)
            } catch {
                for (const subscriber of [...channel.subscribers]) {
                    subscriber.end()
                }
            }
        }).catch(() => undefined)
    }
}

function enqueueChannel<TEvent>(
    channel: WatchChannel<TEvent>,
    task: () => Promise<void>
): Promise<void> {
    const run = channel.tail.then(task, task)
    channel.tail = run.then(
        () => undefined,
        () => undefined
    )
    return run
}

async function broadcastPending<TEvent>(
    channel: WatchChannel<TEvent>,
    headSequence: number
): Promise<void> {
    if (headSequence <= channel.lastBroadcastSequence) return
    let cursor = channel.lastBroadcastSequence
    let progressed = false
    for (;;) {
        const batch = await channel.listEventsAfter(cursor, REPLAY_PAGE_SIZE)
        if (batch.length === 0) break
        for (const loaded of batch) {
            const cursorId = await channel.issueCursor(loaded.sequence)
            const item: SnapshotWatchItem<TEvent> = {
                cursor: cursorId,
                event: loaded.event,
            }
            for (const subscriber of [...channel.subscribers]) {
                subscriber.push(item)
            }
            cursor = loaded.sequence
            channel.lastBroadcastSequence = loaded.sequence
            progressed = true
        }
        if (batch.length < REPLAY_PAGE_SIZE) break
    }
    if (!progressed && headSequence > channel.lastBroadcastSequence) {
        // Events can be pruned past the last broadcast sequence; advance to
        // avoid replaying them forever on duplicate notifications.
        channel.lastBroadcastSequence = headSequence
    }
}

async function attachListener<TEvent>(
    hub: SnapshotWatchHub,
    channel: WatchChannel<TEvent>
): Promise<void> {
    if (channel.listen === undefined) return
    const close = await channel.listen(() => {
        if (!channel.listenerAttached || channel.closed) return
        hub['scheduleSync'](channel)
    })
    channel.listenerClose = close ?? null
    channel.listenerAttached = true
}

async function closeListener<TEvent>(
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
