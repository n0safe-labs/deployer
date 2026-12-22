import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ApprovalRepository } from '@identity/modules/approval/approval.repository'
import { ApprovalService } from '@identity/modules/approval/approval.service'
import { AuditService } from '@identity/modules/audit/audit.service'
import { PermissionResolverService } from '@identity/modules/authz/permission-resolver.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { GuardrailRepository } from './guardrail.repository'
import { GuardrailPolicyService } from './guardrail.service'

const NOW = new Date('2026-12-22T00:00:00.000Z')

const policyRow = (
    overrides: Partial<{
        id: string
        mode: 'off' | 'shadow' | 'enforce'
        effect: 'deny' | 'require' | 'limit'
        priority: number
        match: Record<string, unknown>
        condition: unknown
        requirements: unknown
        limit: unknown
        builtin: boolean
        enabled: boolean
    }> = {}
) => ({
    id: 'guardrail-deny-delete',
    mode: 'enforce' as const,
    effect: 'deny' as const,
    priority: 10,
    match: { permission: 'user:delete' },
    condition: null,
    requirements: { reason: 'guardrail blocks user delete' },
    limit: null,
    builtin: false,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const grantAllowed = {
    allowed: true,
    code: 'allowed',
    reason: 'granted by role',
    permission: 'user:delete',
    scope: { kind: 'platform' },
}

describe('ApprovalService optional guardrail integration', () => {
    const guardrailRepo = {
        list: vi.fn(),
        findById: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        appendDecisions: vi.fn(),
        recentDecisions: vi.fn(),
    }
    const approvalRepo = {
        create: vi.fn(),
        findById: vi.fn(),
        list: vi.fn(),
        vote: vi.fn(),
        expireStale: vi.fn(),
        countApprovers: vi.fn(),
        roleOf: vi.fn(),
        consume: vi.fn(),
        consumeAction: vi.fn(),
        findLatestForAction: vi.fn(),
    }
    const resolver = {
        capabilities: vi.fn(),
        decide: vi.fn(),
        epoch: vi.fn(),
        invalidate: vi.fn(),
    }

    beforeEach(() => {
        vi.clearAllMocks()
        guardrailRepo.list.mockImplementation(() => Effect.succeed([]))
        guardrailRepo.appendDecisions.mockImplementation(() => Effect.void)
        approvalRepo.roleOf.mockImplementation(() => Effect.succeed('admin'))
        approvalRepo.countApprovers.mockImplementation(() => Effect.succeed(2))
        approvalRepo.consume.mockImplementation(() => Effect.succeed(true))
        approvalRepo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(null)
        )
        resolver.decide.mockImplementation(() => Effect.succeed(grantAllowed))
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            approvals: ApprovalService['Service']
        ) => Effect.Effect<
            A,
            E,
            ApprovalRepository | CurrentActor | DatabasePort | HttpRequest
        >
    ): Promise<A> =>
        Effect.gen(function* () {
            const approvals = yield* ApprovalService
            return yield* use(approvals)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(ApprovalService, new ApprovalService.live()),
                    Layer.succeed(ApprovalRepository, approvalRepo as never),
                    Layer.succeed(
                        GuardrailPolicyService,
                        new GuardrailPolicyService.live()
                    ),
                    Layer.succeed(GuardrailRepository, guardrailRepo as never),
                    Layer.succeed(
                        PermissionResolverService,
                        resolver as unknown as PermissionResolverService['Service']
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(Correlation, { id: 'corr-guardrail' }),
                    Layer.succeed(DatabasePort, { db: {} } as never),
                    Layer.succeed(AuditService, {
                        record: () => Effect.void,
                    } as unknown as AuditService['Service']),
                    Layer.succeed(StepUpService, {
                        assertCritical: () => Effect.void,
                        latestProof: () => Effect.succeed(null),
                        status: () => Effect.die(new Error('unused')),
                    } as unknown as StepUpService['Service'])
                )
            ),
            Effect.runPromise
        )

    it('blocks the approval guard on an enforced deny and writes a decision row', async () => {
        guardrailRepo.list.mockImplementation(() =>
            Effect.succeed([policyRow()])
        )

        const outcome = await run(
            Actor.user('root', 'superAdmin'),
            (approvals) =>
                Effect.flip(approvals.require('user:delete', 'a'.repeat(64)))
        )
        expect(outcome).toMatchObject({
            _tag: 'ApprovalForbidden',
            reason: 'guardrail blocks user delete',
        })
        expect(approvalRepo.consume).not.toHaveBeenCalled()
        expect(guardrailRepo.appendDecisions).toHaveBeenCalledTimes(1)
        const rows = guardrailRepo.appendDecisions.mock.calls[0]?.[0] as {
            decision: string
            mode: string
            enforced: boolean
            wouldStatus: number
            reason: string
            correlationId: string
        }[]
        expect(rows[0]).toMatchObject({
            decision: 'deny',
            mode: 'enforce',
            enforced: true,
            wouldStatus: 403,
            reason: 'guardrail blocks user delete',
            correlationId: 'corr-guardrail',
        })
    })

    it('does not block on a shadow deny and still persists the shadow decision', async () => {
        guardrailRepo.list.mockImplementation(() =>
            Effect.succeed([policyRow({ mode: 'shadow' })])
        )

        await run(Actor.user('admin-1', 'admin'), (approvals) =>
            approvals.require('user:delete', 'a'.repeat(64))
        )
        expect(approvalRepo.consume).toHaveBeenCalledWith(
            'admin-1',
            'a'.repeat(64),
            expect.any(Date)
        )
        expect(guardrailRepo.appendDecisions).toHaveBeenCalledTimes(1)
        const rows = guardrailRepo.appendDecisions.mock.calls[0]?.[0] as {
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

    it('blocks an action-bound guard on an enforced deny before consuming approval', async () => {
        guardrailRepo.list.mockImplementation(() =>
            Effect.succeed([
                policyRow({
                    id: 'guardrail-deny-role-assign',
                    match: { permission: 'role:assign' },
                    requirements: { reason: 'role binding blocked' },
                }),
            ])
        )

        const outcome = await run(
            Actor.user('root', 'superAdmin'),
            (approvals) =>
                Effect.flip(
                    approvals.requireAction({
                        actionType: 'organization.role_binding.grant',
                        actionId: 'org-1:b-1',
                        resourceHash: 'r'.repeat(64),
                    })
                )
        )
        expect(outcome).toMatchObject({
            _tag: 'ApprovalForbidden',
            reason: 'role binding blocked',
        })
        expect(approvalRepo.consumeAction).not.toHaveBeenCalled()
        expect(guardrailRepo.appendDecisions).toHaveBeenCalledTimes(1)
    })
})
