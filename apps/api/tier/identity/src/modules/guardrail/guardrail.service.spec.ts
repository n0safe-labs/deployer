import { Effect, Layer } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, Correlation, CurrentActor } from '@n0safe-labs/effect-core'

import type { GuardrailSignedBundle } from '@deployer/identity-contracts/modules/guardrail/index'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PermissionResolverService } from '@identity/modules/authz/permission-resolver.service'

import {
    GuardrailBundleSigningUnavailable,
    GuardrailBuiltinProtected,
    GuardrailInvalid,
    GuardrailNotFound,
} from './guardrail.errors'
import {
    GuardrailRepository,
    type GuardrailDecisionRow,
    type GuardrailPolicyRow,
    type GuardrailRepositoryShape,
} from './guardrail.repository'
import { GuardrailPolicyService } from './guardrail.service'

const NOW = new Date('2026-12-22T00:00:00.000Z')

const policyRow = (
    overrides: Partial<GuardrailPolicyRow> = {}
): GuardrailPolicyRow => ({
    id: 'policy-1',
    mode: 'enforce',
    effect: 'deny',
    priority: 100,
    match: { permission: 'deployment:create' },
    condition: { environmentKind: { _eq: 'production' } },
    requirements: { reason: 'production deploy blocked' },
    limit: null,
    builtin: false,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const decisionRow = (
    overrides: Partial<GuardrailDecisionRow> = {}
): GuardrailDecisionRow => ({
    id: 1,
    at: NOW,
    actorKind: 'user',
    actorId: 'sha256:0123456789abcdef',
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
    reason: 'blocked',
    undeclared: false,
    correlationId: 'corr-1',
    ...overrides,
})

const grantAllowed = {
    allowed: true,
    code: 'allowed',
    reason: 'granted by role',
    permission: 'deployment:create',
    scope: { kind: 'platform' },
}
const grantDenied = {
    allowed: false,
    code: 'no-grant',
    reason: 'no grant matches',
    permission: 'deployment:create',
    scope: { kind: 'platform' },
}

describe('GuardrailPolicyService', () => {
    const repo = {
        list: vi.fn(),
        findById: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        appendDecisions: vi.fn(),
        recentDecisions: vi.fn(),
    }
    const resolver = {
        capabilities: vi.fn(),
        decide: vi.fn(),
        epoch: vi.fn(),
        invalidate: vi.fn(),
    }

    beforeEach(() => {
        vi.clearAllMocks()
        repo.list.mockImplementation(() => Effect.succeed([]))
        repo.findById.mockImplementation(() => Effect.succeed(null))
        repo.create.mockImplementation((input: Partial<GuardrailPolicyRow>) =>
            Effect.succeed(policyRow({ id: 'created-1', ...input }))
        )
        repo.update.mockImplementation(
            (id: string, patch: Partial<GuardrailPolicyRow>) =>
                Effect.succeed(policyRow({ id, ...patch }))
        )
        repo.delete.mockImplementation(() => Effect.succeed(true))
        repo.appendDecisions.mockImplementation(() => Effect.void)
        repo.recentDecisions.mockImplementation(() => Effect.succeed([]))
        resolver.decide.mockImplementation(() => Effect.succeed(grantAllowed))
    })

    afterEach(() => {
        vi.unstubAllEnvs()
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            guardrails: GuardrailPolicyService['Service']
        ) => Effect.Effect<
            A,
            E,
            GuardrailRepository | DatabasePort | CurrentActor
        >
    ): Promise<A> =>
        Effect.gen(function* () {
            const guardrails = yield* GuardrailPolicyService
            return yield* use(guardrails)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        GuardrailPolicyService,
                        new GuardrailPolicyService.live()
                    ),
                    Layer.succeed(
                        GuardrailRepository,
                        repo as unknown as GuardrailRepositoryShape
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'corr-1' }),
                    Layer.succeed(DatabasePort, { db: {} } as never),
                    Layer.succeed(
                        PermissionResolverService,
                        resolver as unknown as PermissionResolverService['Service']
                    )
                )
            ),
            Effect.runPromise
        )

    const admin = Actor.user('requester', 'admin')

    describe('policy CRUD', () => {
        it('lists enabled policies and includes disabled only when asked', async () => {
            const enabled = policyRow()
            const disabled = policyRow({
                id: 'disabled',
                enabled: false,
            })
            repo.list.mockImplementation(() =>
                Effect.succeed([enabled, disabled])
            )

            const visible = await run(admin, (g) => g.listPolicies())
            expect(visible.map((policy) => policy.id)).toEqual(['policy-1'])

            const all = await run(admin, (g) =>
                g.listPolicies({ includeDisabled: true })
            )
            expect(all.map((policy) => policy.id)).toEqual([
                'policy-1',
                'disabled',
            ])
        })

        it('validates create payloads and returns typed issues', async () => {
            const outcome = await run(admin, (g) =>
                Effect.flip(
                    g.createPolicy({
                        mode: 'sometimes',
                        effect: 'deny',
                        priority: 10_001,
                        match: {},
                        reason: '',
                    } as never)
                )
            )
            expect(outcome).toBeInstanceOf(GuardrailInvalid)
            if (outcome instanceof GuardrailInvalid) {
                expect(outcome.issues?.length).toBeGreaterThan(0)
                expect(outcome.publicMessage()).toContain('mode')
            }
            expect(repo.create).not.toHaveBeenCalled()
        })

        it('creates deny/require/limit policies with stored shapes and never builtin', async () => {
            const denied = await run(admin, (g) =>
                g.createPolicy({
                    mode: 'enforce',
                    effect: 'deny',
                    priority: 10,
                    match: { permission: 'deployment:create' },
                    condition: { environmentKind: { _eq: 'production' } },
                    reason: 'blocked',
                    enabled: true,
                })
            )
            expect(repo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    mode: 'enforce',
                    effect: 'deny',
                    priority: 10,
                    requirements: { reason: 'blocked' },
                    limit: null,
                    builtin: false,
                })
            )
            expect(denied.reason).toBe('blocked')
            expect(denied.requirements).toBeNull()

            await run(admin, (g) =>
                g.createPolicy({
                    mode: 'shadow',
                    effect: 'require',
                    match: {},
                    requirements: [
                        {
                            kind: 'step-up',
                            maxAgeSec: 300,
                            methods: ['passkey'],
                        },
                    ],
                })
            )
            expect(repo.create).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    priority: 100,
                    enabled: true,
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
            )

            await run(admin, (g) =>
                g.createPolicy({
                    mode: 'enforce',
                    effect: 'limit',
                    match: { permission: 'deployment:create' },
                    limit: { key: 'actor', max: 5, windowSec: 60 },
                })
            )
            expect(repo.create).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    requirements: null,
                    limit: { key: 'actor', max: 5, windowSec: 60 },
                })
            )
        })

        it('returns typed not-found on get/update/delete', async () => {
            const missingGet = await run(admin, (g) =>
                Effect.flip(g.getPolicy('missing'))
            )
            expect(missingGet).toBeInstanceOf(GuardrailNotFound)
            const missingUpdate = await run(admin, (g) =>
                Effect.flip(g.updatePolicy('missing', { priority: 5 }))
            )
            expect(missingUpdate).toBeInstanceOf(GuardrailNotFound)
            const missingDelete = await run(admin, (g) =>
                Effect.flip(g.deletePolicy('missing'))
            )
            expect(missingDelete).toBeInstanceOf(GuardrailNotFound)
        })

        it('protects builtin policies from deletion and structural edits but allows mode changes', async () => {
            const builtin = policyRow({ builtin: true })
            repo.findById.mockImplementation(() => Effect.succeed(builtin))

            const deleted = await run(admin, (g) =>
                Effect.flip(g.deletePolicy('policy-1'))
            )
            expect(deleted).toBeInstanceOf(GuardrailBuiltinProtected)
            expect((deleted as GuardrailBuiltinProtected).action).toBe('delete')
            expect(repo.delete).not.toHaveBeenCalled()

            const edited = await run(admin, (g) =>
                Effect.flip(g.updatePolicy('policy-1', { reason: 'changed' }))
            )
            expect(edited).toBeInstanceOf(GuardrailBuiltinProtected)
            expect((edited as GuardrailBuiltinProtected).action).toBe('update')
            expect(repo.update).not.toHaveBeenCalled()

            const modeChanged = await run(admin, (g) =>
                g.updatePolicy('policy-1', { mode: 'off' })
            )
            expect(repo.update).toHaveBeenCalledWith('policy-1', {
                mode: 'off',
            })
            expect(modeChanged.mode).toBe('off')
        })

        it('updates non-builtin policies and validates the merged result', async () => {
            const existing = policyRow()
            repo.findById.mockImplementation(() => Effect.succeed(existing))
            const updated = await run(admin, (g) =>
                g.updatePolicy('policy-1', { priority: 25 })
            )
            expect(repo.update).toHaveBeenCalledWith(
                'policy-1',
                expect.objectContaining({
                    mode: 'enforce',
                    effect: 'deny',
                    priority: 25,
                    requirements: { reason: 'production deploy blocked' },
                })
            )
            expect(updated.priority).toBe(25)

            const invalid = await run(admin, (g) =>
                Effect.flip(g.updatePolicy('policy-1', { effect: 'require' }))
            )
            expect(invalid).toBeInstanceOf(GuardrailInvalid)
            expect(repo.update).toHaveBeenCalledTimes(1)
        })

        it('deletes a non-builtin policy and reports a vanished row as not found', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(policyRow()))
            const deleted = await run(admin, (g) => g.deletePolicy('policy-1'))
            expect(deleted).toEqual({ deleted: true })

            repo.delete.mockImplementation(() => Effect.succeed(false))
            const vanished = await run(admin, (g) =>
                Effect.flip(g.deletePolicy('policy-1'))
            )
            expect(vanished).toBeInstanceOf(GuardrailNotFound)
        })
    })

    describe('request-path evaluation', () => {
        const evaluate = (guardrails: GuardrailPolicyService['Service']) =>
            guardrails.evaluate({
                permission: 'deployment:create',
                scope: { kind: 'project', id: 'p-1' },
                facts: { environmentKind: 'production' },
            })

        it('blocks on an enforced deny and persists a redacted decision log row', async () => {
            repo.list.mockImplementation(() =>
                Effect.succeed([
                    policyRow({
                        requirements: {
                            reason: 'blocked token abcdefghijklmnopqrstuvwxyz0123456789',
                        },
                    }),
                ])
            )

            const decision = await run(admin, evaluate)
            expect(decision).toMatchObject({
                allowed: false,
                decision: 'deny',
                wouldStatus: 403,
                mode: 'enforce',
                enforced: true,
                preview: false,
                guardrail: { verdict: { kind: 'deny' } },
            })
            expect(decision.reason).toContain('blocked token [redacted]')

            expect(repo.appendDecisions).toHaveBeenCalledTimes(1)
            const rows = repo.appendDecisions.mock.calls[0]?.[0] as {
                actorId: string
                actorRole: string
                permission: string
                resource: string
                action: string
                scopeKind: string
                scopeId: string
                decision: string
                mode: string
                enforced: boolean
                wouldStatus: number
                reason: string
                correlationId: string
            }[]
            expect(rows).toHaveLength(1)
            expect(rows[0]).toMatchObject({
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
                correlationId: 'corr-1',
            })
            expect(rows[0]?.actorId).toMatch(/^sha256:[a-f0-9]{16}$/)
            expect(rows[0]?.actorId).not.toContain('requester')
            expect(rows[0]?.reason).not.toContain(
                'abcdefghijklmnopqrstuvwxyz0123456789'
            )
        })

        it('reports shadow deny without enforcing it and still records the shadow row', async () => {
            repo.list.mockImplementation(() =>
                Effect.succeed([policyRow({ mode: 'shadow' })])
            )

            const decision = await run(admin, evaluate)
            expect(decision).toMatchObject({
                allowed: true,
                decision: 'allow',
                wouldStatus: 200,
                mode: 'shadow',
                enforced: false,
                guardrail: { verdict: { kind: 'pass' } },
            })
            expect(decision.guardrail.shadow).toHaveLength(1)
            expect(decision.guardrail.shadow[0]).toMatchObject({
                policyId: 'policy-1',
                mode: 'shadow',
                verdict: { kind: 'deny' },
            })

            const rows = repo.appendDecisions.mock.calls[0]?.[0] as {
                decision: string
                mode: string
                enforced: boolean
                wouldStatus: number
            }[]
            expect(rows[0]).toMatchObject({
                decision: 'allow',
                mode: 'shadow',
                enforced: false,
                wouldStatus: 200,
            })
        })

        it('excludes off and disabled policies from evaluation', async () => {
            repo.list.mockImplementation(() =>
                Effect.succeed([
                    policyRow({ id: 'off', mode: 'off' }),
                    policyRow({ id: 'disabled', enabled: false }),
                ])
            )
            const decision = await run(admin, evaluate)
            expect(decision.allowed).toBe(true)
            expect(decision.guardrail.trace).toEqual([])
            expect(decision.mode).toBe('shadow')
            expect(repo.appendDecisions).toHaveBeenCalledTimes(1)
        })

        it('returns enforced require and limit verdicts without denying an allowed grant', async () => {
            repo.list.mockImplementation(() =>
                Effect.succeed([
                    policyRow({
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
                    }),
                ])
            )
            const required = await run(admin, evaluate)
            expect(required).toMatchObject({
                allowed: true,
                decision: 'allow',
                mode: 'enforce',
                enforced: true,
                verdict: {
                    kind: 'require',
                    requirements: [
                        {
                            kind: 'step-up',
                            maxAgeSec: 300,
                            methods: ['passkey'],
                        },
                    ],
                },
            })

            repo.list.mockImplementation(() =>
                Effect.succeed([
                    policyRow({
                        effect: 'limit',
                        requirements: null,
                        limit: { key: 'actor', max: 5, windowSec: 60 },
                    }),
                ])
            )
            const limited = await run(admin, evaluate)
            expect(limited).toMatchObject({
                allowed: true,
                verdict: {
                    kind: 'limit',
                    limits: [{ key: 'actor', max: 5, windowSec: 60 }],
                },
            })
        })

        it('combines a denied grant with the approval policy requirement', async () => {
            resolver.decide.mockImplementation(() =>
                Effect.succeed(grantDenied)
            )
            const decision = await run(admin, evaluate)
            expect(decision).toMatchObject({
                allowed: false,
                decision: 'deny',
                grant: { allowed: false, code: 'no-grant' },
                approval: {
                    required: true,
                    requirement: {
                        kind: 'approval',
                        count: 1,
                        ttlSec: 3_600,
                        excludeRequester: true,
                    },
                },
            })
            expect(decision.reason).toContain('approval policy')
        })

        it('requires action-bound approval even for a capable actor when bypass is disabled', async () => {
            const decision = await run(admin, (g) =>
                g.evaluate({
                    permission: 'role:assign',
                    actionType: 'organization.role_binding.grant',
                    actionId: 'org-1',
                    resourceHash: 'r'.repeat(64),
                    scope: { kind: 'platform' },
                })
            )
            expect(decision).toMatchObject({
                allowed: true,
                approval: {
                    required: true,
                    requirement: {
                        kind: 'approval',
                        count: 1,
                        ttlSec: 3_600,
                        excludeRequester: true,
                    },
                },
            })
            expect(decision.verdict.kind).toBe('require')
            expect(decision.reason).toContain('approval_required')
        })

        it('refuses undeclared permissions with a typed validation failure', async () => {
            const outcome = await run(admin, (g) =>
                Effect.flip(
                    g.evaluate({
                        permission: 'nonsense:delete',
                        scope: { kind: 'platform' },
                    })
                )
            )
            expect(outcome).toBeInstanceOf(GuardrailInvalid)
            expect(repo.appendDecisions).not.toHaveBeenCalled()
        })

        it('explains a preview without persisting it', async () => {
            repo.list.mockImplementation(() =>
                Effect.succeed([policyRow({ mode: 'shadow' })])
            )
            const decision = await run(admin, (g) =>
                g.explain({
                    permission: 'deployment:create',
                    scope: { kind: 'project', id: 'p-1' },
                    facts: { environmentKind: 'production' },
                })
            )
            expect(decision).toMatchObject({
                allowed: false,
                decision: 'deny',
                wouldStatus: 403,
                mode: 'shadow',
                enforced: false,
                preview: true,
                guardrail: {
                    verdict: { kind: 'deny' },
                    shadow: [],
                },
            })
            expect(repo.appendDecisions).not.toHaveBeenCalled()
        })
    })

    describe('signed policy bundle', () => {
        const bundleRows = () => [
            policyRow({ id: 'deny-prod' }),
            policyRow({
                id: 'require-step-up',
                mode: 'shadow',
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
            }),
            policyRow({ id: 'disabled', enabled: false }),
            policyRow({ id: 'off', mode: 'off' }),
        ]

        it('refuses to sign or verify when the platform secret is missing', async () => {
            vi.stubEnv('AUTH_SECRET', '')
            vi.stubEnv('BETTER_AUTH_SECRET', '')
            repo.list.mockImplementation(() => Effect.succeed(bundleRows()))

            const signing = await run(admin, (g) =>
                Effect.flip(g.signedPolicyBundle())
            )
            expect(signing).toBeInstanceOf(GuardrailBundleSigningUnavailable)
            if (signing instanceof GuardrailBundleSigningUnavailable) {
                expect(signing.env).toContain('AUTH_SECRET')
                expect(signing.manualPath.length).toBeGreaterThan(0)
                expect(signing.publicMessage()).toContain('AUTH_SECRET')
                expect(signing.publicMessage()).toContain(signing.manualPath)
            }

            const verifying = await run(admin, (g) =>
                Effect.flip(
                    g.verifyPolicyBundle({
                        version: 1,
                        issuedAt: '2026-12-22T00:00:00.000Z',
                        policies: [],
                        digest: 'a'.repeat(64),
                        signature: 'b'.repeat(64),
                    })
                )
            )
            expect(verifying).toBeInstanceOf(GuardrailBundleSigningUnavailable)
        })

        it('signs deterministically, verifies, and rejects tampering', async () => {
            vi.stubEnv('AUTH_SECRET', 'test-policy-secret')
            vi.stubEnv('BETTER_AUTH_SECRET', '')
            repo.list.mockImplementation(() => Effect.succeed(bundleRows()))

            const first = await run(admin, (g) =>
                g.signedPolicyBundle({
                    issuedAt: '2026-12-22T00:00:00.000Z',
                })
            )
            const second = await run(admin, (g) =>
                g.signedPolicyBundle({
                    issuedAt: '2026-12-22T00:00:00.000Z',
                })
            )
            expect(first).toEqual(second)
            expect(first.policies.map((policy) => policy.id)).toEqual([
                'deny-prod',
                'require-step-up',
            ])
            expect(first.digest).toMatch(/^[a-f0-9]{64}$/)
            expect(first.signature).toMatch(/^[a-f0-9]{64}$/)

            const verified = await run(admin, (g) =>
                g.verifyPolicyBundle(first)
            )
            expect(verified).toEqual({
                valid: true,
                digest: first.digest,
                reason: null,
            })

            const tampered: GuardrailSignedBundle = {
                ...first,
                policies: first.policies.map((policy) =>
                    policy.id === 'deny-prod'
                        ? { ...policy, mode: 'shadow' as const }
                        : policy
                ),
            }
            const rejected = await run(admin, (g) =>
                g.verifyPolicyBundle(tampered)
            )
            expect(rejected).toEqual({
                valid: false,
                digest: null,
                reason: 'digest_mismatch',
            })

            const malformed = await run(admin, (g) =>
                g.verifyPolicyBundle({ version: 99 })
            )
            expect(malformed).toEqual({
                valid: false,
                digest: null,
                reason: 'malformed',
            })
        })
    })

    describe('decision log', () => {
        it('returns the bounded newest rows in the contract shape', async () => {
            repo.recentDecisions.mockImplementation(() =>
                Effect.succeed([decisionRow()])
            )
            const page = await run(admin, (g) => g.decisionLog({ limit: 10 }))
            expect(repo.recentDecisions).toHaveBeenCalledWith(10)
            expect(page.bounded).toBe(5_000)
            expect(page.items[0]).toMatchObject({
                id: 1,
                at: NOW.toISOString(),
                actorId: 'sha256:0123456789abcdef',
                decision: 'deny',
                mode: 'enforce',
                enforced: true,
                wouldStatus: 403,
            })

            const invalid = await run(admin, (g) =>
                Effect.flip(g.decisionLog({ limit: 500 }))
            )
            expect(invalid).toBeInstanceOf(GuardrailInvalid)
        })
    })
})
