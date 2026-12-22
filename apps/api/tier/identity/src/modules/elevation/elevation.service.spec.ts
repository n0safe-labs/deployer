import { Effect, Layer } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { verifyElevationGrant } from '@deployer/auth/authz'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ApprovalExpired,
    ApprovalRequired,
} from '@identity/modules/approval/approval.errors'
import { ApprovalRepository } from '@identity/modules/approval/approval.repository'
import { ApprovalService } from '@identity/modules/approval/approval.service'
import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    ElevationAlreadyActive,
    ElevationAlreadyConsumed,
    ElevationExpired,
    ElevationForbidden,
    ElevationInvalid,
    ElevationNotFound,
    ElevationSigningUnavailable,
    ElevationStepUpRequired,
} from './elevation.errors'
import {
    ElevationRepository,
    type ElevationGrantRow,
    type ElevationListFilter,
    type ElevationRepositoryShape,
    type ElevationRow,
    type NewElevation,
} from './elevation.repository'
import { elevationActionHash, elevationResourceHash } from './elevation.rules'
import { ElevationService } from './elevation.service'

const ORG = 'org-a'
const REQUESTER = 'u-1'
const ELEVATION_ID = 'e-1'

const NOW = new Date()
const FUTURE = new Date(Date.now() + 900_000)

const row = (overrides: Partial<ElevationRow> = {}): ElevationRow => ({
    id: ELEVATION_ID,
    organizationId: ORG,
    requesterId: REQUESTER,
    actionType: 'access.elevation.grant',
    permissions: ['container:exec'],
    roleId: null,
    scopeType: 'project',
    scopeId: 'p-1',
    reason: 'incident 4711 needs a shell',
    breakGlass: false,
    status: 'pending',
    approvalRequestId: 'approval-1',
    grantId: null,
    stepUpProofId: null,
    actionHash: 'a'.repeat(64),
    resourceHash: 'r'.repeat(64),
    ttlSec: 900,
    expiresAt: FUTURE,
    activatedAt: null,
    revokedAt: null,
    revokedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const grant = (
    overrides: Partial<ElevationGrantRow> = {}
): ElevationGrantRow => ({
    id: 'grant-1',
    subjectType: 'user',
    subjectId: REQUESTER,
    roleId: null,
    permissions: ['container:exec'],
    effect: 'allow',
    scopeType: 'project',
    scopeId: 'p-1',
    source: 'elevation',
    grantedBy: REQUESTER,
    dedupeKey: `elevation:${ELEVATION_ID}`,
    notBefore: NOW,
    expiresAt: FUTURE,
    revokedAt: null,
    createdAt: NOW,
    ...overrides,
})

type AuditEvent = {
    readonly action: string
    readonly organizationId?: string | null
    readonly actorId?: string
    readonly targetId?: string
    readonly detail?: Record<string, unknown>
}

describe('ElevationService', () => {
    const repo = {
        create: vi.fn(),
        attachApproval: vi.fn(),
        findById: vi.fn(),
        list: vi.fn(),
        expireStale: vi.fn(),
        activate: vi.fn(),
        revoke: vi.fn(),
        membershipRoleOf: vi.fn(),
    }
    const approval = {
        requestAction: vi.fn(),
        requireAction: vi.fn(),
    }
    const stepUp = {
        assertCritical: vi.fn(),
        latestProof: vi.fn(),
    }
    const auditEvents: AuditEvent[] = []
    const originalAuthSecret = process.env.AUTH_SECRET
    const originalBetterAuthSecret = process.env.BETTER_AUTH_SECRET

    beforeEach(() => {
        vi.clearAllMocks()
        auditEvents.length = 0
        process.env.AUTH_SECRET = 'test-elevation-secret'
        delete process.env.BETTER_AUTH_SECRET

        repo.create.mockImplementation((input: NewElevation) =>
            Effect.succeed(
                row({
                    id: input.id,
                    organizationId: input.organizationId,
                    requesterId: input.requesterId,
                    actionType: input.actionType,
                    permissions: [...input.permissions],
                    roleId: input.roleId,
                    scopeType: input.scopeType,
                    scopeId: input.scopeId,
                    reason: input.reason,
                    breakGlass: input.breakGlass,
                    status: 'pending',
                    approvalRequestId: null,
                    actionHash: input.actionHash,
                    resourceHash: input.resourceHash,
                    ttlSec: input.ttlSec,
                    expiresAt: input.expiresAt,
                    activatedAt: null,
                    revokedAt: null,
                    revokedBy: null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                })
            )
        )
        repo.attachApproval.mockImplementation(
            (id: string, organizationId: string, approvalRequestId: string) =>
                Effect.succeed(
                    row({
                        id,
                        organizationId,
                        approvalRequestId,
                    })
                )
        )
        repo.findById.mockImplementation(() => Effect.succeed(row()))
        repo.list.mockImplementation(() => Effect.succeed([row()]))
        repo.expireStale.mockImplementation(() => Effect.succeed([]))
        repo.activate.mockImplementation(
            (input: {
                elevation: ElevationRow
                now: Date
                stepUpProofId: string | null
            }) => {
                const active = row({
                    ...input.elevation,
                    status: 'active',
                    grantId: 'grant-1',
                    activatedAt: input.now,
                    stepUpProofId: input.stepUpProofId,
                })
                return Effect.succeed({
                    elevation: active,
                    grant: grant({
                        expiresAt: active.expiresAt,
                        roleId: active.roleId,
                        permissions:
                            active.roleId === null ? active.permissions : null,
                    }),
                })
            }
        )
        repo.revoke.mockImplementation(
            (id: string, organizationId: string, actorId: string, now: Date) =>
                Effect.succeed(
                    row({
                        id,
                        organizationId,
                        status: 'revoked',
                        grantId: 'grant-1',
                        revokedAt: now,
                        revokedBy: actorId,
                    })
                )
        )
        repo.membershipRoleOf.mockImplementation(() => Effect.succeed('member'))

        approval.requestAction.mockImplementation(() =>
            Effect.succeed({ id: 'approval-1' })
        )
        approval.requireAction.mockImplementation(() => Effect.void)
        stepUp.assertCritical.mockImplementation(() => Effect.void)
        stepUp.latestProof.mockImplementation(() =>
            Effect.succeed({
                id: 'proof-1',
                method: 'passkey' as const,
                verifiedAt: new Date(),
            })
        )
    })

    afterEach(() => {
        if (originalAuthSecret === undefined) {
            delete process.env.AUTH_SECRET
        } else {
            process.env.AUTH_SECRET = originalAuthSecret
        }
        if (originalBetterAuthSecret === undefined) {
            delete process.env.BETTER_AUTH_SECRET
        } else {
            process.env.BETTER_AUTH_SECRET = originalBetterAuthSecret
        }
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            service: ElevationService['Service']
        ) => Effect.Effect<
            A,
            E,
            | CurrentActor
            | ElevationRepository
            | ApprovalService
            | ApprovalRepository
            | StepUpService
            | AuditService
            | DatabasePort
            | HttpRequest
        >,
        organizationId = ORG
    ): Promise<A> => {
        const layer = Layer.mergeAll(
            Layer.succeed(
                ElevationService,
                new ElevationService.live() as unknown as ElevationService['Service']
            ),
            Layer.succeed(
                ElevationRepository,
                repo as unknown as ElevationRepositoryShape
            ),
            Layer.succeed(
                ApprovalService,
                approval as unknown as ApprovalService['Service']
            ),
            Layer.succeed(ApprovalRepository, {} as never),
            Layer.succeed(
                StepUpService,
                stepUp as unknown as StepUpService['Service']
            ),
            Layer.succeed(AuditService, {
                record: (event: AuditEvent) => {
                    auditEvents.push(event)
                    return Effect.void
                },
            } as unknown as AuditService['Service']),
            Layer.succeed(CurrentActor, actor),
            Layer.succeed(DatabasePort, {} as never),
            Layer.succeed(HttpRequest, systemRequest),
            Layer.succeed(Correlation, { id: 'test' })
        )
        const effect = Effect.gen(function* () {
            const service = yield* ElevationService
            return yield* use(service)
        }).pipe(Effect.provide(layer))
        return runWithTenant(organizationId, () => Effect.runPromise(effect))
    }

    const requestInput = {
        permissions: ['container:exec'],
        scopeType: 'project',
        scopeId: 'p-1',
        reason: 'incident 4711 needs a shell',
        ttlSec: 900,
    }

    it('creates a pending elevation bound to the trusted active org and requests action approval', async () => {
        const created = await run(
            Actor.user(REQUESTER, 'user'),
            (service) => service.request(requestInput),
            'org-from-tenant'
        )
        const createInput = repo.create.mock.calls[0]?.[0] as NewElevation
        expect(createInput).toMatchObject({
            organizationId: 'org-from-tenant',
            requesterId: REQUESTER,
            actionType: 'access.elevation.grant',
            permissions: ['container:exec'],
            scopeType: 'project',
            scopeId: 'p-1',
        })
        expect(createInput.actionHash).toBe(
            elevationActionHash(
                'access.elevation.grant',
                createInput.id,
                createInput.resourceHash
            )
        )
        expect(createInput.resourceHash).toBe(
            elevationResourceHash({
                organizationId: 'org-from-tenant',
                scopeType: 'project',
                scopeId: 'p-1',
                permissions: ['container:exec'],
                roleId: null,
            })
        )
        expect(approval.requestAction).toHaveBeenCalledWith({
            actionType: 'access.elevation.grant',
            actionId: createInput.id,
            resourceHash: createInput.resourceHash,
            scope: {
                organizationId: 'org-from-tenant',
                scopeType: 'project',
                scopeId: 'p-1',
            },
            reason: 'incident 4711 needs a shell',
            ttlSec: 900,
        })
        expect(repo.attachApproval).toHaveBeenCalledWith(
            createInput.id,
            'org-from-tenant',
            'approval-1',
            expect.any(Date)
        )
        expect(created.approvalRequestId).toBe('approval-1')
        expect(auditEvents).toEqual([
            expect.objectContaining({
                action: 'access-elevation-requested',
                organizationId: 'org-from-tenant',
                actorId: REQUESTER,
                targetId: createInput.id,
                detail: expect.objectContaining({
                    elevationId: createInput.id,
                    actionType: 'access.elevation.grant',
                    approvalRequestId: 'approval-1',
                }),
            }),
        ])
    })

    it('uses access.break_glass for a break-glass request', async () => {
        await run(Actor.user(REQUESTER, 'user'), (service) =>
            service.request({ ...requestInput, breakGlass: true, ttlSec: 1200 })
        )
        expect(approval.requestAction).toHaveBeenCalledWith(
            expect.objectContaining({ actionType: 'access.break_glass' })
        )
    })

    it('refuses invalid input and system actors before writing anything', async () => {
        const invalid = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.request({ ...requestInput, reason: 'short' }))
        )
        expect(invalid).toBeInstanceOf(ElevationInvalid)
        expect(repo.create).not.toHaveBeenCalled()
        expect(approval.requestAction).not.toHaveBeenCalled()

        const system = await run(Actor.system('worker'), (service) =>
            Effect.flip(service.request(requestInput))
        )
        expect(system).toBeInstanceOf(ElevationForbidden)
        expect(repo.create).not.toHaveBeenCalled()
    })

    it('activates with step-up + approval, inserts the elevation grant and signs a verifiable token', async () => {
        const result = await run(Actor.user(REQUESTER, 'user'), (service) =>
            service.activate(ELEVATION_ID)
        )
        expect(stepUp.assertCritical).toHaveBeenCalledTimes(1)
        expect(approval.requireAction).toHaveBeenCalledWith({
            actionType: 'access.elevation.grant',
            actionId: ELEVATION_ID,
            resourceHash: 'r'.repeat(64),
        })
        expect(repo.activate).toHaveBeenCalledWith(
            expect.objectContaining({
                elevation: expect.objectContaining({ id: ELEVATION_ID }),
                actorId: REQUESTER,
                stepUpProofId: 'proof-1',
            })
        )
        expect(result.elevation.status).toBe('active')
        expect(result.grant.source).toBe('elevation')
        const payload = verifyElevationGrant(
            result.token,
            'test-elevation-secret',
            {
                now: Date.now(),
                nodeId: null,
                requiredPermissions: ['container:exec'],
            }
        )
        expect(payload).toMatchObject({
            kind: 'exec_elevation',
            elevationId: ELEVATION_ID,
            grantId: 'grant-1',
            actorId: REQUESTER,
            organizationId: ORG,
            nodeId: null,
            permissions: ['container:exec'],
        })
        expect(payload?.nonce.length).toBeGreaterThan(0)
        expect(auditEvents).toEqual([
            expect.objectContaining({
                action: 'access-elevation-activated',
                organizationId: ORG,
                actorId: REQUESTER,
                targetId: ELEVATION_ID,
                detail: expect.objectContaining({
                    elevationId: ELEVATION_ID,
                    grantId: 'grant-1',
                    stepUpProofId: 'proof-1',
                }),
            }),
        ])
    })

    it('refuses activation without critical step-up', async () => {
        stepUp.assertCritical.mockImplementation(() =>
            Effect.fail(
                new ForbiddenError(
                    'step-up required: verify with a passkey and retry'
                )
            )
        )
        const error = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(error).toBeInstanceOf(ElevationStepUpRequired)
        expect(approval.requireAction).not.toHaveBeenCalled()
        expect(repo.activate).not.toHaveBeenCalled()
    })

    it('surfaces missing and expired approval failures and never activates', async () => {
        approval.requireAction.mockImplementationOnce(() =>
            Effect.fail(new ApprovalRequired({ actionHash: 'h' }))
        )
        const missing = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(missing).toBeInstanceOf(ApprovalRequired)

        approval.requireAction.mockImplementationOnce(() =>
            Effect.fail(
                new ApprovalExpired({
                    requestId: 'approval-1',
                    actionHash: 'h',
                })
            )
        )
        const expired = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(expired).toBeInstanceOf(ApprovalExpired)
        expect(repo.activate).not.toHaveBeenCalled()
    })

    it('refuses activation by a non-owner, an already active row and an expired row', async () => {
        const notOwner = await run(Actor.user('other', 'admin'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(notOwner).toBeInstanceOf(ElevationForbidden)
        expect(stepUp.assertCritical).not.toHaveBeenCalled()

        repo.findById.mockImplementationOnce(() =>
            Effect.succeed(row({ status: 'active', grantId: 'grant-1' }))
        )
        const active = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(active).toBeInstanceOf(ElevationAlreadyActive)

        repo.findById.mockImplementationOnce(() =>
            Effect.succeed(
                row({
                    status: 'pending',
                    expiresAt: new Date(Date.now() - 1_000),
                })
            )
        )
        const expired = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(expired).toBeInstanceOf(ElevationExpired)
        expect(repo.activate).not.toHaveBeenCalled()
    })

    it('refuses activation when no signing secret is configured', async () => {
        delete process.env.AUTH_SECRET
        delete process.env.BETTER_AUTH_SECRET
        const error = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.activate(ELEVATION_ID))
        )
        expect(error).toBeInstanceOf(ElevationSigningUnavailable)
        expect(repo.activate).not.toHaveBeenCalled()
    })

    it('revokes as the requester or an approver, refuses other callers, and audits with org', async () => {
        const revoked = await run(Actor.user(REQUESTER, 'user'), (service) =>
            service.revoke(ELEVATION_ID)
        )
        expect(revoked.status).toBe('revoked')
        expect(repo.revoke).toHaveBeenCalledWith(
            ELEVATION_ID,
            ORG,
            REQUESTER,
            expect.any(Date)
        )
        expect(auditEvents).toEqual([
            expect.objectContaining({
                action: 'access-elevation-revoked',
                organizationId: ORG,
                actorId: REQUESTER,
                targetId: ELEVATION_ID,
                detail: expect.objectContaining({
                    elevationId: ELEVATION_ID,
                    grantId: 'grant-1',
                }),
            }),
        ])

        await run(Actor.user('admin-1', 'admin'), (service) =>
            service.revoke(ELEVATION_ID)
        )
        expect(repo.revoke).toHaveBeenCalledTimes(2)

        const denied = await run(Actor.user('viewer-1', 'viewer'), (service) =>
            Effect.flip(service.revoke(ELEVATION_ID))
        )
        expect(denied).toBeInstanceOf(ElevationForbidden)

        repo.findById.mockImplementationOnce(() =>
            Effect.succeed(row({ status: 'revoked', revokedBy: REQUESTER }))
        )
        const consumed = await run(Actor.user(REQUESTER, 'user'), (service) =>
            Effect.flip(service.revoke(ELEVATION_ID))
        )
        expect(consumed).toBeInstanceOf(ElevationAlreadyConsumed)
    })

    it('scopes get/list to the active tenant and only widens for approval:approve', async () => {
        repo.findById.mockImplementation((id: string, org: string) =>
            Effect.succeed(org === ORG && id === ELEVATION_ID ? row() : null)
        )
        repo.list.mockImplementation((filter: ElevationListFilter) =>
            Effect.succeed(
                filter.organizationId === ORG
                    ? [row({ requesterId: filter.requesterId ?? REQUESTER })]
                    : []
            )
        )

        const foreignGet = await run(
            Actor.user(REQUESTER, 'user'),
            (service) => Effect.flip(service.get(ELEVATION_ID)),
            'org-b'
        )
        expect(foreignGet).toBeInstanceOf(ElevationNotFound)
        const foreignList = await run(
            Actor.user(REQUESTER, 'user'),
            (service) => service.list(),
            'org-b'
        )
        expect(foreignList).toEqual([])

        const otherUserGet = await run(Actor.user('other', 'user'), (service) =>
            Effect.flip(service.get(ELEVATION_ID))
        )
        expect(otherUserGet).toBeInstanceOf(ElevationForbidden)
        await run(Actor.user('other', 'user'), (service) => service.list())
        expect(repo.list).toHaveBeenLastCalledWith(
            expect.objectContaining({
                organizationId: ORG,
                requesterId: 'other',
            })
        )

        await run(Actor.user('admin-1', 'admin'), (service) => service.list())
        expect(repo.list).toHaveBeenLastCalledWith(
            expect.objectContaining({ organizationId: ORG })
        )
        expect(repo.list.mock.calls.at(-1)?.[0]).not.toHaveProperty(
            'requesterId'
        )
    })

    it('marks stale rows expired on access and writes access-elevation-expired audit rows', async () => {
        const expired = row({ status: 'expired' })
        repo.expireStale.mockImplementation(() => Effect.succeed([expired]))
        repo.findById.mockImplementation(() => Effect.succeed(expired))
        const result = await run(Actor.user(REQUESTER, 'user'), (service) =>
            service.get(ELEVATION_ID)
        )
        expect(result.status).toBe('expired')
        expect(auditEvents).toEqual([
            expect.objectContaining({
                action: 'access-elevation-expired',
                organizationId: ORG,
                actorId: REQUESTER,
                targetId: ELEVATION_ID,
            }),
        ])
    })
})
