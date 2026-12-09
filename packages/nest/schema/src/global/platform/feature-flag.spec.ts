import { describe, expect, it } from 'vitest'

import {
    evaluateFeatureFlag,
    type FeatureFlagCandidate,
    type FeatureFlagEvaluationContext,
} from './feature-flag'

const KEY = 'checkout.v2'

const candidate = (
    overrides: Partial<FeatureFlagCandidate> = {}
): FeatureFlagCandidate => ({
    id: '11111111-1111-4111-8111-111111111111',
    key: KEY,
    kind: 'string',
    value: 'stored',
    enabled: true,
    scopeKind: 'platform',
    scopeRef: 'platform',
    projectId: null,
    environmentId: null,
    serviceId: null,
    priority: 0,
    rolloutPercentage: 100,
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

const context = (
    overrides: Partial<FeatureFlagEvaluationContext> = {}
): FeatureFlagEvaluationContext => ({
    organizationId: 'org-1',
    projectId: '22222222-2222-4222-8222-222222222222',
    environmentId: '33333333-3333-4333-8333-333333333333',
    serviceId: '44444444-4444-4444-8444-444444444444',
    ...overrides,
})

const projectCandidate = (overrides: Partial<FeatureFlagCandidate> = {}) =>
    candidate({
        scopeKind: 'project',
        scopeRef: '22222222-2222-4222-8222-222222222222',
        projectId: '22222222-2222-4222-8222-222222222222',
        value: 'project',
        ...overrides,
    })

const environmentCandidate = (overrides: Partial<FeatureFlagCandidate> = {}) =>
    candidate({
        scopeKind: 'environment',
        scopeRef: '33333333-3333-4333-8333-333333333333',
        environmentId: '33333333-3333-4333-8333-333333333333',
        value: 'environment',
        ...overrides,
    })

const serviceCandidate = (overrides: Partial<FeatureFlagCandidate> = {}) =>
    candidate({
        scopeKind: 'service',
        scopeRef: '44444444-4444-4444-8444-444444444444',
        serviceId: '44444444-4444-4444-8444-444444444444',
        value: 'service',
        ...overrides,
    })

describe('evaluateFeatureFlag scope precedence', () => {
    it('ranks service above environment above project above platform', () => {
        const evaluation = evaluateFeatureFlag(
            [
                candidate({ value: 'platform' }),
                projectCandidate(),
                environmentCandidate(),
                serviceCandidate(),
            ],
            context(),
            'fallback'
        )

        expect(evaluation.reason).toBe('matched')
        expect(evaluation.source).toBe('flag')
        expect(evaluation.value).toBe('service')
        expect(evaluation.scopeKind).toBe('service')
        expect(evaluation.flagId).toBe(serviceCandidate().id)
    })

    it('prefers the higher priority within one scope', () => {
        const evaluation = evaluateFeatureFlag(
            [
                candidate({
                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    priority: 1,
                    value: 'low',
                }),
                candidate({
                    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    priority: 9,
                    value: 'high',
                }),
            ],
            context(),
            'fallback'
        )

        expect(evaluation.value).toBe('high')
    })

    it('prefers the newer row when priority is equal', () => {
        const evaluation = evaluateFeatureFlag(
            [
                candidate({
                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    updatedAt: '2026-12-01T00:00:00.000Z',
                    value: 'old',
                }),
                candidate({
                    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    updatedAt: '2026-12-02T00:00:00.000Z',
                    value: 'new',
                }),
            ],
            context(),
            'fallback'
        )

        expect(evaluation.value).toBe('new')
    })

    it('breaks a full tie by ascending id', () => {
        const evaluation = evaluateFeatureFlag(
            [
                candidate({
                    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    value: 'second',
                }),
                candidate({
                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    value: 'first',
                }),
            ],
            context(),
            'fallback'
        )

        expect(evaluation.value).toBe('first')
    })

    it('does not match a scoped row when the context lacks that id', () => {
        const evaluation = evaluateFeatureFlag(
            [projectCandidate()],
            context({ projectId: undefined }),
            'fallback',
            KEY
        )

        expect(evaluation).toMatchObject({
            reason: 'unknown',
            source: 'fallback',
            value: 'fallback',
            flagId: null,
            scopeKind: null,
        })
    })
})

describe('evaluateFeatureFlag refusals', () => {
    it('honours a disabled row at the winning scope as a kill switch', () => {
        const evaluation = evaluateFeatureFlag(
            [
                candidate({ value: 'platform' }),
                environmentCandidate({ enabled: false, value: 'killed' }),
                projectCandidate(),
            ],
            context(),
            'fallback'
        )

        expect(evaluation).toMatchObject({
            reason: 'disabled',
            source: 'fallback',
            value: 'fallback',
            flagId: environmentCandidate().id,
            scopeKind: 'environment',
        })
        expect(evaluation.value).not.toBe('killed')
    })

    it('returns the fallback for a key with no rows', () => {
        const evaluation = evaluateFeatureFlag(
            [],
            context(),
            false,
            'unknown.key'
        )

        expect(evaluation).toEqual({
            key: 'unknown.key',
            value: false,
            kind: 'boolean',
            source: 'fallback',
            reason: 'unknown',
            flagId: null,
            scopeKind: null,
        })
    })

    it('never coerces a stored kind into the fallback kind', () => {
        const evaluation = evaluateFeatureFlag(
            [candidate({ kind: 'boolean', value: true })],
            context(),
            'fallback'
        )

        expect(evaluation).toMatchObject({
            reason: 'kind_mismatch',
            source: 'fallback',
            value: 'fallback',
            kind: 'string',
        })
    })

    it('accepts a json object only against a json fallback', () => {
        const stored = candidate({
            kind: 'json',
            value: { nested: true },
        })

        const matched = evaluateFeatureFlag([stored], context(), { seed: 1 })
        expect(matched).toMatchObject({
            reason: 'matched',
            source: 'flag',
            value: { nested: true },
            kind: 'json',
        })

        const refused = evaluateFeatureFlag([stored], context(), false)
        expect(refused).toMatchObject({
            reason: 'kind_mismatch',
            source: 'fallback',
            value: false,
        })
    })
})

describe('evaluateFeatureFlag rollout', () => {
    const rollout = (overrides: Partial<FeatureFlagCandidate> = {}) =>
        candidate({
            kind: 'boolean',
            value: true,
            rolloutPercentage: 50,
            ...overrides,
        })

    it('puts one subject in the same bucket on every call', () => {
        const first = evaluateFeatureFlag(
            [rollout()],
            context({ subjectId: 'subject-7' }),
            false
        )
        for (let attempt = 0; attempt < 5; attempt += 1) {
            expect(
                evaluateFeatureFlag(
                    [rollout()],
                    context({ subjectId: 'subject-7' }),
                    false
                )
            ).toEqual(first)
        }
    })

    it('produces both outcomes across a population (deterministic, not all-or-nothing)', () => {
        const reasons = Array.from(
            { length: 200 },
            (_, index) =>
                evaluateFeatureFlag(
                    [rollout()],
                    context({ subjectId: `subject-${String(index)}` }),
                    false
                ).reason
        )

        expect(reasons).toContain('matched')
        expect(reasons).toContain('rollout_excluded')
    })

    it('refuses a partial rollout without a subject instead of sharing one bucket', () => {
        const evaluation = evaluateFeatureFlag(
            [rollout()],
            context({ subjectId: undefined }),
            false
        )

        expect(evaluation).toMatchObject({
            reason: 'rollout_excluded',
            source: 'fallback',
            value: false,
            flagId: rollout().id,
        })
    })

    it('serves a full rollout without a subject', () => {
        const evaluation = evaluateFeatureFlag(
            [rollout({ rolloutPercentage: 100 })],
            context({ subjectId: undefined }),
            false
        )

        expect(evaluation.reason).toBe('matched')
        expect(evaluation.value).toBe(true)
    })
})
