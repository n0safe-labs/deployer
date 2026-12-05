import type { LogDrainRecord } from './log-drain.types'

/**
 * The seam between the persisted log row and the outbound drain pipeline.
 *
 * The repository calls `record` AFTER the row is committed. The implementation is
 * synchronous and may only enqueue; it must never throw. That is what keeps a drain
 * outage (or a full queue) from failing a deployment or dropping the local row.
 */
export type DeploymentLogSink = {
    readonly record: (record: LogDrainRecord) => void
}
