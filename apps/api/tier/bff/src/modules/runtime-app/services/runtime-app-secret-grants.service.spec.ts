import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeAppSecretGrant,
    RuntimeAppSecretGrantCreate,
} from '@deployer/bff-contracts/modules/runtime-app/secret-grants'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppSecretGrantsRepository,
    type NewRuntimeAppSecretGrantRecord,
    type RuntimeAppSecretGrantPatch,
    type RuntimeAppSecretGrantsRepositoryShape,
} from '../repositories/runtime-app-secret-grants.repository'
import {
    RuntimeAppSecretGrantConflictError,
    RuntimeAppSecretGrantInvalidError,
    RuntimeAppSecretGrantNotFoundError,
    RuntimeAppSecretGrantStaleError,
} from '../runtime-app-secret-grants.errors'

import { RuntimeAppSecretGrantsService } from './runtime-app-secret-grants.service'

const ORG = currentOrganizationId()
const GRANT_ID = '55555555-5555-4555-8555-555555555555'
const SERVICE = '11111111-1111-4111-8111-111111111111'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const ENV = '44444444-4444-4444-8444-444444444444'
const NOW = new Date('2026-12-16T00:00:00.000Z')
const FUTURE = '2027-01-01T00:00:00.000Z'

function grantFixture(
    overrides: Partial<RuntimeAppSecretGrant> = {}
): RuntimeAppSecretGrant {
    return {
        id: GRANT_ID,
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: null,
        serviceId: SERVICE,
        deploymentId: null,
        secretRef: 'app-secret:API_KEY',
        pathPrefix: null,
        allowRead: true,
        allowRotate: true,
        allowWrite: true,
        stepUpRequired: false,
        rotationIntervalSeconds: 3600,
        expiresAt: null,
        revokedAt: null,
        revision: 1,
        createdBy: 'user-1',
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        ...overrides,
    }
}

const createInput: RuntimeAppSecretGrantCreate = {
    projectId: PROJECT,
    environmentId: null,
    serviceId: SERVICE,
    deploymentId: null,
    secretRef: 'app-secret:API_KEY',
    pathPrefix: null,
    allowRead: true,
    allowRotate: true,
    allowWrite: true,
    stepUpRequired: false,
    rotationIntervalSeconds: 3600,
    expiresAt: null,
}

function makeWorld(
    seed: readonly RuntimeAppSecretGrant[] = [],
    options: {
        readonly audits?: RuntimeAppAuditEventInsert[]
        readonly tenantMatches?: boolean
    } = {}
) {
    const rows: RuntimeAppSecretGrant[] = [...seed]
    const audits = options.audits ?? []
    const tenantMatches = options.tenantMatches ?? true
    const findById = vi.fn((id: string) =>
        Effect.succeed(
            tenantMatches ? (rows.find((row) => row.id === id) ?? null) : null
        )
    )
    const findByScope = vi.fn(
        (
            _scope: {
                projectId: string | null
                environmentId: string | null
                serviceId: string | null
            },
            secretRef: string
        ) =>
            Effect.succeed(
                rows.find(
                    (row) =>
                        row.secretRef === secretRef &&
                        row.projectId === _scope.projectId &&
                        row.environmentId === _scope.environmentId &&
                        row.serviceId === _scope.serviceId
                ) ?? null
            )
    )
    const insert = vi.fn((input: NewRuntimeAppSecretGrantRecord) => {
        const inserted = grantFixture({
            id: GRANT_ID,
            organizationId: ORG,
            projectId: input.projectId,
            environmentId: input.environmentId,
            serviceId: input.serviceId,
            deploymentId: input.deploymentId,
            secretRef: input.secretRef,
            pathPrefix: input.pathPrefix,
            allowRead: input.allowRead,
            allowRotate: input.allowRotate,
            allowWrite: input.allowWrite,
            stepUpRequired: input.stepUpRequired,
            rotationIntervalSeconds: input.rotationIntervalSeconds,
            expiresAt: input.expiresAt?.toISOString() ?? null,
            createdBy: input.createdBy,
        })
        rows.push(inserted)
        return Effect.succeed(inserted)
    })
    const update = vi.fn(
        (input: {
            readonly id: string
            readonly expectedRevision: number
            readonly patch: RuntimeAppSecretGrantPatch
            readonly now: Date
        }) => {
            const index = rows.findIndex(
                (row) =>
                    row.id === input.id &&
                    row.revision === input.expectedRevision
            )
            const current = rows[index]
            if (current === undefined) return Effect.succeed(null)
            const updated: RuntimeAppSecretGrant = {
                ...current,
                ...(input.patch.projectId === undefined
                    ? {}
                    : { projectId: input.patch.projectId }),
                ...(input.patch.environmentId === undefined
                    ? {}
                    : { environmentId: input.patch.environmentId }),
                ...(input.patch.serviceId === undefined
                    ? {}
                    : { serviceId: input.patch.serviceId }),
                ...(input.patch.deploymentId === undefined
                    ? {}
                    : { deploymentId: input.patch.deploymentId }),
                ...(input.patch.secretRef === undefined
                    ? {}
                    : { secretRef: input.patch.secretRef }),
                ...(input.patch.pathPrefix === undefined
                    ? {}
                    : { pathPrefix: input.patch.pathPrefix }),
                ...(input.patch.allowRead === undefined
                    ? {}
                    : { allowRead: input.patch.allowRead }),
                ...(input.patch.allowRotate === undefined
                    ? {}
                    : { allowRotate: input.patch.allowRotate }),
                ...(input.patch.allowWrite === undefined
                    ? {}
                    : { allowWrite: input.patch.allowWrite }),
                ...(input.patch.stepUpRequired === undefined
                    ? {}
                    : { stepUpRequired: input.patch.stepUpRequired }),
                ...(input.patch.rotationIntervalSeconds === undefined
                    ? {}
                    : {
                          rotationIntervalSeconds:
                              input.patch.rotationIntervalSeconds,
                      }),
                ...(input.patch.expiresAt === undefined
                    ? {}
                    : {
                          expiresAt:
                              input.patch.expiresAt === null
                                  ? null
                                  : input.patch.expiresAt.toISOString(),
                      }),
                revision: current.revision + 1,
                updatedAt: input.now.toISOString(),
            }
            rows[index] = updated
            return Effect.succeed(updated)
        }
    )
    const revoke = vi.fn(
        (input: {
            readonly id: string
            readonly expectedRevision: number
            readonly now: Date
        }) => {
            const index = rows.findIndex(
                (row) =>
                    row.id === input.id &&
                    row.revision === input.expectedRevision &&
                    row.revokedAt === null
            )
            const current = rows[index]
            if (current === undefined) return Effect.succeed(null)
            const updated: RuntimeAppSecretGrant = {
                ...current,
                revokedAt: input.now.toISOString(),
                revision: current.revision + 1,
                updatedAt: input.now.toISOString(),
            }
            rows[index] = updated
            return Effect.succeed(updated)
        }
    )
    const repository: RuntimeAppSecretGrantsRepositoryShape = {
        list: vi.fn(() =>
            Effect.succeed({
                grants: rows,
                nextCursor: null,
            })
        ),
        findById,
        findByScope,
        insert,
        update,
        revoke,
        recordAudit: vi.fn((event: RuntimeAppAuditEventInsert) => {
            audits.push(event)
            return Effect.succeed(undefined)
        }),
    }
    return { repository, rows, audits, insert, update, revoke, findById }
}

function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        RuntimeAppSecretGrantsRepository | DatabasePort
    >,
    repository: RuntimeAppSecretGrantsRepositoryShape
) {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RuntimeAppSecretGrantsRepository,
                repository as never
            ),
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
    )
}

describe('RuntimeAppSecretGrantsService', () => {
    it('creates a grant with actor, idempotent conflict and audit', async () => {
        const world = makeWorld()
        const service = new RuntimeAppSecretGrantsService.live()
        const created = await run(
            service.create('user-1', createInput, NOW),
            world.repository
        )
        expect(created).toMatchObject({
            id: GRANT_ID,
            organizationId: ORG,
            secretRef: 'app-secret:API_KEY',
            allowWrite: true,
            revision: 1,
            createdBy: 'user-1',
        })
        expect(world.audits).toMatchObject([
            {
                action: 'secret_grant.create',
                resourceType: 'secret_grant',
                resourceId: GRANT_ID,
                outcome: 'allowed',
                metadata: { actorUserId: 'user-1' },
            },
        ])
        await expect(
            run(service.create('user-1', createInput, NOW), world.repository)
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantConflictError)
    })

    it('validates future expiry and scope requirements', async () => {
        const world = makeWorld()
        const service = new RuntimeAppSecretGrantsService.live()
        await expect(
            run(
                service.create(
                    'user-1',
                    { ...createInput, expiresAt: NOW.toISOString() },
                    NOW
                ),
                world.repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantInvalidError)
        await expect(
            run(
                service.create(
                    'user-1',
                    { ...createInput, projectId: null, environmentId: ENV },
                    NOW
                ),
                world.repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantInvalidError)
        await expect(
            run(
                service.create(
                    'user-1',
                    { ...createInput, expiresAt: FUTURE },
                    NOW
                ),
                world.repository
            )
        ).resolves.toMatchObject({ expiresAt: FUTURE })
    })

    it('lists, gets and isolates cross-tenant/unknown grants as not found', async () => {
        const service = new RuntimeAppSecretGrantsService.live()
        const world = makeWorld([grantFixture()])
        const list = await run(service.list({ limit: 50 }), world.repository)
        expect(list.grants).toHaveLength(1)
        await expect(
            run(service.get(GRANT_ID), world.repository)
        ).resolves.toMatchObject({ id: GRANT_ID })
        await expect(
            run(
                service.get('99999999-9999-4999-8999-999999999999'),
                world.repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantNotFoundError)

        const foreign = makeWorld([grantFixture()], { tenantMatches: false })
        await expect(
            run(service.get(GRANT_ID), foreign.repository)
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantNotFoundError)
    })

    it('updates with revision CAS and audits, rejects stale/conflict', async () => {
        const service = new RuntimeAppSecretGrantsService.live()
        const world = makeWorld([grantFixture()])
        const updated = await run(
            service.update(
                'user-2',
                GRANT_ID,
                {
                    allowWrite: false,
                    stepUpRequired: true,
                    revision: 1,
                },
                NOW
            ),
            world.repository
        )
        expect(updated).toMatchObject({
            allowWrite: false,
            stepUpRequired: true,
            revision: 2,
        })
        expect(world.audits.at(-1)).toMatchObject({
            action: 'secret_grant.update',
            metadata: { actorUserId: 'user-2' },
        })
        await expect(
            run(
                service.update(
                    'user-2',
                    GRANT_ID,
                    { allowRead: false, revision: 1 },
                    NOW
                ),
                world.repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantStaleError)

        const conflictWorld = makeWorld([
            grantFixture(),
            grantFixture({
                id: '66666666-6666-4666-8666-666666666666',
                secretRef: 'app-secret:OTHER',
            }),
        ])
        await expect(
            run(
                service.update(
                    'user-1',
                    GRANT_ID,
                    { secretRef: 'app-secret:OTHER', revision: 1 },
                    NOW
                ),
                conflictWorld.repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantConflictError)
    })

    it('revokes softly, idempotently and audits only the transition', async () => {
        const service = new RuntimeAppSecretGrantsService.live()
        const world = makeWorld([grantFixture()])
        const revoked = await run(
            service.revoke(
                'user-1',
                GRANT_ID,
                { revision: 1, reason: 'cleanup' },
                NOW
            ),
            world.repository
        )
        expect(revoked).toMatchObject({
            revokedAt: NOW.toISOString(),
            revision: 2,
        })
        expect(world.audits).toHaveLength(1)
        expect(world.audits[0]).toMatchObject({
            action: 'secret_grant.revoke',
            reason: 'cleanup',
            metadata: { actorUserId: 'user-1' },
        })
        const again = await run(
            service.revoke(
                'user-1',
                GRANT_ID,
                { revision: 99, reason: 'cleanup' },
                NOW
            ),
            world.repository
        )
        expect(again).toMatchObject({
            revokedAt: NOW.toISOString(),
            revision: 2,
        })
        expect(world.audits).toHaveLength(1)
        await expect(
            run(
                service.revoke(
                    'user-1',
                    GRANT_ID,
                    { revision: 1, reason: null },
                    NOW
                ),
                makeWorld([]).repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantNotFoundError)
    })

    it('rejects malformed cursors', async () => {
        const service = new RuntimeAppSecretGrantsService.live()
        const world = makeWorld()
        await expect(
            run(
                service.list({ limit: 50, cursor: 'not-a-cursor' }),
                world.repository
            )
        ).rejects.toBeInstanceOf(RuntimeAppSecretGrantInvalidError)
    })
})
