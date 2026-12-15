import { matchesLogDrainFilters } from './log-drain.rules'

import type {
    LogDrainBatch,
    LogDrainDestination,
    LogDrainRecord,
} from './log-drain.types'

type Pending = {
    records: LogDrainRecord[]
    /** When this bucket first received a line; the time-based flush is measured from here. */
    firstAt: number
}

/**
 * The bounded, in-process batching queue.
 *
 * `record` is synchronous and never throws: it is called on the log-write path after
 * the row is committed, so it must not add latency or a failure mode to a deployment.
 * `takeDue` moves queued lines into per-destination buckets, applies each destination's
 * filters, and returns the batches that are full or old enough. The dispatcher sends
 * them; a line already handed to a batch does not wait for the next line to flush.
 *
 * Both the waiting queue and each destination's pending bucket are capped. When either
 * is full the OLDEST line is dropped and counted (never blocks, never grows without
 * bound), so a destination that is down cannot exhaust the process.
 */
export class LogDrainBatcher {
    private queue: LogDrainRecord[] = []
    private readonly pending = new Map<string, Pending>()
    private droppedCount = 0

    constructor(
        private readonly maxQueueSize = 5000,
        private readonly maxPendingPerDrain = 5000
    ) {}

    record(record: LogDrainRecord): void {
        if (this.queue.length >= this.maxQueueSize) {
            this.queue.shift()
            this.droppedCount += 1
        }
        this.queue.push(record)
    }

    /**
     * Move the waiting queue into destination buckets and return every due batch.
     * Destinations removed or disabled since the last call lose their pending lines.
     */
    takeDue(
        destinations: readonly LogDrainDestination[],
        now: number,
        force = false
    ): LogDrainBatch[] {
        const enabled = destinations.filter(
            (destination) => destination.enabled
        )
        if (enabled.length === 0) {
            // Nothing can receive a queued line right now. Keep the bounded queue (it is
            // capped) until a drain exists again; drop only buffers whose drain was
            // disabled or deleted, because those lines must not be sent later.
            this.pending.clear()
            return []
        }
        const byId = new Map(
            enabled.map((destination) => [destination.id, destination])
        )

        const queued = this.queue
        this.queue = []
        for (const record of queued) {
            for (const destination of enabled) {
                if (!matchesLogDrainFilters(record, destination.filters))
                    continue
                const bucket = this.pending.get(destination.id) ?? {
                    records: [],
                    firstAt: now,
                }
                if (bucket.records.length >= this.maxPendingPerDrain) {
                    bucket.records.shift()
                    this.droppedCount += 1
                }
                bucket.records.push(record)
                this.pending.set(destination.id, bucket)
            }
        }

        // A disabled or deleted drain's buffered lines are dropped now, not sent later.
        for (const id of this.pending.keys()) {
            if (!byId.has(id)) this.pending.delete(id)
        }

        const batches: LogDrainBatch[] = []
        for (const destination of enabled) {
            const bucket = this.pending.get(destination.id)
            if (bucket === undefined || bucket.records.length === 0) continue

            const sizeDue = bucket.records.length >= destination.batchSize
            const timeDue = now - bucket.firstAt >= destination.flushIntervalMs
            if (!force && !sizeDue && !timeDue) continue

            do {
                const records = bucket.records.splice(0, destination.batchSize)
                batches.push({ destination, records })
                if (bucket.records.length > 0) bucket.firstAt = now
            } while (
                bucket.records.length >= destination.batchSize &&
                bucket.records.length > 0
            )
            if (bucket.records.length === 0) this.pending.delete(destination.id)
        }
        return batches
    }

    /** Lines waiting in the queue plus lines buffered for a destination. */
    depth(): number {
        let pending = 0
        for (const bucket of this.pending.values())
            pending += bucket.records.length
        return this.queue.length + pending
    }

    dropped(): number {
        return this.droppedCount
    }
}
