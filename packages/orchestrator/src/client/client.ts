import type { FetchCall } from '@deployer/orpc-utils/client/fetch-with-timeout'

import type { GateDenialCode } from '../gate/gate'
import type { Phase } from '../phase/phase'

export interface GateResponse {
    readonly allowed: boolean
    readonly phase: Phase
    /** Present exactly when `allowed` is false. */
    readonly code?: GateDenialCode
    readonly reason?: string
}

export interface OrchestratorStatus {
    readonly mode: 'compose' | 'swarm'
    readonly phase: Phase
    readonly setupState: string
    readonly detail?: string
}

/**
 * The fetch shape this package probes with: a URL (or string/Request) and an
 * optional init. That is exactly the shared `FetchCall` from
 * `@deployer/orpc-utils/client`, aliased here so the public name is unchanged.
 */
export type FetchLike = FetchCall

export interface WaitForGateOptions {
    /** Where the orchestrator answers, e.g. `http://svc-orchestrator:3100`. */
    readonly baseUrl: string
    /** The resource asking permission (`setup`, `postgres`, `bff`, …). */
    readonly service: string
    /** Give up after this long; the process should exit non-zero with the reason. */
    readonly timeoutMs?: number
    readonly intervalMs?: number
    readonly fetchImpl?: FetchLike
    readonly signal?: AbortSignal
}

/** The gate never opened; the message names the last reason the orchestrator gave. */
export class GateTimeoutError extends Error {
    constructor(
        readonly service: string,
        readonly reason: string,
        readonly code?: GateDenialCode
    ) {
        super(`Orchestrator did not release '${service}': ${reason}`)
        this.name = 'GateTimeoutError'
    }

    /** The node is already configured, so this process has nothing to do. */
    get alreadyConfigured(): boolean {
        return this.code === 'already-configured'
    }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('Gate wait aborted'))
            return
        }
        const onAbort = () => {
            clearTimeout(timer)
            reject(new Error('Gate wait aborted'))
        }
        const timer = setTimeout(() => {
            // Drop the listener: this promise lives for one interval, the gate wait for as long as the
            // wizard takes, so a leaked listener per poll unbounds the signal.
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

async function readGate(options: WaitForGateOptions): Promise<GateResponse> {
    const fetchImpl = options.fetchImpl ?? fetch
    const url = new URL('/orchestrator/gate', options.baseUrl)
    url.searchParams.set('service', options.service)
    const response = await fetchImpl(url, {
        signal: options.signal,
        headers: { accept: 'application/json' },
    })
    if (!response.ok) {
        throw new Error(`Orchestrator gate answered ${String(response.status)}`)
    }
    return (await response.json()) as GateResponse
}

/**
 * Block until the orchestrator releases `service`.
 *
 * Called before an app binds its port, so "the container is running" and "the
 * platform allows it to serve" are different states. Polling (not a long request)
 * keeps the orchestrator stateless and makes a restart of either side harmless.
 */
export async function waitForGate(
    options: WaitForGateOptions
): Promise<GateResponse> {
    const timeoutMs = options.timeoutMs ?? 120_000
    const intervalMs = options.intervalMs ?? 500
    let deadline = Date.now() + timeoutMs
    let reason = 'the orchestrator did not answer'
    let code: GateDenialCode | undefined

    while (Date.now() < deadline) {
        try {
            const decision = await readGate(options)
            if (decision.allowed) return decision
            reason = decision.reason ?? `phase ${decision.phase}`
            code = decision.code
            // Terminal, not transient: the node is configured, so waiting only
            // delays the caller's clean exit by the whole timeout.
            if (code === 'already-configured') {
                throw new GateTimeoutError(options.service, reason, code)
            }
            // An unknown resource is not a phase that can pass: the orchestrator answers the same thing
            // forever, so waiting turns a configuration bug (a typo, a resource removed from RANK_OF)
            // into a hang that looks like a slow boot.
            if (code === 'unknown-resource') {
                throw new GateTimeoutError(options.service, reason, code)
            }
            // The gate is closed because the OPERATOR has not acted yet
            // (`collecting`) or the node is not configured. A process that
            // exits here crash-loops for the whole wizard; it must wait for the
            // decision instead. Only infrastructure failures keep the deadline.
            if (code === 'not-yet' || code === 'unconfigured') {
                deadline = Number.POSITIVE_INFINITY
            }
        } catch (error) {
            if (error instanceof GateTimeoutError) throw error
            // An aborted wait is over. The deadline is lifted while the wizard is pending, so retrying a
            // fetch that rejects on the aborted signal would spin at full CPU forever.
            if (options.signal?.aborted) throw error
            reason = error instanceof Error ? error.message : String(error)
        }
        if (Date.now() + intervalMs >= deadline) break
        await sleep(intervalMs, options.signal)
    }

    throw new GateTimeoutError(options.service, reason, code)
}

/** Read the current status; `null` when the orchestrator is unreachable. */
export async function fetchStatus(
    baseUrl: string,
    fetchImpl: FetchLike = fetch,
    signal?: AbortSignal
): Promise<OrchestratorStatus | null> {
    try {
        const response = await fetchImpl(
            new URL('/orchestrator/status', baseUrl),
            {
                signal,
                headers: { accept: 'application/json' },
            }
        )
        if (!response.ok) return null
        return (await response.json()) as OrchestratorStatus
    } catch {
        return null
    }
}
