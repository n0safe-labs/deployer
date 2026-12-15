import { Context } from 'effect'

import type { LogDrainRecord } from '../deployment/log-drains/log-drain/log-drain.types'

/**
 * The seam between the persisted runtime log store and the outbound log-drain
 * pipeline. The collector calls `record` after the rows are committed; the
 * implementation only enqueues and must never throw into collection.
 */
export type RuntimeLogDrainSinkShape = {
    readonly record: (records: readonly LogDrainRecord[]) => void
}

export class RuntimeLogDrainSink extends Context.Service<
    RuntimeLogDrainSink,
    RuntimeLogDrainSinkShape
>()('runtime/RuntimeLogDrainSink') {}
