import { describe, expect, it } from 'vitest'

import {
    serviceRuntimeApplyEnvironmentChangesBodySchema,
    serviceRuntimeApplyEnvironmentChangesResultSchema,
    serviceRuntimeImageUpdateSchema,
    serviceRuntimePlacementConfigSchema,
    serviceRuntimeSaveBodySchema,
    serviceRuntimeUpdateConfigSchema,
} from '@deployer/bff-contracts'

/**
 * FEAT-045: the advanced-scheduling save contract. The form and the BFF mapper
 * are both bounded by these schemas, so an out-of-range value must fail here
 * before it can reach `builderConfig`.
 */
describe('advanced scheduling save contract (FEAT-045)', () => {
    it('accepts the full bounded shape', () => {
        const parsed = serviceRuntimeSaveBodySchema.safeParse({
            placement: {
                constraints: [
                    'node.labels.zone == eu-west',
                    'node.role != manager',
                ],
                strategy: 'spread',
            },
            updateConfig: {
                parallelism: 1,
                delayMs: 0,
                monitorMs: 3_600_000,
                order: 'start-first',
                failureAction: 'continue',
                maxFailureRatio: 1,
            },
            stopGraceSeconds: 600,
        })

        expect(parsed.success).toBe(true)
    })

    it('refuses more than 20 constraints, an empty one and one over 300 characters', () => {
        const many = Array.from(
            { length: 21 },
            (_, index) => `node.labels.x${String(index)} == y`
        )

        expect(
            serviceRuntimePlacementConfigSchema.safeParse({
                constraints: many,
            }).success
        ).toBe(false)
        expect(
            serviceRuntimePlacementConfigSchema.safeParse({
                constraints: [''],
            }).success
        ).toBe(false)
        expect(
            serviceRuntimePlacementConfigSchema.safeParse({
                constraints: ['a'.repeat(301)],
            }).success
        ).toBe(false)
        expect(
            serviceRuntimePlacementConfigSchema.safeParse({
                constraints: ['node.labels.zone == eu-west'],
                strategy: 'packed',
            }).success
        ).toBe(false)
    })

    it('bounds every update knob', () => {
        const update = serviceRuntimeUpdateConfigSchema

        expect(update.safeParse({ parallelism: 0 }).success).toBe(false)
        expect(update.safeParse({ parallelism: 101 }).success).toBe(false)
        expect(update.safeParse({ delayMs: -1 }).success).toBe(false)
        expect(update.safeParse({ delayMs: 3_600_001 }).success).toBe(false)
        expect(update.safeParse({ monitorMs: -1 }).success).toBe(false)
        expect(update.safeParse({ order: 'sideways' }).success).toBe(false)
        expect(update.safeParse({ failureAction: 'explode' }).success).toBe(
            false
        )
        expect(update.safeParse({ maxFailureRatio: -0.01 }).success).toBe(false)
        expect(update.safeParse({ maxFailureRatio: 1.01 }).success).toBe(false)
    })

    it('bounds the stop grace to 0-600 seconds', () => {
        expect(
            serviceRuntimeSaveBodySchema.safeParse({ stopGraceSeconds: -1 })
                .success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({ stopGraceSeconds: 601 })
                .success
        ).toBe(false)
        expect(
            serviceRuntimeSaveBodySchema.safeParse({ stopGraceSeconds: 0 })
                .success
        ).toBe(true)
    })
})

/**
 * Applying saved environment changes: the screen sends the environment it edited
 * and the BFF answers with the release it queued. An empty environment value
 * would resolve nothing, so the body refuses it; the result carries the release
 * id, its status, the environment name and how many env keys differed.
 */
describe('apply environment changes contract', () => {
    it('accepts a non-empty environmentId', () => {
        expect(
            serviceRuntimeApplyEnvironmentChangesBodySchema.safeParse({
                environmentId: '44444444-4444-4444-8444-444444444444',
            }).success
        ).toBe(true)
    })

    it('refuses an empty environmentId', () => {
        expect(
            serviceRuntimeApplyEnvironmentChangesBodySchema.safeParse({
                environmentId: '',
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeApplyEnvironmentChangesBodySchema.safeParse({})
                .success
        ).toBe(false)
    })

    it('accepts the result shape', () => {
        const parsed =
            serviceRuntimeApplyEnvironmentChangesResultSchema.safeParse({
                releaseId: '33333333-3333-4333-8333-333333333333',
                status: 'queued',
                environment: 'Production',
                affectedKeys: 2,
                message:
                    "Redeployed the release in force for 'Production'; no build ran.",
            })

        expect(parsed.success).toBe(true)
    })

    it('refuses a negative affected-key count', () => {
        expect(
            serviceRuntimeApplyEnvironmentChangesResultSchema.safeParse({
                releaseId: '33333333-3333-4333-8333-333333333333',
                status: 'queued',
                environment: 'Production',
                affectedKeys: -1,
                message: 'Redeployed',
            }).success
        ).toBe(false)
    })
})

describe('image update comparison contract (E10)', () => {
    const base = {
        serviceId: '11111111-1111-4111-8111-111111111111',
        image: 'ghcr.io/acme/app:latest',
        runningDigest: `sha256:${'a'.repeat(64)}`,
        registryDigest: `sha256:${'b'.repeat(64)}`,
        verdict: 'update_available',
        source: 'registry',
        reason: null,
        checkedAt: '2026-01-05T12:00:00.000Z',
    }

    it('accepts each verdict with an honest source', () => {
        expect(serviceRuntimeImageUpdateSchema.safeParse(base).success).toBe(
            true
        )
        expect(
            serviceRuntimeImageUpdateSchema.safeParse({
                ...base,
                verdict: 'unknown',
                source: 'none',
                registryDigest: null,
                reason: 'the registry answered 401',
            }).success
        ).toBe(true)
        expect(
            serviceRuntimeImageUpdateSchema.safeParse({
                ...base,
                verdict: 'current',
                source: 'pinned_reference',
            }).success
        ).toBe(true)
    })

    it('refuses an invented verdict or source', () => {
        expect(
            serviceRuntimeImageUpdateSchema.safeParse({
                ...base,
                verdict: 'probably-current',
            }).success
        ).toBe(false)
        expect(
            serviceRuntimeImageUpdateSchema.safeParse({
                ...base,
                source: 'guess',
            }).success
        ).toBe(false)
    })
})
