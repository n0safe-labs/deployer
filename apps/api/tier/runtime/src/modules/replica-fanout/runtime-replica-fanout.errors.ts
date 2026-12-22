import { domainError } from '@n0safe-labs/effect-core'

/** Shared runtime fan-out transport is not configured or unreachable. */
export class RuntimeReplicaFanoutUnavailable extends domainError(
    'RuntimeReplicaFanoutUnavailable',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `runtime_replica_fanout_unavailable: ${this.dependency} is unavailable (${this.reason}). Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'runtime_replica_fanout_unavailable',
            dependency: this.dependency,
            manualPath: this.manualPath,
            reason: this.reason,
        }
    }
}

/** Publishing a runtime replica event failed; no local delivery happened. */
export class RuntimeReplicaFanoutPublishFailed extends domainError(
    'RuntimeReplicaFanoutPublishFailed',
    'bad_gateway'
)<{
    readonly channel: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `runtime_replica_fanout_publish_failed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'runtime_replica_fanout_publish_failed',
            channel: this.channel,
            reason: this.reason,
        }
    }
}

/** A runtime cache write carried an epoch older than the current fence. */
export class RuntimeReplicaStaleFence extends domainError(
    'RuntimeReplicaStaleFence',
    'conflict'
)<{
    readonly duty: string
    readonly epoch: number
    readonly expectedEpoch?: number
    readonly actualEpoch?: number
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `runtime_replica_stale_fence: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'runtime_replica_stale_fence',
            duty: this.duty,
            epoch: this.epoch,
            expectedEpoch: this.expectedEpoch ?? null,
            actualEpoch: this.actualEpoch ?? null,
            reason: this.reason,
        }
    }
}

export type RuntimeReplicaFanoutTransportError =
    RuntimeReplicaFanoutUnavailable | RuntimeReplicaFanoutPublishFailed
