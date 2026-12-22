import { domainError } from '@n0safe-labs/effect-core'

/** The shared fan-out transport is not configured or not reachable; names the dependency and manual path. */
export class ReplicaFanoutUnavailable extends domainError(
    'ReplicaFanoutUnavailable',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `replica_fanout_unavailable: ${this.dependency} is unavailable (${this.reason}). Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'replica_fanout_unavailable',
            dependency: this.dependency,
            manualPath: this.manualPath,
            reason: this.reason,
        }
    }
}

/** Publishing an envelope to the shared fan-out transport failed; no local delivery happened. */
export class ReplicaFanoutPublishFailed extends domainError(
    'ReplicaFanoutPublishFailed',
    'bad_gateway'
)<{
    readonly channel: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `replica_fanout_publish_failed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'replica_fanout_publish_failed',
            channel: this.channel,
            reason: this.reason,
        }
    }
}

/** A write carried an epoch older than the current fence for its duty/key. */
export class ReplicaStaleFence extends domainError(
    'ReplicaStaleFence',
    'conflict'
)<{
    readonly duty: string
    readonly epoch: number
    readonly expectedEpoch?: number
    readonly actualEpoch?: number
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `replica_stale_fence: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'replica_stale_fence',
            duty: this.duty,
            epoch: this.epoch,
            expectedEpoch: this.expectedEpoch ?? null,
            actualEpoch: this.actualEpoch ?? null,
            reason: this.reason,
        }
    }
}

/** This replica does not currently hold the singleton duty. */
export class ReplicaDutyNotLeader extends domainError(
    'ReplicaDutyNotLeader',
    'conflict'
)<{
    readonly duty: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `replica_duty_not_leader: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'replica_duty_not_leader',
            duty: this.duty,
            reason: this.reason,
        }
    }
}

export type ReplicaFanoutError =
    | ReplicaFanoutUnavailable
    | ReplicaFanoutPublishFailed
    | ReplicaStaleFence
    | ReplicaDutyNotLeader
