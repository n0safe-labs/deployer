import { Context, Effect } from 'effect'

import { canonicalJson, planHashOf } from '../domain/canonical-json'
import { PlanActorMismatch } from '../domain/errors/plan-actor-mismatch.error'
import { PlanArgumentsMismatch } from '../domain/errors/plan-arguments-mismatch.error'
import { PlanCapabilityMismatch } from '../domain/errors/plan-capability-mismatch.error'
import { PlanExpired } from '../domain/errors/plan-expired.error'
import { PlanNotFound } from '../domain/errors/plan-not-found.error'
import { PlanOrganizationMismatch } from '../domain/errors/plan-organization-mismatch.error'
import { PlanReplay } from '../domain/errors/plan-replay.error'

import type { JsonObject } from '../domain/capability'
import type { CapabilityTarget } from '../domain/target'

export type CapabilityPlanStoreOptions = {
    readonly ttlMs?: number
    readonly now?: () => number
    readonly maxPlans?: number
}

export type CreatePlanInput = {
    readonly capabilityId: string
    readonly arguments: JsonObject
    readonly target: CapabilityTarget
    readonly actorId: string
    readonly organizationId: string
}

export type ClaimPlanInput = CreatePlanInput & {
    readonly planHash: string
}

export type CreatedPlan = {
    readonly planHash: string
    readonly expiresAt: string
}

export type PlanClaimError =
    | PlanNotFound
    | PlanCapabilityMismatch
    | PlanActorMismatch
    | PlanOrganizationMismatch
    | PlanArgumentsMismatch
    | PlanReplay
    | PlanExpired

export type CapabilityPlanStoreShape = {
    readonly createOrRefresh: (
        input: CreatePlanInput
    ) => Effect.Effect<CreatedPlan>
    readonly claim: (
        input: ClaimPlanInput
    ) => Effect.Effect<void, PlanClaimError>
}

type StoredPlan = {
    readonly planHash: string
    readonly capabilityId: string
    readonly arguments: JsonObject
    readonly target: CapabilityTarget
    readonly actorId: string
    readonly organizationId: string
    readonly expiresAtMs: number
    used: boolean
}

/**
 * In-memory, bounded, single-use confirmation plans.
 *
 * Every `createOrRefresh` call (the historical method name) issues a NEW unique
 * planHash bound to actor, organization, capability, exact arguments and target
 * plus a fresh random nonce. Replanning never overwrites or resets an existing
 * entry: a claimed/executed plan stays used and replay-refused, each issued
 * plan keeps its own fixed expiry (no refresh of older plans), and a new plan
 * must be approved under its own hash. Nothing is written to disk and nothing
 * is executed here.
 */
export class CapabilityPlanStore extends Context.Service<
    CapabilityPlanStore,
    CapabilityPlanStoreShape
>()('agent/CapabilityPlanStore') {
    static readonly live = class CapabilityPlanStoreImpl implements CapabilityPlanStoreShape {
        private readonly plans = new Map<string, StoredPlan>()
        private readonly ttlMs: number
        private readonly now: () => number
        private readonly maxPlans: number

        constructor(options: CapabilityPlanStoreOptions = {}) {
            this.ttlMs = options.ttlMs ?? 300_000
            this.now = options.now ?? Date.now
            this.maxPlans = options.maxPlans ?? 1_000
        }

        createOrRefresh(input: CreatePlanInput): Effect.Effect<CreatedPlan> {
            return Effect.sync(() => {
                const now = this.now()
                const planHash = planHashOf(input)
                const expiresAtMs = now + this.ttlMs
                this.plans.set(planHash, {
                    planHash,
                    capabilityId: input.capabilityId,
                    arguments: input.arguments,
                    target: input.target,
                    actorId: input.actorId,
                    organizationId: input.organizationId,
                    expiresAtMs,
                    used: false,
                })
                while (this.plans.size > this.maxPlans) {
                    const oldest = this.plans.keys().next().value
                    if (oldest === undefined) break
                    this.plans.delete(oldest)
                }
                return {
                    planHash,
                    expiresAt: new Date(expiresAtMs).toISOString(),
                }
            })
        }

        claim(input: ClaimPlanInput): Effect.Effect<void, PlanClaimError> {
            return Effect.suspend((): Effect.Effect<void, PlanClaimError> => {
                const plan = this.plans.get(input.planHash)
                if (plan === undefined) {
                    return Effect.fail(
                        new PlanNotFound({ planHash: input.planHash })
                    )
                }
                if (plan.capabilityId !== input.capabilityId) {
                    return Effect.fail(
                        new PlanCapabilityMismatch({
                            planHash: input.planHash,
                        })
                    )
                }
                if (plan.actorId !== input.actorId) {
                    return Effect.fail(
                        new PlanActorMismatch({ planHash: input.planHash })
                    )
                }
                if (plan.organizationId !== input.organizationId) {
                    return Effect.fail(
                        new PlanOrganizationMismatch({
                            planHash: input.planHash,
                        })
                    )
                }
                if (
                    canonicalJson(plan.arguments) !==
                        canonicalJson(input.arguments) ||
                    canonicalJson(plan.target) !== canonicalJson(input.target)
                ) {
                    return Effect.fail(
                        new PlanArgumentsMismatch({
                            planHash: input.planHash,
                        })
                    )
                }
                if (plan.used) {
                    return Effect.fail(
                        new PlanReplay({ planHash: input.planHash })
                    )
                }
                if (this.now() >= plan.expiresAtMs) {
                    return Effect.fail(
                        new PlanExpired({
                            planHash: input.planHash,
                            expiresAt: new Date(plan.expiresAtMs).toISOString(),
                        })
                    )
                }
                plan.used = true
                return Effect.void
            })
        }
    }
}
