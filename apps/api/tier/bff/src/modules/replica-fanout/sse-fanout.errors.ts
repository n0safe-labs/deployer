import { domainError } from '@n0safe-labs/effect-core'

/** Shared SSE fan-out transport is not configured or unreachable. */
export class SseFanoutUnavailable extends domainError(
    'SseFanoutUnavailable',
    'dependency_missing'
)<{
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `sse_fanout_unavailable: ${this.dependency} is unavailable (${this.reason}). Manual path: ${this.manualPath}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'sse_fanout_unavailable',
            dependency: this.dependency,
            manualPath: this.manualPath,
            reason: this.reason,
        }
    }
}

/** Publishing an SSE envelope to the shared bus failed; no local delivery happened. */
export class SseFanoutPublishFailed extends domainError(
    'SseFanoutPublishFailed',
    'bad_gateway'
)<{
    readonly channel: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `sse_fanout_publish_failed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'sse_fanout_publish_failed',
            channel: this.channel,
            reason: this.reason,
        }
    }
}

/** A reconnect cursor was evicted from the bounded replay buffer. */
export class SseFanoutReplayMissed extends domainError(
    'SseFanoutReplayMissed',
    'conflict'
)<{
    readonly channel: string
    readonly lastEventId: string
    readonly reason: string
}>() {
    override publicMessage(): string {
        return `sse_fanout_replay_missed: ${this.reason}`
    }

    override publicData(): Record<string, unknown> {
        return {
            code: 'sse_fanout_replay_missed',
            channel: this.channel,
            lastEventId: this.lastEventId,
            reason: this.reason,
        }
    }
}

export type SseFanoutError =
    SseFanoutUnavailable | SseFanoutPublishFailed | SseFanoutReplayMissed
