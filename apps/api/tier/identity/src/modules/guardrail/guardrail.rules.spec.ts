import { describe, expect, it } from 'vitest'

import { Actor } from '@n0safe-labs/effect-core'

import {
    evaluateGuardrails,
    type GuardrailContext,
    type GuardrailPolicy,
    type GuardrailVerdict,
} from '@deployer/auth/permissions'

import {
    approvalRequirementFor,
    combineGuardrailDecision,
    grantSummaryOf,
    guardrailContextOf,
    guardrailDecisionRecord,
    guardrailPolicyFromRow,
    guardrailPolicyFromStored,
    guardrailPolicyView,
    resolutionRequestOf,
    scrubGuardrailReason,
    storedMatchToWhen,
} from './guardrail.rules'

const policyContext = (): GuardrailContext => ({
    permission: 'deployment:create',
    risk: 'destructive',
    scope: { kind: 'project', id: 'p-1' },
    actor: {
        id: 'requester',
        principal: 'user',
        credential: 'session',
        aal: 3,
        stepUpAgeSec: 10,
    },
    facts: { environmentKind: 'production' },
    now: 0,
})

const denyPolicy: GuardrailPolicy = {
    id: 'deny-prod',
    mode: 'enforce',
    when: { environmentKind: { _eq: 'production' } },
    verdict: { kind: 'deny', reason: 'production deploys are blocked' },
}

const shadowPolicy: GuardrailPolicy = {
    ...denyPolicy,
    id: 'shadow-deny-prod',
    mode: 'shadow',
}

const grant = (allowed = true) => ({
    allowed,
    code: allowed ? 'allowed' : 'no-grant',
    reason: allowed ? 'granted by role' : 'no grant matches',
})

describe('guardrail stored row rules', () => {
    it('maps match dimensions and condition into one ANDed DFilter', () => {
        const when = storedMatchToWhen(
            {
                permission: 'deployment:*',
                risk: 'destructive',
                scopeKind: ['project', 'environment'],
                credential: 'api_token',
            },
            { environmentKind: { _eq: 'production' } }
        )
        expect(when).toMatchObject({
            _and: [
                {},
                { risk: { _eq: 'destructive' } },
                { scopeKind: { _in: ['project', 'environment'] } },
                { credential: { _eq: 'api_token' } },
                { environmentKind: { _eq: 'production' } },
            ],
        })
        const andClauses = (when as { _and: Record<string, unknown>[] })._and
        expect((andClauses[0]?.permission as { _in: string[] })._in).toEqual(
            expect.arrayContaining(['deployment:create', 'deployment:read'])
        )
        expect(storedMatchToWhen({}, null)).toBeUndefined()
        expect(
            storedMatchToWhen({}, { environmentKind: { _eq: 'production' } })
        ).toEqual({ environmentKind: { _eq: 'production' } })
    })

    it('maps deny, require and limit stored policies and excludes off', () => {
        const base = {
            id: 'p-1',
            mode: 'enforce' as const,
            effect: 'deny' as const,
            priority: 100,
            match: { permission: 'deployment:create' },
            condition: null,
            requirements: { reason: 'production deploy blocked' },
            limit: null,
            enabled: true,
            builtin: false,
        }

        expect(guardrailPolicyFromStored(base)).toMatchObject({
            id: 'p-1',
            mode: 'enforce',
            verdict: { kind: 'deny', reason: 'production deploy blocked' },
        })
        expect(guardrailPolicyFromStored({ ...base, mode: 'off' })).toBeNull()
        expect(
            guardrailPolicyFromStored({
                ...base,
                effect: 'require',
                requirements: {
                    requirements: [
                        {
                            kind: 'step-up',
                            maxAgeSec: 300,
                            methods: ['passkey'],
                        },
                    ],
                },
            })
        ).toMatchObject({
            verdict: {
                kind: 'require',
                requirements: [
                    { kind: 'step-up', maxAgeSec: 300, methods: ['passkey'] },
                ],
            },
        })
        expect(
            guardrailPolicyFromStored({
                ...base,
                effect: 'limit',
                requirements: null,
                limit: { key: 'actor', max: 10, windowSec: 60 },
            })
        ).toMatchObject({
            verdict: {
                kind: 'limit',
                limits: [{ key: 'actor', max: 10, windowSec: 60 }],
            },
        })
    })

    it('excludes disabled/off rows and fails closed on malformed enabled rows', () => {
        const row = {
            id: 'p-1',
            mode: 'enforce',
            effect: 'deny',
            priority: 100,
            match: {},
            condition: null,
            requirements: { reason: 'blocked' },
            limit: null,
            builtin: false,
            enabled: false,
            createdAt: new Date(),
            updatedAt: new Date(),
        }
        expect(guardrailPolicyFromRow(row)).toEqual({
            policy: null,
            issue: null,
        })
        expect(
            guardrailPolicyFromRow({ ...row, enabled: true, mode: 'off' })
        ).toEqual({ policy: null, issue: null })
        const malformed = guardrailPolicyFromRow({
            ...row,
            enabled: true,
            priority: -1,
        })
        expect(malformed.policy).toMatchObject({
            id: 'p-1',
            mode: 'enforce',
            verdict: { kind: 'deny' },
        })
        expect(malformed.issue).toContain('priority')
    })

    it('builds the contract view with normalized reason, requirements and limit', () => {
        const now = new Date('2026-12-22T00:00:00.000Z')
        const deny = guardrailPolicyView({
            id: 'p-1',
            mode: 'enforce',
            effect: 'deny',
            priority: 10,
            match: {},
            condition: null,
            requirements: { reason: 'blocked' },
            limit: null,
            builtin: true,
            enabled: true,
            createdAt: now,
            updatedAt: now,
        })
        expect(deny).toMatchObject({
            id: 'p-1',
            reason: 'blocked',
            requirements: null,
            limit: null,
            builtin: true,
        })
    })
})

describe('guardrail context and approval combination', () => {
    it('derives the actor context only from CurrentActor and request facts', () => {
        const context = guardrailContextOf({
            actor: Actor.user('requester', 'admin'),
            permission: 'deployment:create',
            risk: 'destructive',
            scope: { kind: 'project', id: 'p-1' },
            facts: { environmentKind: 'production', aal: 2, stepUpAgeSec: 45 },
            actionType: 'deployment.create',
            actionId: 'd-1',
            resourceHash: 'r-1',
            now: 123,
        })
        expect(context).toMatchObject({
            permission: 'deployment:create',
            risk: 'destructive',
            scope: { kind: 'project', id: 'p-1' },
            actor: {
                id: 'requester',
                principal: 'user',
                credential: 'session',
                aal: 2,
                stepUpAgeSec: 45,
            },
            facts: {
                environmentKind: 'production',
                actionType: 'deployment.create',
                actionId: 'd-1',
                resourceHash: 'r-1',
            },
            now: 123,
        })
    })

    it('builds resolver lineage with the platform ancestor and typed facts', () => {
        expect(
            resolutionRequestOf({
                actorId: 'u-1',
                permission: 'deployment:create',
                scope: { kind: 'project', id: 'p-1' },
                facts: {
                    environmentKind: 'production',
                    ownerId: 'u-2',
                    ip: '10.0.0.1',
                },
                now: 42,
            })
        ).toMatchObject({
            subjectId: 'u-1',
            scope: { kind: 'project', id: 'p-1' },
            lineage: [{ kind: 'project', id: 'p-1' }, { kind: 'platform' }],
            facts: {
                environmentKind: 'production',
                ownerId: 'u-2',
                ip: '10.0.0.1',
                now: 42,
            },
        })
    })

    it('derives approval policy requirements from capability and action bypass rules', () => {
        expect(
            approvalRequirementFor({
                permission: 'deployment:create',
                grantAllowed: true,
            })
        ).toMatchObject({ requirement: null })

        expect(
            approvalRequirementFor({
                permission: 'deployment:create',
                grantAllowed: false,
            }).requirement
        ).toEqual({
            kind: 'approval',
            count: 1,
            ttlSec: 3_600,
            excludeRequester: true,
        })

        expect(
            approvalRequirementFor({
                permission: 'role:assign',
                actionType: 'organization.role_binding.grant',
                grantAllowed: true,
            }).requirement
        ).toEqual({
            kind: 'approval',
            count: 1,
            ttlSec: 3_600,
            excludeRequester: true,
        })
    })

    it('enforce deny wins, shadow deny does not, and preview reports shadow mode', () => {
        const enforced = evaluateGuardrails([denyPolicy], policyContext())
        const enforcedDecision = combineGuardrailDecision({
            grant: grantSummaryOf(grant()),
            evaluation: enforced,
            approval: approvalRequirementFor({
                permission: 'deployment:create',
                grantAllowed: true,
            }),
            preview: false,
        })
        expect(enforcedDecision).toMatchObject({
            allowed: false,
            decision: 'deny',
            wouldStatus: 403,
            mode: 'enforce',
            enforced: true,
            reason: 'production deploys are blocked',
        })

        const shadowed = evaluateGuardrails([shadowPolicy], policyContext())
        const shadowDecision = combineGuardrailDecision({
            grant: grantSummaryOf(grant()),
            evaluation: shadowed,
            approval: approvalRequirementFor({
                permission: 'deployment:create',
                grantAllowed: true,
            }),
            preview: false,
        })
        expect(shadowDecision).toMatchObject({
            allowed: true,
            decision: 'allow',
            wouldStatus: 200,
            mode: 'shadow',
            enforced: false,
        })
        expect(shadowDecision.guardrail.shadow).toHaveLength(1)
        expect(shadowDecision.reason).toContain('shadow guardrail')

        const wouldDeny: GuardrailVerdict = {
            kind: 'deny',
            reason: 'would deny',
        }
        const explainDecision = combineGuardrailDecision({
            grant: grantSummaryOf(grant()),
            evaluation: {
                verdict: wouldDeny,
                shadow: [],
                trace: [{ policyId: 'p', mode: 'enforce', verdict: wouldDeny }],
            },
            approval: { policy: null, requirement: null },
            preview: true,
        })
        expect(explainDecision).toMatchObject({
            allowed: false,
            mode: 'shadow',
            enforced: false,
            preview: true,
        })
    })

    it('returns require and limit verdicts without denying an allowed grant', () => {
        const requirePolicy: GuardrailPolicy = {
            id: 'require-step-up',
            mode: 'enforce',
            verdict: {
                kind: 'require',
                requirements: [
                    { kind: 'step-up', maxAgeSec: 300, methods: ['passkey'] },
                ],
            },
        }
        const evaluation = evaluateGuardrails([requirePolicy], policyContext())
        const decision = combineGuardrailDecision({
            grant: grantSummaryOf(grant()),
            evaluation,
            approval: { policy: null, requirement: null },
            preview: false,
        })
        expect(decision).toMatchObject({
            allowed: true,
            decision: 'allow',
            mode: 'enforce',
            enforced: true,
            verdict: {
                kind: 'require',
                requirements: [
                    { kind: 'step-up', maxAgeSec: 300, methods: ['passkey'] },
                ],
            },
        })
        expect(decision.reason).toContain('guardrail requirements')
    })

    it('maps decisions to redacted rows and hashes the actor id', () => {
        const record = guardrailDecisionRecord({
            actor: Actor.user('raw-actor-id', 'admin'),
            permission: 'deployment:create',
            scope: { kind: 'project', id: 'p-1' },
            decision: {
                allowed: false,
                decision: 'deny',
                wouldStatus: 403,
                mode: 'enforce',
                enforced: true,
                reason: 'blocked token abcdefghijklmnopqrstuvwxyz0123456789',
                verdict: { kind: 'deny', reason: 'blocked' },
                guardrail: {
                    verdict: { kind: 'deny', reason: 'blocked' },
                    shadow: [],
                    trace: [],
                },
                approval: { required: false, requirement: null },
                grant: { allowed: true, code: 'allowed', reason: 'granted' },
                preview: false,
            },
            correlationId: 'corr-1',
        })
        expect(record.actorId).toMatch(/^sha256:[a-f0-9]{16}$/)
        expect(record.actorId).not.toContain('raw-actor-id')
        expect(record).toMatchObject({
            actorKind: 'user',
            actorRole: 'admin',
            permission: 'deployment:create',
            resource: 'deployment',
            action: 'create',
            scopeKind: 'project',
            scopeId: 'p-1',
            decision: 'deny',
            mode: 'enforce',
            enforced: true,
            wouldStatus: 403,
            undeclared: false,
            correlationId: 'corr-1',
        })
        expect(record.reason).toContain('[redacted]')
        expect(record.reason).not.toContain(
            'abcdefghijklmnopqrstuvwxyz0123456789'
        )
        expect(scrubGuardrailReason('word '.repeat(100))).toHaveLength(300)
    })
})
