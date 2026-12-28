import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it } from 'vitest'

import { planHashOf } from '../domain/canonical-json'
import { PlanActorMismatch } from '../domain/errors/plan-actor-mismatch.error'
import { PlanArgumentsMismatch } from '../domain/errors/plan-arguments-mismatch.error'
import { PlanCapabilityMismatch } from '../domain/errors/plan-capability-mismatch.error'
import { PlanExpired } from '../domain/errors/plan-expired.error'
import { PlanNotFound } from '../domain/errors/plan-not-found.error'
import { PlanOrganizationMismatch } from '../domain/errors/plan-organization-mismatch.error'
import { PlanReplay } from '../domain/errors/plan-replay.error'

import { CapabilityPlanStore, type CreatePlanInput } from './plan-store.service'

import type { JsonObject } from '../domain/capability'

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<unknown> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause)
}

const args: JsonObject = {
    deploymentId: 'dep-1',
    replicas: 2,
}

const input: CreatePlanInput = {
    capabilityId: 'deployments.scale',
    arguments: args,
    target: { deploymentId: 'dep-1' },
    actorId: 'user-1',
    organizationId: 'org-1',
}

const releaseSetInput: CreatePlanInput = {
    capabilityId: 'releaseSets.create',
    arguments: {
        serviceIds: ['svc-1', 'svc-2'],
        environment: 'production',
    },
    target: { serviceIds: ['svc-1', 'svc-2'] },
    actorId: 'user-1',
    organizationId: 'org-1',
}

function storeAt(now: () => number) {
    return new CapabilityPlanStore.live({ now, ttlMs: 300_000 })
}

describe('CapabilityPlanStore', () => {
    it('issues a new unique planHash for every issuance, with ISO bounded expiry', async () => {
        const now = 1_000
        const store = storeAt(() => now)
        const first = await Effect.runPromise(store.createOrRefresh(input))
        const second = await Effect.runPromise(store.createOrRefresh(input))

        expect(first.planHash).toMatch(/^[0-9a-f]{64}$/)
        expect(second.planHash).toMatch(/^[0-9a-f]{64}$/)
        expect(second.planHash).not.toBe(first.planHash)
        expect(first.expiresAt).toBe(new Date(now + 300_000).toISOString())
        expect(second.expiresAt).toBe(new Date(now + 300_000).toISOString())

        await Effect.runPromise(
            store.claim({ ...input, planHash: first.planHash })
        )
        const replay = await failureOf(
            store.claim({ ...input, planHash: first.planHash })
        )
        expect(replay).toBeInstanceOf(PlanReplay)

        await Effect.runPromise(
            store.claim({ ...input, planHash: second.planHash })
        )
        const secondReplay = await failureOf(
            store.claim({ ...input, planHash: second.planHash })
        )
        expect(secondReplay).toBeInstanceOf(PlanReplay)
    })

    it('binds the hash to canonical facts and the nonce', () => {
        const nonce = '11111111-1111-4111-8111-111111111111'
        const base = planHashOf(input, nonce)
        expect(base).toMatch(/^[0-9a-f]{64}$/)
        expect(planHashOf(input, nonce)).toBe(base)
        expect(
            planHashOf(input, '22222222-2222-4222-8222-222222222222')
        ).not.toBe(base)
        expect(planHashOf(input)).not.toBe(planHashOf(input))
        expect(
            planHashOf(
                {
                    ...input,
                    target: {
                        deploymentId: 'dep-1',
                        serviceIds: ['svc-1'],
                    },
                },
                nonce
            )
        ).not.toBe(base)
        expect(
            planHashOf(
                {
                    ...input,
                    actorId: 'user-2',
                },
                nonce
            )
        ).not.toBe(base)
    })

    it('refuses unknown, mismatched and expired plans with distinct typed errors', async () => {
        let now = 1_000
        const store = storeAt(() => now)
        const unknown = await failureOf(
            store.claim({ ...input, planHash: 'a'.repeat(64) })
        )
        expect(unknown).toBeInstanceOf(PlanNotFound)

        const plan = await Effect.runPromise(store.createOrRefresh(input))
        const wrongCapability = await failureOf(
            store.claim({
                ...input,
                capabilityId: 'deployments.trigger',
                planHash: plan.planHash,
            })
        )
        expect(wrongCapability).toBeInstanceOf(PlanCapabilityMismatch)

        const wrongArgs = await failureOf(
            store.claim({
                ...input,
                arguments: { deploymentId: 'dep-1', replicas: 3 },
                planHash: plan.planHash,
            })
        )
        expect(wrongArgs).toBeInstanceOf(PlanArgumentsMismatch)

        const wrongTarget = await failureOf(
            store.claim({
                ...input,
                target: {
                    deploymentId: 'dep-1',
                    serviceIds: ['svc-1'],
                },
                planHash: plan.planHash,
            })
        )
        expect(wrongTarget).toBeInstanceOf(PlanArgumentsMismatch)

        const wrongActor = await failureOf(
            store.claim({
                ...input,
                actorId: 'user-2',
                planHash: plan.planHash,
            })
        )
        expect(wrongActor).toBeInstanceOf(PlanActorMismatch)

        const wrongOrg = await failureOf(
            store.claim({
                ...input,
                organizationId: 'org-2',
                planHash: plan.planHash,
            })
        )
        expect(wrongOrg).toBeInstanceOf(PlanOrganizationMismatch)

        now += 300_001
        const expired = await failureOf(
            store.claim({ ...input, planHash: plan.planHash })
        )
        expect(expired).toBeInstanceOf(PlanExpired)
    })

    it('rejects claims until the exact expiry boundary and accepts just before it', async () => {
        let now = 1_000
        const store = storeAt(() => now)
        const fresh = await Effect.runPromise(store.createOrRefresh(input))
        const expiring = await Effect.runPromise(
            store.createOrRefresh({
                ...input,
                arguments: { deploymentId: 'dep-2', replicas: 2 },
                target: { deploymentId: 'dep-2' },
            })
        )

        now = Date.parse(fresh.expiresAt) - 1
        await Effect.runPromise(
            store.claim({ ...input, planHash: fresh.planHash })
        )

        now = Date.parse(expiring.expiresAt)
        const expired = await failureOf(
            store.claim({
                ...input,
                arguments: { deploymentId: 'dep-2', replicas: 2 },
                target: { deploymentId: 'dep-2' },
                planHash: expiring.planHash,
            })
        )
        expect(expired).toBeInstanceOf(PlanExpired)
    })

    it('replan after claim issues a new hash while the claimed plan stays replay-refused', async () => {
        let now = 1_000
        const store = storeAt(() => now)
        const first = await Effect.runPromise(store.createOrRefresh(input))
        await Effect.runPromise(
            store.claim({ ...input, planHash: first.planHash })
        )

        now = 250_000
        const second = await Effect.runPromise(store.createOrRefresh(input))
        expect(second.planHash).not.toBe(first.planHash)
        expect(second.expiresAt).toBe(new Date(now + 300_000).toISOString())

        const oldReplay = await failureOf(
            store.claim({ ...input, planHash: first.planHash })
        )
        expect(oldReplay).toBeInstanceOf(PlanReplay)

        await Effect.runPromise(
            store.claim({ ...input, planHash: second.planHash })
        )
    })

    it('does not refresh the expiry of an older plan when replanning', async () => {
        let now = 1_000
        const store = storeAt(() => now)
        const first = await Effect.runPromise(store.createOrRefresh(input))
        expect(first.expiresAt).toBe(new Date(301_000).toISOString())

        now = 200_000
        const second = await Effect.runPromise(store.createOrRefresh(input))
        expect(second.planHash).not.toBe(first.planHash)
        expect(second.expiresAt).toBe(new Date(500_000).toISOString())

        now = 301_000
        const expired = await failureOf(
            store.claim({ ...input, planHash: first.planHash })
        )
        expect(expired).toBeInstanceOf(PlanExpired)

        await Effect.runPromise(
            store.claim({ ...input, planHash: second.planHash })
        )
    })

    it('allows exactly one success under concurrent claims of the same planHash', async () => {
        const store = storeAt(() => 1_000)
        const plan = await Effect.runPromise(store.createOrRefresh(input))

        const exits = await Promise.all([
            Effect.runPromiseExit(
                store.claim({ ...input, planHash: plan.planHash })
            ),
            Effect.runPromiseExit(
                store.claim({ ...input, planHash: plan.planHash })
            ),
        ])
        expect(exits.filter(Exit.isSuccess)).toHaveLength(1)
        const failures = exits
            .filter((exit) => Exit.isFailure(exit))
            .map((exit) => Cause.squash(exit.cause))
        expect(failures).toHaveLength(1)
        expect(failures[0]).toBeInstanceOf(PlanReplay)
    })

    it('does not re-enable a plan when replan and claim run concurrently', async () => {
        const store = storeAt(() => 1_000)
        const first = await Effect.runPromise(store.createOrRefresh(input))

        const [claimExit, replan] = await Promise.all([
            Effect.runPromiseExit(
                store.claim({ ...input, planHash: first.planHash })
            ),
            Effect.runPromise(store.createOrRefresh(input)),
        ])
        expect(Exit.isSuccess(claimExit)).toBe(true)
        expect(replan.planHash).not.toBe(first.planHash)

        const replay = await failureOf(
            store.claim({ ...input, planHash: first.planHash })
        )
        expect(replay).toBeInstanceOf(PlanReplay)
        await Effect.runPromise(
            store.claim({ ...input, planHash: replan.planHash })
        )
    })

    it('invalidates plans across a new store instance (restart)', async () => {
        const store = storeAt(() => 1_000)
        const first = await Effect.runPromise(store.createOrRefresh(input))
        const restarted = storeAt(() => 1_000)

        const lost = await failureOf(
            restarted.claim({ ...input, planHash: first.planHash })
        )
        expect(lost).toBeInstanceOf(PlanNotFound)

        const replanned = await Effect.runPromise(
            restarted.createOrRefresh(input)
        )
        expect(replanned.planHash).not.toBe(first.planHash)
    })

    it('validates array target ids canonically and refuses mismatched targets', async () => {
        const store = storeAt(() => 1_000)
        const plan = await Effect.runPromise(
            store.createOrRefresh(releaseSetInput)
        )

        const swapped = await failureOf(
            store.claim({
                ...releaseSetInput,
                target: { serviceIds: ['svc-2', 'svc-1'] },
                planHash: plan.planHash,
            })
        )
        expect(swapped).toBeInstanceOf(PlanArgumentsMismatch)

        await Effect.runPromise(
            store.claim({ ...releaseSetInput, planHash: plan.planHash })
        )
    })

    it('bounds the in-memory map by evicting the oldest plan', async () => {
        const now = 1_000
        const store = new CapabilityPlanStore.live({
            now: () => now,
            ttlMs: 300_000,
            maxPlans: 2,
        })
        const first = await Effect.runPromise(store.createOrRefresh(input))
        const second = await Effect.runPromise(store.createOrRefresh(input))
        const third = await Effect.runPromise(store.createOrRefresh(input))

        const evicted = await failureOf(
            store.claim({ ...input, planHash: first.planHash })
        )
        expect(evicted).toBeInstanceOf(PlanNotFound)
        await Effect.runPromise(
            store.claim({ ...input, planHash: second.planHash })
        )
        await Effect.runPromise(
            store.claim({ ...input, planHash: third.planHash })
        )
    })

    it('evicts distinct same-facts plans under maxPlans=1', async () => {
        const now = 1_000
        const store = new CapabilityPlanStore.live({
            now: () => now,
            ttlMs: 300_000,
            maxPlans: 1,
        })
        const first = await Effect.runPromise(store.createOrRefresh(input))
        const second = await Effect.runPromise(store.createOrRefresh(input))
        expect(second.planHash).not.toBe(first.planHash)

        const evicted = await failureOf(
            store.claim({ ...input, planHash: first.planHash })
        )
        expect(evicted).toBeInstanceOf(PlanNotFound)
        await Effect.runPromise(
            store.claim({ ...input, planHash: second.planHash })
        )
    })
})
