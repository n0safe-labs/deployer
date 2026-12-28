import { apiServiceUrl, type ApiServiceName } from '@deployer/env'

import type { FetchLike } from '../client/client'
import type { Phase } from '../phase/phase'

/**
 * The services that must answer `/health/ready` before the tier may run.
 *
 * The same set `gateFor` releases in `ready`: the phase names who may start,
 * this names who finished. `runner.spec.ts` keeps the two lists identical.
 */
export const PROBED_SERVICES = [
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
    'jobs',
    'agent',
] as const satisfies readonly ApiServiceName[]

export type ProbedService = (typeof PROBED_SERVICES)[number]

/** One boolean per probed service: did its readiness endpoint answer 200? */
export type ServiceHealth = Readonly<Record<ProbedService, boolean>>

export interface HealthSignal {
    readonly phase: Phase
    readonly healthy: ServiceHealth
}

/** Where a service publishes readiness, e.g. `http://svc-health:3101/health/ready`. */
export function serviceHealthUrl(name: ProbedService): string {
    return `${apiServiceUrl(name)}/health/ready`
}

export function allHealthy(healthy: ServiceHealth): boolean {
    return PROBED_SERVICES.every((name) => healthy[name])
}

/**
 * The phase a health signal moves the orchestrator to (or the same phase).
 *
 * Only `ready` reacts: it is the phase where the services start, so their health
 * is the signal to release the BFF. `launching` waits for the setup/infra signal
 * instead — services answering early must not skip it.
 */
export function nextPhaseFromHealth({ phase, healthy }: HealthSignal): Phase {
    return phase === 'ready' && allHealthy(healthy) ? 'running' : phase
}

export type ProbeEvent =
    | { readonly service: ProbedService; readonly ok: true }
    | {
          readonly service: ProbedService
          readonly ok: false
          readonly status?: number
          readonly error?: string
      }

/**
 * Ask every service for readiness, in parallel, with a bounded timeout.
 *
 * A slow or throwing probe is `false`, never an error: the caller is a loop that
 * tries again, so an unreachable service is just "not yet". An optional
 * `onProbe` callback exposes each outcome (including the failure reason) without
 * changing the boolean verdict.
 */
export async function probeServices(
    fetchImpl: FetchLike = fetch,
    timeoutMs = 2_000,
    onProbe?: (event: ProbeEvent) => void
): Promise<ServiceHealth> {
    const results = await Promise.all(
        PROBED_SERVICES.map(async (name) => {
            let event: ProbeEvent
            try {
                const response = await fetchImpl(serviceHealthUrl(name), {
                    signal: AbortSignal.timeout(timeoutMs),
                })
                // The verdict is the status code; the body is never read.
                void response.body?.cancel().catch(() => undefined)
                event = response.ok
                    ? { service: name, ok: true }
                    : {
                          service: name,
                          ok: false,
                          status: response.status,
                          error: `HTTP ${String(response.status)}`,
                      }
            } catch (error) {
                event = {
                    service: name,
                    ok: false,
                    error:
                        error instanceof Error ? error.message : String(error),
                }
            }
            onProbe?.(event)
            return [name, event.ok] as const
        })
    )
    return Object.fromEntries(results) as ServiceHealth
}
