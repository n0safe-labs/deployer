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

export type GateLogLevel = 'info' | 'warn'

export type GateLog = (
    level: GateLogLevel,
    message: string,
    fields: Record<string, unknown>
) => void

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
    /** Optional logger callback; callers such as the BFF bind their app/boot context here. */
    readonly log?: GateLog
    /** Test seams: override the timer/clock and jitter source. */
    readonly sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>
    readonly now?: () => number
    readonly random?: () => number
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
/** Backoff starts at `intervalMs` and doubles up to this ceiling. */
const GATE_MAX_BACKOFF_MS = 5_000
/** Repeated identical denials are summarized at most this often. */
const GATE_PERIODIC_LOG_MS = 30_000

function jitter(ms: number, random: () => number): number {
    const factor = 0.8 + random() * 0.4
    return Math.max(1, Math.round(ms * factor))
}

export async function waitForGate(
    options: WaitForGateOptions
): Promise<GateResponse> {
    const timeoutMs = options.timeoutMs ?? 120_000
    const intervalMs = Math.max(1, options.intervalMs ?? 500)
    const now = options.now ?? (() => Date.now())
    const random = options.random ?? Math.random
    const sleepFor = options.sleepImpl ?? sleep
    const log = options.log ?? (() => undefined)
    const startedAt = now()
    let deadline = startedAt + timeoutMs
    let reason = 'the orchestrator did not answer'
    let code: GateDenialCode | undefined
    let attempts = 0
    let backoffMs = intervalMs
    const maxBackoffMs = Math.max(GATE_MAX_BACKOFF_MS, intervalMs)
    let lastDenialKey: string | undefined
    let lastWaitLogAt = startedAt
    let deferredIndefinitely = false
    let phase: Phase | undefined

    log('info', 'gate wait started', {
        service: options.service,
        baseUrl: options.baseUrl,
        timeoutMs,
        intervalMs,
    })

    while (now() < deadline) {
        attempts += 1
        phase = undefined
        let denialKey: string | undefined
        let probeError = false
        try {
            const decision = await readGate(options)
            if (decision.allowed) {
                log('info', 'gate released', {
                    service: options.service,
                    phase: decision.phase,
                    attempts,
                    waitedMs: now() - startedAt,
                })
                return decision
            }
            reason = decision.reason ?? `phase ${decision.phase}`
            code = decision.code
            phase = decision.phase
            denialKey = `denied:${code ?? ''}:${decision.phase}:${reason}`
            // Terminal, not transient: the node is configured, so waiting only
            // delays the caller's clean exit by the whole timeout.
            const terminal = code === 'already-configured' || code === 'unknown-resource'
            if (terminal) {
                log('info', 'gate wait denied', {
                    service: options.service,
                    attempt: attempts,
                    phase,
                    code,
                    reason,
                    terminal: true,
                })
                throw new GateTimeoutError(options.service, reason, code)
            }
            // The gate is closed because the OPERATOR has not acted yet
            // (`collecting`) or the node is not configured. A process that
            // exits here crash-loops for the whole wizard; it must wait for the
            // decision instead. Only infrastructure failures keep the deadline.
            if (code === 'not-yet' || code === 'unconfigured') {
                if (!deferredIndefinitely) {
                    deferredIndefinitely = true
                    log('warn', 'gate wait deferring indefinitely', {
                        service: options.service,
                        attempts,
                        phase,
                        code,
                        reason,
                    })
                }
                deadline = Number.POSITIVE_INFINITY
            }
        } catch (error) {
            if (error instanceof GateTimeoutError) throw error
            // An aborted wait is over. The deadline is lifted while the wizard is pending, so retrying a
            // fetch that rejects on the aborted signal would spin at full CPU forever.
            if (options.signal?.aborted) throw error
            probeError = true
            reason = error instanceof Error ? error.message : String(error)
            denialKey = `error:${reason}`
        }

        const delay = jitter(Math.min(backoffMs, maxBackoffMs), random)
        backoffMs = Math.min(backoffMs * 2, maxBackoffMs)
        const fields = {
            service: options.service,
            attempt: attempts,
            ...(phase === undefined ? {} : { phase }),
            ...(code === undefined ? {} : { code }),
            reason,
            nextRetryMs: delay,
        }
        if (denialKey !== lastDenialKey) {
            log(probeError ? 'warn' : 'info', 'gate wait denied', fields)
            lastDenialKey = denialKey
            lastWaitLogAt = now()
        } else if (now() - lastWaitLogAt >= GATE_PERIODIC_LOG_MS) {
            log('info', 'gate wait still waiting', fields)
            lastWaitLogAt = now()
        }
        if (now() + delay >= deadline) break
        await sleepFor(delay, options.signal)
    }

    log('warn', 'gate wait timed out', {
        service: options.service,
        attempts,
        waitedMs: now() - startedAt,
        phase,
        code,
        reason,
    })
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
