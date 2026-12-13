import type { UnixTransportState } from '../unix-transport.options'

/**
 * What `/health` answers.
 *
 * `/health` is liveness only: no auth, no database, no token, no secret. The
 * `status` is fixed at `'ok'`, `pid` and `startedAt` say which process answered
 * (the question during a restart), `state` says where the transport is in its
 * lifecycle, and `inFlight` is what a drain probe watches.
 */
export type UnixHealthSnapshot = {
    readonly status: 'ok'
    readonly state: UnixTransportState
    readonly pid: number
    readonly startedAt: string
    readonly inFlight: number
}

/**
 * Builds the liveness snapshot from values the transport already holds.
 *
 * Reading anything else here would couple the health route to a dependency and
 * make a degraded process look dead. The pid and the start time come from this
 * process; the state and the in-flight count come from the transport.
 */
export function healthSnapshot(input: {
    readonly state: UnixTransportState
    readonly startedAt: string
    readonly inFlight: number
}): UnixHealthSnapshot {
    return {
        status: 'ok',
        state: input.state,
        pid: process.pid,
        startedAt: input.startedAt,
        inFlight: input.inFlight,
    }
}
