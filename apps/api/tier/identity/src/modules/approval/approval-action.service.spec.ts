import assert from 'node:assert/strict'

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

import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { approvalActionHash } from './approval.action'
import {
    ApprovalAlreadyConsumed,
    ApprovalExpired,
    ApprovalForbidden,
    ApprovalInvalid,
    ApprovalPolicyMissing,
    ApprovalRequired,
} from './approval.errors'
import { withActionApproval } from './approval.gate'
import {
    APPROVAL_ACTION_POLICIES,
    approvalActionPolicyFor,
} from './approval.policy'
import {
    ApprovalRepository,
    type AccessRequestRow,
    type ActionRequestLookup,
    type ApprovalRepositoryShape,
    type ConsumeActionInput,
    type NewAccessRequest,
} from './approval.repository'
import { ApprovalService } from './approval.service'

const row = (overrides: Partial<AccessRequestRow> = {}): AccessRequestRow => ({
    id: 'req-1',
    permission: 'role:assign',
    requesterId: 'requester',
    requesterName: 'Requester',
    via: null,
    scope: { organizationId: 'org-1' },
    actionHash: 'h'.repeat(64),
    actionType: 'organization.role_binding.grant',
    actionId: 'org-1:b-1',
    resourceHash: 'r'.repeat(64),
    reason: 'tenant access change',
    requiredApprovals: 1,
    status: 'pending',
    ttlSec: 3600,
    expiresAt: new Date(Date.now() + 3_600_000),
    consumedAt: null,
    createdAt: new Date(),
    approvals: 0,
    ...overrides,
})

const binding = {
    actionType: 'organization.role_binding.grant',
    actionId: 'org-1:b-1',
    resourceHash: 'r'.repeat(64),
}
const hash = approvalActionHash(
    binding.actionType,
    binding.actionId,
    binding.resourceHash
)

describe('ApprovalService action-bound workflow', () => {
    const repo = {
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

    beforeEach(() => {
        vi.clearAllMocks()
        repo.create.mockImplementation((input: NewAccessRequest) =>
            Effect.succeed(
                row({
                    ...input,
                    actionType: input.actionType ?? null,
                    actionId: input.actionId ?? null,
                    resourceHash: input.resourceHash ?? null,
                    actionHash: input.actionHash,
                    permission: input.permission,
                    requesterId: input.requesterId,
                    scope: input.scope,
                    reason: input.reason,
                    requiredApprovals: input.requiredApprovals,
                    ttlSec: input.ttlSec,
                    expiresAt: input.expiresAt,
                })
            )
        )
        repo.consumeAction.mockImplementation(() => Effect.succeed(true))
        repo.findLatestForAction.mockImplementation(() => Effect.succeed(null))
        repo.countApprovers.mockImplementation(() => Effect.succeed(2))
        repo.roleOf.mockImplementation((id: string) =>
            Effect.succeed(
                id === 'root'
                    ? 'superAdmin'
                    : id === 'admin-1'
                      ? 'admin'
                      : 'user'
            )
        )
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            approvals: ApprovalService['Service']
        ) => Effect.Effect<
            A,
            E,
            | ApprovalRepository
            | CurrentActor
            | DatabasePort
            | StepUpService
            | AuditService
            | HttpRequest
        >
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const approvals = yield* ApprovalService
            return yield* use(approvals)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        ApprovalService,
                        new ApprovalService.live() as unknown as ApprovalService['Service']
                    ),
                    Layer.succeed(
                        ApprovalRepository,
                        repo as unknown as ApprovalRepositoryShape
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, {
                        record: () => Effect.void,
                    } as unknown as AuditService['Service']),
                    Layer.succeed(StepUpService, {
                        assertCritical: () => Effect.void,
                        latestProof: () => Effect.succeed(null),
                        status: () => Effect.die(new Error('unused')),
                    } as unknown as StepUpService['Service'])
                )
            )
        )

    const requestActionInput = {
        ...binding,
        scope: { organizationId: 'org-1' },
        reason: 'tenant access change',
    }

    it('declares at least two concrete protected action policies', () => {
        const actionTypes = Object.keys(APPROVAL_ACTION_POLICIES)
        expect(actionTypes).toEqual(
            expect.arrayContaining([
                'organization.role_binding.grant',
                'organization.role_binding.revoke',
                'service-account.token.mint',
                'service-account.token.rotate',
                'service-account.token.revoke',
                'api_key.revoke',
            ])
        )
        expect(
            approvalActionPolicyFor('organization.role_binding.grant')
        ).toMatchObject({
            permission: 'role:assign',
            requiredApprovals: 1,
            allowCapableBypass: false,
        })
        expect(
            approvalActionPolicyFor('service-account.token.rotate')
        ).toMatchObject({
            actionType: 'service-account.token.rotate',
            permission: 'token:create',
            requiredApprovals: 1,
            ttlSec: 3_600,
            allowCapableBypass: false,
        })
    })

    it('requestAction binds the canonical hash, policy permission and policy quorum', async () => {
        const created = await Effect.runPromise(
            run(Actor.user('requester', 'user'), (a) =>
                a.requestAction({
                    ...requestActionInput,
                    ttlSec: 99_999,
                    requiredApprovals: 1,
                })
            )
        )
        expect(created.actionHash).toBe(hash)
        expect(created.actionType).toBe(binding.actionType)
        expect(created.actionId).toBe(binding.actionId)
        expect(created.resourceHash).toBe(binding.resourceHash)
        expect(repo.create).toHaveBeenCalledWith(
            expect.objectContaining({
                permission: 'role:assign',
                requesterId: 'requester',
                actionHash: hash,
                actionType: binding.actionType,
                actionId: binding.actionId,
                resourceHash: binding.resourceHash,
                ttlSec: 3600,
                requiredApprovals: 1,
            })
        )
    })

    it('requestAction refuses an action type without a policy and writes no ledger row', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('requester', 'user'), (a) =>
                    a.requestAction({
                        ...requestActionInput,
                        actionType: 'not.protected.action',
                    })
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApprovalPolicyMissing)
        assert(outcome instanceof ApprovalPolicyMissing)
        expect(outcome.publicMessage()).toContain('approval_policy_missing')
        expect(repo.create).not.toHaveBeenCalled()
    })

    it('requestAction validates actionId/resourceHash bounds and permission mismatch', async () => {
        const blank = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('requester', 'user'), (a) =>
                    a.requestAction({ ...requestActionInput, actionId: '   ' })
                )
            )
        )
        expect(blank).toBeInstanceOf(ApprovalInvalid)
        const mismatched = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('requester', 'user'), (a) =>
                    a.requestAction({
                        ...requestActionInput,
                        permission: 'user:delete',
                    })
                )
            )
        )
        expect(mismatched).toBeInstanceOf(ApprovalInvalid)
        expect(repo.create).not.toHaveBeenCalled()
    })

    it('legacy request with action fields uses the action policy and canonical hash', async () => {
        await Effect.runPromise(
            run(Actor.user('requester', 'user'), (a) =>
                a.request({
                    permission: 'role:assign',
                    scope: { organizationId: 'org-1' },
                    actionHash: 'x'.repeat(64),
                    ...binding,
                    reason: 'tenant access change',
                    ttlSec: 3600,
                    requiredApprovals: 1,
                })
            )
        )
        expect(repo.create).toHaveBeenCalledWith(
            expect.objectContaining({
                actionHash: hash,
                actionType: binding.actionType,
            })
        )
    })

    it('requireAction requires approval even for a capable actor when policy disallows bypass', async () => {
        await Effect.runPromise(
            run(Actor.user('root', 'superAdmin'), (a) =>
                a.requireAction(binding)
            )
        )
        expect(repo.consumeAction).toHaveBeenCalledWith(
            expect.objectContaining({
                requesterId: 'root',
                actionHash: hash,
                actionType: binding.actionType,
                actionId: binding.actionId,
                resourceHash: binding.resourceHash,
                now: expect.any(Date),
            })
        )
    })

    it('requireAction allows capability bypass for revocation policies with allowCapableBypass', async () => {
        await Effect.runPromise(
            run(Actor.user('root', 'superAdmin'), (a) =>
                a.requireAction({
                    actionType: 'api_key.revoke',
                    actionId: 'key-1',
                    resourceHash: 'k'.repeat(64),
                })
            )
        )
        expect(repo.consumeAction).not.toHaveBeenCalled()
    })

    it('requireAction consumes the exact binding for a non-capable requester', async () => {
        await Effect.runPromise(
            run(Actor.user('admin-1', 'admin'), (a) => a.requireAction(binding))
        )
        expect(repo.consumeAction).toHaveBeenCalledWith({
            requesterId: 'admin-1',
            actionHash: hash,
            actionType: binding.actionType,
            actionId: binding.actionId,
            resourceHash: binding.resourceHash,
            now: expect.any(Date),
        })
    })

    it('requireAction refuses an unpolicied action type without consuming', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('admin-1', 'admin'), (a) =>
                    a.requireAction({
                        ...binding,
                        actionType: 'not.protected.action',
                    })
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApprovalPolicyMissing)
        assert(outcome instanceof ApprovalPolicyMissing)
        expect(outcome.publicMessage()).toContain('approval_policy_missing')
        expect(repo.consumeAction).not.toHaveBeenCalled()
    })

    it('requireAction classifies already-consumed and expired approvals with exact tokens', async () => {
        repo.consumeAction.mockImplementation(() => Effect.succeed(false))
        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    actionHash: hash,
                    status: 'consumed',
                    consumedAt: new Date(),
                })
            )
        )
        const consumed = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('admin-1', 'admin'), (a) =>
                    a.requireAction(binding)
                )
            )
        )
        expect(consumed).toBeInstanceOf(ApprovalAlreadyConsumed)
        assert(consumed instanceof ApprovalAlreadyConsumed)
        expect(consumed.publicMessage()).toContain('approval_already_consumed')

        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    actionHash: hash,
                    status: 'approved',
                    expiresAt: new Date(Date.now() - 1000),
                })
            )
        )
        const expired = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('admin-1', 'admin'), (a) =>
                    a.requireAction(binding)
                )
            )
        )
        expect(expired).toBeInstanceOf(ApprovalExpired)
        assert(expired instanceof ApprovalExpired)
        expect(expired.publicMessage()).toContain('approval_expired')
    })

    it('requireAction reports approval_required when no matching approval exists', async () => {
        repo.consumeAction.mockImplementation(() => Effect.succeed(false))
        repo.findLatestForAction.mockImplementation(() => Effect.succeed(null))
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('admin-1', 'admin'), (a) =>
                    a.requireAction(binding)
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApprovalRequired)
        expect(outcome).toBeInstanceOf(ApprovalForbidden)
        assert(outcome instanceof ApprovalRequired)
        expect(outcome.publicMessage()).toContain('approval_required')
    })

    it('legacy require classifies an expired request as approval_expired', async () => {
        repo.consume.mockImplementation(() => Effect.succeed(false))
        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    permission: 'user:delete',
                    actionType: null,
                    actionId: null,
                    resourceHash: null,
                    actionHash: 'a'.repeat(64),
                    status: 'pending',
                    expiresAt: new Date(Date.now() - 1000),
                })
            )
        )
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('admin-1', 'admin'), (a) =>
                    a.require('user:delete', 'a'.repeat(64))
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApprovalExpired)
        assert(outcome instanceof ApprovalExpired)
        expect(outcome.publicMessage()).toContain('approval_expired')
    })

    it('consume fails with approval_already_consumed on replay and approval_expired on expired rows', async () => {
        repo.consume.mockImplementation(() => Effect.succeed(false))
        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    actionHash: 'a'.repeat(64),
                    status: 'consumed',
                    consumedAt: new Date(),
                })
            )
        )
        const replay = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('requester', 'user'), (a) =>
                    a.consume('a'.repeat(64))
                )
            )
        )
        expect(replay).toBeInstanceOf(ApprovalAlreadyConsumed)
        assert(replay instanceof ApprovalAlreadyConsumed)
        expect(replay.publicMessage()).toContain('approval_already_consumed')

        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    actionHash: 'a'.repeat(64),
                    status: 'approved',
                    expiresAt: new Date(Date.now() - 1000),
                })
            )
        )
        const expired = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('requester', 'user'), (a) =>
                    a.consume('a'.repeat(64))
                )
            )
        )
        expect(expired).toBeInstanceOf(ApprovalExpired)
        assert(expired instanceof ApprovalExpired)
        expect(expired.publicMessage()).toContain('approval_expired')
    })

    it('consumeAction spends the exact bound approval once and refuses replay', async () => {
        repo.consumeAction.mockImplementation(() => Effect.succeed(true))
        const first = await Effect.runPromise(
            run(Actor.user('requester', 'user'), (a) =>
                a.consumeAction(binding)
            )
        )
        expect(first).toEqual({ consumed: true })
        expect(repo.consumeAction).toHaveBeenCalledWith(
            expect.objectContaining({
                requesterId: 'requester',
                actionHash: hash,
                ...binding,
            })
        )

        repo.consumeAction.mockImplementation(() => Effect.succeed(false))
        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    actionHash: hash,
                    status: 'consumed',
                    consumedAt: new Date(),
                })
            )
        )
        const replay = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('requester', 'user'), (a) =>
                    a.consumeAction(binding)
                )
            )
        )
        expect(replay).toBeInstanceOf(ApprovalAlreadyConsumed)
        assert(replay instanceof ApprovalAlreadyConsumed)
        expect(replay.publicMessage()).toContain('approval_already_consumed')
    })

    it('statusFor reports effective expired/consumed/pending state for the exact binding', async () => {
        repo.findLatestForAction.mockImplementation(() =>
            Effect.succeed(
                row({
                    actionHash: hash,
                    status: 'approved',
                    expiresAt: new Date(Date.now() - 1000),
                })
            )
        )
        const status = await Effect.runPromise(
            run(Actor.user('requester', 'user'), (a) => a.statusFor(binding))
        )
        expect(status).toMatchObject({
            actionType: binding.actionType,
            actionId: binding.actionId,
            resourceHash: binding.resourceHash,
            actionHash: hash,
            status: 'expired',
            expired: true,
            consumed: false,
        })
        expect(repo.findLatestForAction).toHaveBeenCalledWith({
            requesterId: 'requester',
            actionHash: hash,
            ...binding,
        })
    })
})

/**
 * An in-memory ledger that enforces the same exact-binding consume-once contract as the SQL
 * repository, used to prove wrong actor/resource/tenant and replay never mutate.
 */
class InMemoryLedger {
    readonly rows: AccessRequestRow[]
    readonly mutations: string[] = []
    private next = 1
    constructor(seed: AccessRequestRow[] = []) {
        this.rows = seed
    }
    create(input: NewAccessRequest) {
        const created = row({
            id: `req-${String(this.next++)}`,
            ...input,
        })
        this.rows.push(created)
        return Effect.succeed(created)
    }
    findLatestForAction(lookup: ActionRequestLookup) {
        const matches = this.rows.filter(
            (candidate) =>
                candidate.requesterId === lookup.requesterId &&
                candidate.actionHash === lookup.actionHash &&
                (lookup.actionType === undefined ||
                    lookup.actionType === null ||
                    candidate.actionType === lookup.actionType) &&
                (lookup.actionId === undefined ||
                    lookup.actionId === null ||
                    candidate.actionId === lookup.actionId) &&
                (lookup.resourceHash === undefined ||
                    lookup.resourceHash === null ||
                    candidate.resourceHash === lookup.resourceHash)
        )
        return Effect.succeed(matches.at(-1) ?? null)
    }
    consumeAction(input: ConsumeActionInput) {
        const target = this.rows.find(
            (candidate) =>
                candidate.requesterId === input.requesterId &&
                candidate.actionHash === input.actionHash &&
                candidate.actionType === input.actionType &&
                candidate.actionId === input.actionId &&
                candidate.resourceHash === input.resourceHash &&
                candidate.status === 'approved' &&
                candidate.consumedAt === null &&
                candidate.expiresAt.getTime() > input.now.getTime()
        )
        if (target === undefined) return Effect.succeed(false)
        const index = this.rows.indexOf(target)
        this.rows[index] = {
            ...target,
            status: 'consumed',
            consumedAt: input.now,
        }
        return Effect.succeed(true)
    }
    consume() {
        return Effect.succeed(false)
    }
    roleOf() {
        return Effect.succeed('user')
    }
    countApprovers() {
        return Effect.succeed(2)
    }
    expireStale() {
        return Effect.void
    }
    list() {
        return Effect.succeed(this.rows)
    }
    findById(id: string) {
        return Effect.succeed(this.rows.find((r) => r.id === id) ?? null)
    }
    vote() {
        return Effect.succeed(null)
    }
}

describe('action-bound approval no-mutation-before-consent proof', () => {
    const setup = (
        ledger: InMemoryLedger,
        actor: Actor = Actor.user('admin-1', 'admin')
    ) => {
        const layer = Layer.mergeAll(
            Layer.succeed(
                ApprovalService,
                new ApprovalService.live() as unknown as ApprovalService['Service']
            ),
            Layer.succeed(
                ApprovalRepository,
                ledger as unknown as ApprovalRepositoryShape
            ),
            Layer.succeed(CurrentActor, actor),
            Layer.succeed(HttpRequest, systemRequest),
            Layer.succeed(Correlation, { id: 'test' }),
            Layer.succeed(DatabasePort, {} as never),
            Layer.succeed(AuditService, {
                record: () => Effect.void,
            } as unknown as AuditService['Service']),
            Layer.succeed(StepUpService, {
                assertCritical: () => Effect.void,
                latestProof: () => Effect.succeed(null),
                status: () => Effect.die(new Error('unused')),
            } as unknown as StepUpService['Service'])
        )
        return <A, E>(
            use: (
                approvals: ApprovalService['Service']
            ) => Effect.Effect<
                A,
                E,
                | ApprovalService
                | ApprovalRepository
                | CurrentActor
                | DatabasePort
                | HttpRequest
            >
        ) =>
            Effect.gen(function* () {
                const approvals = yield* ApprovalService
                return yield* use(approvals)
            }).pipe(Effect.provide(layer))
    }

    it('does not run the protected mutation until an approved matching action is consumed once', async () => {
        const approved = row({
            id: 'req-approved',
            requesterId: 'admin-1',
            actionHash: hash,
            status: 'approved',
            approvals: 1,
        })
        const ledger = new InMemoryLedger([approved])
        const mutation = vi.fn(() => Effect.succeed('mutated'))
        const run = setup(ledger)
        const input = {
            ...binding,
        }

        const result = await Effect.runPromise(
            run((approvals) =>
                withActionApproval(input, Effect.suspend(mutation)).pipe(
                    Effect.provideService(ApprovalService, approvals)
                )
            )
        )
        expect(result).toBe('mutated')
        expect(mutation).toHaveBeenCalledTimes(1)
        expect(ledger.rows.find((r) => r.id === 'req-approved')).toMatchObject({
            status: 'consumed',
        })

        // Replay of the same approved action must refuse and not run the mutation again.
        const replay = await Effect.runPromise(
            Effect.flip(
                run((approvals) =>
                    withActionApproval(input, Effect.suspend(mutation)).pipe(
                        Effect.provideService(ApprovalService, approvals)
                    )
                )
            )
        )
        expect(replay).toBeInstanceOf(ApprovalAlreadyConsumed)
        assert(replay instanceof ApprovalAlreadyConsumed)
        expect(replay.publicMessage()).toContain('approval_already_consumed')
        expect(mutation).toHaveBeenCalledTimes(1)
    })

    it('refuses wrong actor/resource/tenant without consuming or mutating', async () => {
        const approved = row({
            id: 'req-approved',
            requesterId: 'admin-1',
            actionHash: hash,
            status: 'approved',
            approvals: 1,
        })
        const ledger = new InMemoryLedger([approved])
        const mutation = vi.fn(() => Effect.succeed('mutated'))

        // Wrong resource (different resourceHash/canonical hash): no consume, no mutation.
        const wrongResource = await Effect.runPromise(
            Effect.flip(
                setup(
                    ledger,
                    Actor.user('admin-1', 'admin')
                )((approvals) =>
                    withActionApproval(
                        {
                            ...binding,
                            resourceHash: 'other-resource',
                        },
                        Effect.suspend(mutation)
                    ).pipe(Effect.provideService(ApprovalService, approvals))
                )
            )
        )
        expect(wrongResource).toBeInstanceOf(ApprovalRequired)
        expect(mutation).not.toHaveBeenCalled()
        expect(ledger.rows[0]?.status).toBe('approved')
        expect(ledger.rows[0]?.consumedAt).toBeNull()

        // Wrong actor cannot spend admin-1's approval.
        const wrongActor = await Effect.runPromise(
            Effect.flip(
                setup(
                    ledger,
                    Actor.user('admin-2', 'admin')
                )((approvals) =>
                    withActionApproval(binding, Effect.suspend(mutation)).pipe(
                        Effect.provideService(ApprovalService, approvals)
                    )
                )
            )
        )
        expect(wrongActor).toBeInstanceOf(ApprovalRequired)
        expect(mutation).not.toHaveBeenCalled()
        expect(ledger.rows[0]?.status).toBe('approved')

        // Different tenant organization encoded in actionId also refuses without consuming.
        const wrongTenant = await Effect.runPromise(
            Effect.flip(
                setup(
                    ledger,
                    Actor.user('admin-1', 'admin')
                )((approvals) =>
                    withActionApproval(
                        {
                            ...binding,
                            actionId: 'org-2:b-1',
                        },
                        Effect.suspend(mutation)
                    ).pipe(Effect.provideService(ApprovalService, approvals))
                )
            )
        )
        expect(wrongTenant).toBeInstanceOf(ApprovalRequired)
        expect(mutation).not.toHaveBeenCalled()
        expect(ledger.rows[0]?.status).toBe('approved')

        // Original actor/resource still consumes exactly once.
        const ok = await Effect.runPromise(
            setup(
                ledger,
                Actor.user('admin-1', 'admin')
            )((approvals) =>
                withActionApproval(binding, Effect.suspend(mutation)).pipe(
                    Effect.provideService(ApprovalService, approvals)
                )
            )
        )
        expect(ok).toBe('mutated')
        expect(mutation).toHaveBeenCalledTimes(1)
        expect(ledger.rows[0]?.status).toBe('consumed')
    })

    it('refuses an expired approved request without mutating', async () => {
        const expired = row({
            id: 'req-expired',
            requesterId: 'admin-1',
            actionHash: hash,
            status: 'approved',
            approvals: 1,
            expiresAt: new Date(Date.now() - 1000),
        })
        const ledger = new InMemoryLedger([expired])
        const mutation = vi.fn(() => Effect.succeed('mutated'))
        const outcome = await Effect.runPromise(
            Effect.flip(
                setup(ledger)((approvals) =>
                    withActionApproval(binding, Effect.suspend(mutation)).pipe(
                        Effect.provideService(ApprovalService, approvals)
                    )
                )
            )
        )
        expect(outcome).toBeInstanceOf(ApprovalExpired)
        assert(outcome instanceof ApprovalExpired)
        expect(outcome.publicMessage()).toContain('approval_expired')
        expect(mutation).not.toHaveBeenCalled()
        expect(ledger.rows[0]?.status).toBe('approved')
    })
})
