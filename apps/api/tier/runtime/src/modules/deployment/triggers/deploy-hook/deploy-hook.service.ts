import { Context, Effect } from 'effect'

import type { DeploymentStatus } from '@deployer/runtime-contracts/modules/deployment/schemas'
import { verifyDeployHookToken } from '@deployer/shared/core/modules/secrets/deploy-hook-token'

import {
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'

import { DeploymentEventTriggerService } from '../deployment-event-trigger/deployment-event-trigger.service'
import {
    isServiceDraft,
    serviceDraftRefusal,
} from '../../rules/service-draft.guard'
import {
    DeploymentTriggerRegistry,
    type TriggerSourceServices,
} from '../deployment-trigger-registry/deployment-trigger-registry.service'
import {
    DeployHookLookupPort,
    SystemDeploymentsPort,
} from '../deployment-trigger.ports'
import {
    DeploymentTriggerEventStore,
    type DeploymentTriggerEventStoreRequirements,
} from '../trigger-event/trigger-event.store'

export type DeployHookResult =
    | {
          readonly outcome: 'queued'
          readonly deploymentId: string
          readonly deploymentStatus: DeploymentStatus
      }
    /** The caller is over budget; nothing was verified or queued. */
    | { readonly outcome: 'rate_limited'; readonly retryAfterMs: number }

export type DeployHookCall = {
    readonly serviceId: string
    readonly token: string | null
    /** Optional caller label stored with the deployment (a commit SHA, a run URL). */
    readonly tag?: string
    /** The target environment named by the caller; the runtime rejects a hook without one. */
    readonly environment?: string
    /**
     * Who is calling, for the anti-guessing budget (the request's client IP). Absent
     * is not "unlimited": an unattributed caller shares the `unknown` bucket.
     */
    readonly clientKey?: string
}

export type DeployHookServiceShape = {
    readonly dispatch: (
        call: DeployHookCall
    ) => Effect.Effect<
        DeployHookResult,
        unknown,
        | DeployHookLookupPort
        | DeploymentEventTriggerService
        | DeploymentTriggerRegistry
        | TriggerSourceServices
        | SystemDeploymentsPort
        | DeploymentTriggerEventStore
        | DeploymentTriggerEventStoreRequirements
    >
}

/** Per-service budget: a CI retries a deploy; it does not hammer one. */
const DEFAULT_LIMITS = { windowMs: 60_000, max: 30 } as const

type Budget = { allowed: true } | { allowed: false; retryAfterMs: number }

/** Sliding-window bookkeeping for one kind of key. Pure; the class owns the state. */
class SlidingWindow {
    private readonly hits = new Map<string, number[]>()

    constructor(
        private readonly max: number,
        private readonly windowMs: number,
        private readonly now: () => number = Date.now
    ) {}

    /** Counts one call for `key`; a refused call is not counted. */
    consume(key: string): Budget {
        const at = this.now()
        const recent = (this.hits.get(key) ?? []).filter(
            (hit) => at - hit < this.windowMs
        )
        if (recent.length >= this.max) {
            this.hits.set(key, recent)
            const oldest = recent[0] ?? at
            return {
                allowed: false,
                retryAfterMs: Math.max(0, this.windowMs - (at - oldest)),
            }
        }
        recent.push(at)
        this.hits.set(key, recent)
        return { allowed: true }
    }
}

/**
 * Verifies and dispatches a deploy-hook call (`DEPLOY-081`).
 *
 * ── THE ORDER IS THE SECURITY PROPERTY ───────────────────────────────────
 * Budget first (a brute force never reaches the database), then the service row,
 * then the token in constant time, then the SAME trigger registry and deployment
 * service the dashboard uses. Nothing about the deployment path is special-cased
 * for hooks, so a hook deploy cannot drift from an API deploy.
 *
 * ── TWO BUDGETS, NOT ONE ─────────────────────────────────────────────────
 * A per-service budget protects the workload from a loop; a per-client budget
 * protects the TOKEN from guessing. Keying only on the service would let an
 * attacker with many addresses try unlimited tokens; keying only on the address
 * would let one CI drain a service.
 */
export class DeployHookService extends Context.Service<
    DeployHookService,
    DeployHookServiceShape
>()('runtime/DeployHookService') {
    static readonly live = class DeployHookServiceImpl implements DeployHookServiceShape {
        private readonly perService: SlidingWindow
        private readonly perClient: SlidingWindow

        constructor(
            limits: { windowMs: number; max: number } = DEFAULT_LIMITS
        ) {
            this.perService = new SlidingWindow(limits.max, limits.windowMs)
            // Guessing a token is the cheaper attack to repeat, so it gets less room.
            this.perClient = new SlidingWindow(
                Math.max(1, Math.floor(limits.max / 3)),
                limits.windowMs
            )
        }

        dispatch(call: DeployHookCall) {
            return Effect.gen({ self: this }, function* () {
                const serviceBudget = this.perService.consume(call.serviceId)
                if (!serviceBudget.allowed) {
                    return {
                        outcome: 'rate_limited' as const,
                        retryAfterMs: serviceBudget.retryAfterMs,
                    }
                }
                const clientBudget = this.perClient.consume(
                    call.clientKey ?? 'unknown'
                )
                if (!clientBudget.allowed) {
                    return {
                        outcome: 'rate_limited' as const,
                        retryAfterMs: clientBudget.retryAfterMs,
                    }
                }

                const lookup = yield* DeployHookLookupPort
                // A rejected read is an infrastructure failure (a 500), not a 404: only a
                // MISSING row is the caller's answer.
                const service = yield* Effect.promise(() =>
                    lookup.findServiceDeployHook(call.serviceId)
                )
                if (!service) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${call.serviceId}' does not exist`,
                        })
                    )
                }

                // A wrong token and a revoked one get the SAME answer: telling them apart
                // would confirm which tokens were once valid.
                if (
                    call.token === null ||
                    !verifyDeployHookToken(
                        call.token,
                        service.deployHookTokenHash
                    )
                ) {
                    yield* Effect.logWarning(
                        `deploy hook refused for service ${service.id}: invalid or revoked token`
                    )
                    return yield* Effect.fail(
                        new RuntimeForbidden({
                            reason: 'Invalid or revoked deploy hook token',
                        })
                    )
                }
                if (!service.isActive) {
                    return yield* Effect.fail(
                        new RuntimeForbidden({ reason: 'Service is inactive' })
                    )
                }
                if (isServiceDraft(service.state)) {
                    return yield* Effect.fail(serviceDraftRefusal())
                }

                const trigger = yield* DeploymentEventTriggerService
                const dispatch = yield* trigger.dispatchAs(
                    {
                        provider: 'deploy-hook',
                        eventName: 'deploy',
                        payload: {
                            serviceId: service.id,
                            ...(call.tag === undefined
                                ? {}
                                : { tag: call.tag }),
                            ...(call.environment === undefined
                                ? {}
                                : { environment: call.environment }),
                        },
                    },
                    'system:deploy-hook',
                    call.tag ?? null
                )
                const deployment = dispatch.deployments[0]
                if (!dispatch.result.dispatched || deployment === undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason:
                                dispatch.result.reason ??
                                'The deploy hook produced no deployment',
                        })
                    )
                }
                // The audit entry: which service, which caller, which deployment.
                yield* Effect.logInfo(
                    `deploy hook queued deployment ${deployment.id} for service ` +
                        `${service.id} (client=${call.clientKey ?? 'unknown'}, ` +
                        `tag=${call.tag ?? 'none'})`
                )
                return {
                    outcome: 'queued' as const,
                    deploymentId: deployment.id,
                    deploymentStatus: deployment.status,
                }
            })
        }
    }
}
