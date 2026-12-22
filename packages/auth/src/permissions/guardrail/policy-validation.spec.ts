import { describe, expect, it } from 'vitest'

import {
    expandPermissionPattern,
    guardrailValidationSummary,
    validateGuardrailPolicyDraft,
    validateStoredGuardrailPolicy,
} from './policy-validation'

const deny = {
    id: 'deny-prod-deploy',
    mode: 'enforce',
    effect: 'deny',
    priority: 100,
    match: {
        permission: 'deployment:*',
        risk: 'destructive',
        scopeKind: ['project', 'environment'],
    },
    condition: { environmentKind: { _eq: 'production' } },
    requirements: { reason: 'production deploys need review' },
    limit: null,
    enabled: true,
    builtin: false,
}

const requirePolicy = {
    id: 'require-critical',
    mode: 'shadow',
    effect: 'require',
    priority: 10,
    match: {},
    condition: null,
    requirements: {
        requirements: [
            { kind: 'step-up', maxAgeSec: 300, methods: ['passkey'] },
            {
                kind: 'approval',
                count: 2,
                ttlSec: 900,
                excludeRequester: true,
            },
            { kind: 'reason', minLength: 10 },
            { kind: 'cooldown', seconds: 60 },
        ],
    },
    limit: null,
    enabled: true,
    builtin: true,
}

const limitPolicy = {
    id: 'limit-deploy-rate',
    mode: 'enforce',
    effect: 'limit',
    priority: 5,
    match: { permission: 'deployment:create' },
    condition: null,
    requirements: null,
    limit: { key: 'actor', max: 30, windowSec: 3_600 },
    enabled: true,
    builtin: false,
}

const issuesOf = (input: unknown) => {
    const result = validateStoredGuardrailPolicy(input)
    expect(result.ok).toBe(false)
    return result.ok ? [] : result.issues
}

describe('guardrail stored policy validation', () => {
    it('accepts deny, require and limit policies and normalizes their fields', () => {
        const denyResult = validateStoredGuardrailPolicy(deny)
        expect(denyResult.ok).toBe(true)
        if (denyResult.ok) {
            expect(denyResult.value).toMatchObject({
                id: 'deny-prod-deploy',
                mode: 'enforce',
                effect: 'deny',
                requirements: { reason: 'production deploys need review' },
                limit: null,
            })
        }

        const requireResult = validateStoredGuardrailPolicy(requirePolicy)
        expect(requireResult.ok).toBe(true)
        if (requireResult.ok) {
            expect(requireResult.value.requirements).toEqual(
                requirePolicy.requirements
            )
            expect(requireResult.value.builtin).toBe(true)
        }

        const limitResult = validateStoredGuardrailPolicy(limitPolicy)
        expect(limitResult.ok).toBe(true)
        if (limitResult.ok) {
            expect(limitResult.value.limit).toEqual(limitPolicy.limit)
        }
    })

    it('reports typed issues for invalid mode, effect, priority and id', () => {
        const issues = issuesOf({
            ...deny,
            id: '',
            mode: 'sometimes',
            effect: 'allow',
            priority: 10_001,
        })
        expect(issues).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: 'id', code: 'length' }),
                expect.objectContaining({ path: 'mode', code: 'enum' }),
                expect.objectContaining({ path: 'effect', code: 'enum' }),
                expect.objectContaining({ path: 'priority', code: 'range' }),
            ])
        )
        expect(
            validateStoredGuardrailPolicy({ ...deny, priority: -1 }).ok
        ).toBe(false)
        expect(
            validateStoredGuardrailPolicy({ ...deny, priority: 1.5 }).ok
        ).toBe(false)
    })

    it('requires a bounded deny reason and rejects a deny limit', () => {
        const missingReason = issuesOf({
            ...deny,
            requirements: { reason: '   ' },
        })
        expect(missingReason).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: 'requirements.reason',
                    code: 'missing',
                }),
            ])
        )

        const longReason = issuesOf({
            ...deny,
            requirements: { reason: 'x'.repeat(501) },
        })
        expect(longReason).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: 'requirements.reason',
                    code: 'length',
                }),
            ])
        )

        const withLimit = issuesOf({
            ...deny,
            limit: { key: 'actor', max: 1, windowSec: 60 },
        })
        expect(withLimit).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: 'limit', code: 'shape' }),
            ])
        )
    })

    it('validates requirement shapes and bounds', () => {
        const issues = issuesOf({
            ...requirePolicy,
            requirements: {
                requirements: [
                    { kind: 'step-up', maxAgeSec: 0, methods: [] },
                    {
                        kind: 'approval',
                        count: 11,
                        ttlSec: 0,
                        excludeRequester: 'yes',
                    },
                    { kind: 'reason', minLength: 0 },
                    { kind: 'cooldown', seconds: 86_401 },
                ],
            },
        })
        expect(issues).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: 'requirements.requirements[0].maxAgeSec',
                    code: 'range',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[0].methods',
                    code: 'type',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[1].count',
                    code: 'range',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[1].ttlSec',
                    code: 'range',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[1].excludeRequester',
                    code: 'type',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[2].minLength',
                    code: 'range',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[3].seconds',
                    code: 'range',
                }),
            ])
        )
    })

    it('rejects duplicate requirement kinds, unknown kinds and unknown fields', () => {
        const issues = issuesOf({
            ...requirePolicy,
            requirements: {
                requirements: [
                    { kind: 'reason', minLength: 2 },
                    { kind: 'reason', minLength: 5 },
                    { kind: 'magic' },
                    { kind: 'cooldown', seconds: 10, extra: true },
                ],
            },
        })
        expect(issues).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: 'requirements.requirements[1].kind',
                    code: 'shape',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[2].kind',
                    code: 'enum',
                }),
                expect.objectContaining({
                    path: 'requirements.requirements[3].extra',
                    code: 'unexpected',
                }),
            ])
        )
        expect(
            validateStoredGuardrailPolicy({ ...requirePolicy, extra: 1 }).ok
        ).toBe(false)
    })

    it('validates limit key and bounds', () => {
        const issues = issuesOf({
            ...limitPolicy,
            limit: { key: 'galaxy', max: 0, windowSec: 3_000_000 },
        })
        expect(issues).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ path: 'limit.key', code: 'enum' }),
                expect.objectContaining({ path: 'limit.max', code: 'range' }),
                expect.objectContaining({
                    path: 'limit.windowSec',
                    code: 'range',
                }),
            ])
        )
        expect(
            validateStoredGuardrailPolicy({
                ...limitPolicy,
                limit: { key: 'actor', max: 1, windowSec: 60, extra: true },
            }).ok
        ).toBe(false)
    })

    it('validates match shape and permission patterns', () => {
        const issues = issuesOf({
            ...deny,
            match: {
                permission: ['deployment:*', 'not a permission'],
                risk: 'supercritical',
                scopeKind: 'galaxy',
                credential: '',
                unknownField: 'x',
            },
        })
        expect(issues).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: 'match.permission[1]',
                    code: 'shape',
                }),
                expect.objectContaining({
                    path: 'match.risk',
                    code: 'enum',
                }),
                expect.objectContaining({
                    path: 'match.scopeKind',
                    code: 'enum',
                }),
                expect.objectContaining({
                    path: 'match.credential',
                    code: 'length',
                }),
                expect.objectContaining({
                    path: 'match.unknownField',
                    code: 'unexpected',
                }),
            ])
        )
        expect(validateStoredGuardrailPolicy({ ...deny, match: [] }).ok).toBe(
            false
        )
    })

    it('validates the condition as a bounded DFilter', () => {
        expect(
            validateStoredGuardrailPolicy({ ...deny, condition: {} }).ok
        ).toBe(false)
        expect(
            validateStoredGuardrailPolicy({
                ...deny,
                condition: { environmentKind: { _eq: 'production' } },
            }).ok
        ).toBe(true)
        expect(
            validateStoredGuardrailPolicy({
                ...deny,
                condition: {
                    environmentKind: { _eq: 'production', _neq: 'dev' },
                },
            }).ok
        ).toBe(false)
        expect(
            validateStoredGuardrailPolicy({
                ...deny,
                condition: 'not-an-object',
            }).ok
        ).toBe(false)
    })

    it('validates drafts without requiring an id or builtin flag', () => {
        const result = validateGuardrailPolicyDraft({
            mode: 'shadow',
            effect: 'deny',
            priority: 100,
            match: {},
            condition: null,
            requirements: { reason: 'blocked' },
            limit: null,
            enabled: true,
        })
        expect(result.ok).toBe(true)
        expect(validateGuardrailPolicyDraft({ ...deny }).ok).toBe(false)
    })

    it('formats a compact summary and expands permission patterns', () => {
        const result = validateGuardrailPolicyDraft({ mode: 'bad' })
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(guardrailValidationSummary(result.issues)).toContain('mode')
        }
        expect(expandPermissionPattern('deployment:*')).toContain(
            'deployment:create'
        )
        expect(expandPermissionPattern('deployment:create')).toEqual([
            'deployment:create',
        ])
        expect(expandPermissionPattern('nonsense:action')).toEqual([])
        expect(expandPermissionPattern('*').length).toBeGreaterThan(0)
    })
})
