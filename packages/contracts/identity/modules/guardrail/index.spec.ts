import { describe, expect, it } from 'vitest'

import {
    guardrailContract,
    guardrailDecisionLogContract,
    guardrailEvaluateContract,
    guardrailEvaluationInputSchema,
    guardrailPolicyBundleContract,
    guardrailPolicyBundleVerifyContract,
    guardrailPolicyCreateSchema,
    guardrailPolicyPatchSchema,
    guardrailSignedBundleSchema,
} from './index'

const openapiMetaOf = (contract: unknown) =>
    (
        contract as {
            '~orpc': {
                meta: { '~openapi': { method: string; path: string } }
            }
        }
    )['~orpc'].meta['~openapi']

describe('identity guardrail contracts', () => {
    it('exposes the policy, evaluation, bundle and decision routes', () => {
        expect(Object.keys(guardrailContract).sort()).toEqual(
            [
                'createPolicy',
                'decisionLog',
                'deletePolicy',
                'evaluate',
                'explain',
                'getPolicy',
                'listPolicies',
                'signedPolicyBundle',
                'updatePolicy',
                'verifyPolicyBundle',
            ].sort()
        )
        expect(openapiMetaOf(guardrailEvaluateContract)).toMatchObject({
            method: 'POST',
            path: '/authz/guardrails/evaluate',
        })
        expect(openapiMetaOf(guardrailPolicyBundleContract)).toMatchObject({
            method: 'GET',
            path: '/authz/policies/bundle',
        })
        expect(
            openapiMetaOf(guardrailPolicyBundleVerifyContract)
        ).toMatchObject({
            method: 'POST',
            path: '/authz/policies/bundle/verify',
        })
        expect(openapiMetaOf(guardrailDecisionLogContract)).toMatchObject({
            method: 'GET',
            path: '/authz/decisions',
        })
    })

    it('accepts the three policy effect bodies and rejects malformed requirements', () => {
        expect(
            guardrailPolicyCreateSchema.safeParse({
                mode: 'enforce',
                effect: 'deny',
                priority: 10,
                match: { permission: 'deployment:create' },
                condition: { environmentKind: { _eq: 'production' } },
                reason: 'production deploys need approval',
            }).success
        ).toBe(true)
        expect(
            guardrailPolicyCreateSchema.safeParse({
                mode: 'shadow',
                effect: 'require',
                match: {},
                requirements: [
                    {
                        kind: 'approval',
                        count: 2,
                        ttlSec: 900,
                        excludeRequester: true,
                    },
                ],
            }).success
        ).toBe(true)
        expect(
            guardrailPolicyCreateSchema.safeParse({
                mode: 'off',
                effect: 'limit',
                match: {},
                limit: { key: 'actor', max: 30, windowSec: 3_600 },
            }).success
        ).toBe(true)
        expect(
            guardrailPolicyCreateSchema.safeParse({
                mode: 'shadow',
                effect: 'require',
                match: {},
                requirements: [{ kind: 'step-up', maxAgeSec: 0, methods: [] }],
            }).success
        ).toBe(false)
        expect(
            guardrailPolicyCreateSchema.safeParse({
                mode: 'enforce',
                effect: 'deny',
                match: {},
            }).success
        ).toBe(false)
    })

    it('keeps patches sparse without injecting create defaults', () => {
        expect(guardrailPolicyPatchSchema.parse({ mode: 'enforce' })).toEqual({
            mode: 'enforce',
        })
        expect(
            guardrailPolicyPatchSchema.safeParse({ effect: 'allow' }).success
        ).toBe(false)
    })

    it('evaluation input defaults scope and never accepts an actor id', () => {
        const parsed = guardrailEvaluationInputSchema.parse({
            permission: 'deployment:create',
            actionType: 'deployment.create',
        })
        expect(parsed.scope).toEqual({ kind: 'platform' })
        expect(
            guardrailEvaluationInputSchema.safeParse({
                permission: 'deployment:create',
                actorId: 'forged',
            }).success
        ).toBe(false)
    })

    it('validates signed bundle shape and digest/signature lengths', () => {
        const bundle = {
            version: 1 as const,
            issuedAt: '2026-12-22T00:00:00.000Z',
            policies: [],
            digest: 'a'.repeat(64),
            signature: 'b'.repeat(64),
        }
        expect(guardrailSignedBundleSchema.safeParse(bundle).success).toBe(true)
        expect(
            guardrailSignedBundleSchema.safeParse({
                ...bundle,
                digest: 'short',
            }).success
        ).toBe(false)
    })
})
