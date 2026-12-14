import { combineSignals } from '@deployer/orpc-utils/client/fetch-with-timeout'

import { DeployerAbortError, DeployerTimeoutError } from './errors'

import type {
    ReleaseDetail,
    ReleaseHandle,
    ReleaseStatus,
} from '../types/types'

/**
 * The statuses that end a release wait.
 *
 * `awaiting_approval` is not the end of the release, but it IS the end of what
 * this client can observe without a human decision: waiting through it would
 * hang forever. A caller that wants to keep the release open can pass its own
 * `settledStatuses`.
 */
export const DEFAULT_SETTLED_RELEASE_STATUSES = [
    'success',
    'failed',
    'cancelled',
    'awaiting_approval',
] as const satisfies readonly ReleaseStatus[]

export type WaitForOptions<T> = {
    /** Stop the wait (and the in-flight read). */
    readonly signal?: AbortSignal
    /** Delay between reads. @default 1000 */
    readonly intervalMs?: number
    /** Overall deadline. No deadline when omitted. */
    readonly timeoutMs?: number
    /** Called after every read, before the predicate is evaluated. */
    readonly onUpdate?: (value: T) => void
}

export type WaitForReleaseOptions = WaitForOptions<ReleaseDetail> & {
    /**
     * Statuses that end the wait. Defaults to success/failed/cancelled plus
     * awaiting_approval (the last is not terminal, but only a human can move it).
     */
    readonly settledStatuses?: readonly ReleaseStatus[]
}

export type ReadRelease = (
    releaseId: string,
    options: { readonly signal?: AbortSignal }
) => Promise<ReleaseDetail>

/** Resolve the release id from any of the contract's start answers. */
export function releaseIdOf(handle: ReleaseHandle): string {
    if (typeof handle === 'string') {
        if (handle === '') {
            throw new TypeError('waitForRelease: the release id is empty.')
        }
        return handle
    }
    if ('releaseId' in handle && typeof handle.releaseId === 'string') {
        return handle.releaseId
    }
    if ('id' in handle && typeof handle.id === 'string') {
        return handle.id
    }
    throw new TypeError(
        'waitForRelease: pass a release id, { releaseId } or { id }.'
    )
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
    if (signal?.aborted === true) {
        return Promise.reject(
            new DeployerAbortError('Waiting for the release was aborted.')
        )
    }
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, ms)

        function onAbort(): void {
            clearTimeout(timer)
            signal?.removeEventListener('abort', onAbort)
            reject(
                new DeployerAbortError('Waiting for the release was aborted.')
            )
        }

        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

/**
 * Poll a read until a predicate accepts its value.
 *
 * This is the generic form for a long-running operation whose contract exposes
 * a read but no stream (a release is the platform's example). It awaits one
 * read BEFORE sleeping, so the common fast case returns without a full
 * interval of latency.
 */
export async function waitFor<T>(
    read: (options: { readonly signal?: AbortSignal }) => Promise<T>,
    isDone: (value: T) => boolean,
    options: WaitForOptions<T> = {}
): Promise<T> {
    const intervalMs = options.intervalMs ?? 1000
    if (!Number.isFinite(intervalMs) || intervalMs < 0) {
        throw new TypeError(
            'waitFor: intervalMs must be a non-negative number.'
        )
    }

    const deadline = new AbortController()
    // A holder, not a `let`: the assignment happens in a timer callback, which
    // the checker would otherwise narrow to the initial `false` forever.
    const state = { timedOut: false }
    const timer =
        options.timeoutMs === undefined
            ? undefined
            : setTimeout(() => {
                  state.timedOut = true
                  deadline.abort()
              }, options.timeoutMs)

    const { signal, cleanup } = combineSignals(
        options.signal,
        options.timeoutMs === undefined ? undefined : deadline.signal
    )

    const timeoutError = (): DeployerTimeoutError =>
        new DeployerTimeoutError(
            `Timed out after ${String(options.timeoutMs)}ms waiting for the operation to settle.`
        )

    try {
        for (;;) {
            if (state.timedOut) throw timeoutError()
            if (options.signal?.aborted === true) {
                throw new DeployerAbortError(
                    'Waiting for the release was aborted.'
                )
            }

            const value = await read(signal === undefined ? {} : { signal })
            options.onUpdate?.(value)
            if (isDone(value)) return value

            await sleep(intervalMs, signal)
        }
    } catch (error) {
        if (state.timedOut) throw timeoutError()
        if (options.signal?.aborted === true) {
            throw new DeployerAbortError('Waiting for the release was aborted.')
        }
        throw error
    } finally {
        if (timer !== undefined) clearTimeout(timer)
        cleanup()
    }
}

/**
 * Wait for a release started by `releases.trigger`, `retry`, `rollback`,
 * `promote` or `serviceRuntime.restart` to settle.
 *
 * The read is the caller's typed procedure, so this helper never invents a
 * transport or a status table. Pass `settledStatuses` to keep waiting through
 * `awaiting_approval` when the caller has a human decision workflow.
 */
export function waitForRelease(
    read: ReadRelease,
    handle: ReleaseHandle,
    options: WaitForReleaseOptions = {}
): Promise<ReleaseDetail> {
    const releaseId = releaseIdOf(handle)
    const settled: readonly ReleaseStatus[] =
        options.settledStatuses ?? DEFAULT_SETTLED_RELEASE_STATUSES
    return waitFor(
        (readOptions) => read(releaseId, readOptions),
        (release) => settled.includes(release.status),
        options
    )
}
