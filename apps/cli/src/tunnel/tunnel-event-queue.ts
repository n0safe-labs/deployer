import type { SealedEnvelope } from '@deployer/setup-contracts'

import { sealEnvelope } from './envelope-codec'

export type QueuedTunnelEvent = {
    readonly kind: SealedEnvelope['kind']
    readonly payload: unknown
}

export type TunnelEventQueueOptions = {
    readonly sessionId: string
    /** Bounded replay window. Older envelopes are dropped, not buffered forever. */
    readonly capacity?: number
    /** The session expiry stamped on every envelope. */
    readonly expiresAt: () => number
}

const DEFAULT_CAPACITY = 256

type Waiter = () => void

/**
 * The bounded sealed-event log behind `setupTunnelContract.session.events`.
 *
 * Events can be produced before pairing (nothing sealed) and are held as
 * plaintext until the session key exists. Once `activate` runs, pending events
 * are sealed in order with a monotonic outer sequence.
 *
 * Subscribers are pull-based: each one keeps its own cursor and waits for the
 * next envelope. A slow subscriber never makes the queue grow; it only falls
 * behind the bounded replay window, which is the documented best-effort
 * `afterSequence` behaviour.
 */
export class TunnelEventQueue {
    private readonly capacity: number
    private readonly sessionId: string
    private readonly expiresAt: () => number
    private key: CryptoKey | null = null
    private nextSequence = 1
    private pending: QueuedTunnelEvent[] = []
    private sealed: SealedEnvelope[] = []
    private readonly waiters = new Set<Waiter>()
    private chain: Promise<void> = Promise.resolve()
    private closed = false

    constructor(options: TunnelEventQueueOptions) {
        this.capacity = Math.max(1, options.capacity ?? DEFAULT_CAPACITY)
        this.sessionId = options.sessionId
        this.expiresAt = options.expiresAt
    }

    get activated(): boolean {
        return this.key !== null
    }

    get sealedCount(): number {
        return this.sealed.length
    }

    get pendingCount(): number {
        return this.pending.length
    }

    /** Attach the derived E2E key and seal everything waiting for it. */
    activate(key: CryptoKey): void {
        if (this.key !== null || this.closed) return
        this.key = key
        const pending = this.pending.splice(0)
        for (const event of pending) this.enqueue(event)
        this.notify()
    }

    /** Queue one inner payload. Before activation it waits in a bounded list. */
    push(kind: SealedEnvelope['kind'], payload: unknown): void {
        if (this.closed) return
        if (this.key === null) {
            this.pending.push({ kind, payload })
            if (this.pending.length > this.capacity) {
                this.pending.splice(0, this.pending.length - this.capacity)
            }
            this.notify()
            return
        }
        this.enqueue({ kind, payload })
    }

    /**
     * Replay from the bounded buffer, then follow live events.
     *
     * `afterSequence` is the last outer sequence the caller applied. An absent
     * value starts at the beginning of the retained buffer; a value older than
     * the buffer starts at its oldest retained envelope. This is best-effort:
     * when the requested history is gone, the caller's snapshot-first path is
     * the source of truth.
     */
    subscribe(
        afterSequence?: number,
        signal?: AbortSignal
    ): AsyncIterableIterator<SealedEnvelope> {
        let cursor = afterSequence ?? 0
        const iterator: AsyncIterableIterator<SealedEnvelope> = {
            next: async (): Promise<IteratorResult<SealedEnvelope>> => {
                while (!this.closed && signal?.aborted !== true) {
                    const next = this.sealed.find(
                        (envelope) => envelope.sequence > cursor
                    )
                    if (next !== undefined) {
                        cursor = next.sequence
                        return { done: false, value: next }
                    }
                    await this.wait(signal)
                }
                return { done: true, value: undefined }
            },
            return: (): Promise<IteratorResult<SealedEnvelope>> =>
                Promise.resolve({ done: true, value: undefined }),
            [Symbol.asyncIterator]() {
                return iterator
            },
        }
        return iterator
    }

    close(): void {
        if (this.closed) return
        this.closed = true
        this.notify()
    }

    private enqueue(event: QueuedTunnelEvent): void {
        const sequence = this.nextSequence
        this.nextSequence += 1
        const expiresAt = this.expiresAt()

        this.chain = this.chain
            .then(async () => {
                if (this.closed) return
                const key = this.key
                if (key === null) return
                const envelope = await sealEnvelope(
                    key,
                    {
                        sessionId: this.sessionId,
                        kind: event.kind,
                        sequence,
                        expiresAt,
                    },
                    // The queue is a transport log; every payload it carries is
                    // one of the inner schemas produced by the router.
                    event.payload as never
                )
                this.sealed.push(envelope)
                if (this.sealed.length > this.capacity) {
                    this.sealed.splice(0, this.sealed.length - this.capacity)
                }
                this.notify()
            })
            .catch(() => {
                // A sealing failure is a local defect; dropping the envelope is
                // safer than sending plaintext or stalling the stream forever.
            })
    }

    private wait(signal?: AbortSignal): Promise<void> {
        if (this.closed || signal?.aborted === true) return Promise.resolve()
        return new Promise<void>((resolve) => {
            const done = (): void => {
                this.waiters.delete(done)
                signal?.removeEventListener('abort', done)
                resolve()
            }
            this.waiters.add(done)
            signal?.addEventListener('abort', done, { once: true })
        })
    }

    private notify(): void {
        for (const waiter of [...this.waiters]) waiter()
    }
}
