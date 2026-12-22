import { Cause, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeAppPeerGrant,
    RuntimeAppPeerGrantCreate,
} from '@deployer/bff-contracts/modules/runtime-app/peer'
import type { RuntimeAppAuditEventInsert } from '@deployer/schema/global/runtime/runtime-app-audit'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppPeerRepository,
    type NewRuntimeAppPeerGrantRecord,
    type RuntimeAppPeerRepositoryShape,
    type RevokeRuntimeAppPeerGrantRecord,
    type ServiceOwnerRecord,
} from '../repositories/runtime-app-peer.repository'
import {
    RuntimeAppPeerGrantConflictError,
    RuntimeAppPeerGrantInvalidError,
    RuntimeAppPeerGrantNotFoundError,
    RuntimeAppPeerGrantStaleError,
} from '../runtime-app-peer.errors'

import {
    RuntimeAppPeerService,
    validatePeerGrantFields,
} from './runtime-app-peer.service'

const ORG = currentOrganizationId()
const SOURCE = '11111111-1111-4111-8111-111111111111'
const TARGET = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const ENV = '44444444-4444-4444-8444-444444444444'
const GRANT_ID = '55555555-5555-4555-8555-555555555555'
const NOW = new Date('2026-12-16T00:00:00.000Z')

function grantFixture(
    overrides: Partial<RuntimeAppPeerGrant> = {}
): RuntimeAppPeerGrant {
    return {
        id: GRANT_ID,
        organizationId: ORG,
        projectId: PROJECT,
        environmentId: null,
        sourceServiceId: SOURCE,
        targetServiceId: TARGET,
        allowedScopes: ['peer.read'],
        allowedAudiences: ['peer'],
        status: 'active',
        enabled: true,
        expiresAt: null,
        createdBy: 'user-1',
        reason: null,
        revision: 1,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        ...overrides,
    }
}

const createInput: RuntimeAppPeerGrantCreate = {
    projectId: PROJECT,
    environmentId: null,
    sourceServiceId: SOURCE,
    targetServiceId: TARGET,
    allowedScopes: ['peer.read'],
    allowedAudiences: ['peer'],
    enabled: true,
    expiresAt: null,
    reason: null,
}

function makeRepository(
    seed: readonly RuntimeAppPeerGrant[] = [],
    options: {
        readonly services?: Record<string, ServiceOwnerRecord | null>
        readonly environments?: Record<string, ServiceOwnerRecord | null>
        readonly traces?: Record<string, string>
        readonly audits?: RuntimeAppAuditEventInsert[]
    } = {}
) {
    const rows: RuntimeAppPeerGrant[] = [...seed]
    const audits = options.audits ?? []
    const insert = vi.fn(
        (
            input: NewRuntimeAppPeerGrantRecord
        ): Effect.Effect<RuntimeAppPeerGrant> => {
            const inserted = grantFixture({
                id: GRANT_ID,
                organizationId: ORG,
                projectId: input.projectId,
                environmentId: input.environmentId,
                sourceServiceId: input.sourceServiceId,
                targetServiceId: input.targetServiceId,
                allowedScopes: [...input.allowedScopes],
                allowedAudiences: [...input.allowedAudiences],
                enabled: input.enabled,
                expiresAt: input.expiresAt?.toISOString() ?? null,
                createdBy: input.createdBy,
                reason: input.reason,
            })
            rows.push(inserted)
            return Effect.succeed(inserted)
        }
    )
    const revoke = vi.fn(
        (
            input: RevokeRuntimeAppPeerGrantRecord
        ): Effect.Effect<RuntimeAppPeerGrant | null> => {
            const index = rows.findIndex((row) => row.id === input.id)
            const current = rows[index]
            if (current === undefined) return Effect.succeed(null)
            if (current.revision !== input.expectedRevision) {
                return Effect.succeed(null)
            }
            const updated: RuntimeAppPeerGrant = {
                ...current,
                status: 'revoked',
                enabled: false,
                reason: input.reason,
                revision: current.revision + 1,
                updatedAt: '2026-12-16T00:05:00.000Z',
            }
            rows[index] = updated
            return Effect.succeed(updated)
        }
    )
    const repository: RuntimeAppPeerRepositoryShape = {
        list: vi.fn(() => Effect.succeed(rows)),
        findById: vi.fn((id: string) =>
            Effect.succeed(rows.find((row) => row.id === id) ?? null)
        ),
        findActivePair: vi.fn(
            (input: {
                sourceServiceId: string
                targetServiceId: string
                environmentId: string | null
            }) =>
                Effect.succeed(
                    rows.some(
                        (row) =>
                            row.status === 'active' &&
                            row.sourceServiceId === input.sourceServiceId &&
                            row.targetServiceId === input.targetServiceId &&
                            row.environmentId === input.environmentId
                    )
                )
        ),
        findServiceOwner: vi.fn((serviceId: string) =>
            Effect.succeed(
                serviceId in (options.services ?? {})
                    ? (options.services?.[serviceId] ?? null)
                    : {
                          organizationId: ORG,
                          projectId: PROJECT,
                      }
            )
        ),
        findEnvironmentOwner: vi.fn((environmentId: string) =>
            Effect.succeed(options.environments?.[environmentId] ?? null)
        ),
        insert,
        revoke,
        listKeys: vi.fn(() => Effect.succeed([])),
        rotateKey: vi.fn(() => Effect.succeed(null)),
        retireKey: vi.fn(() =>
            Effect.succeed({ status: 'not_found' as const, key: null })
        ),
        revokeKey: vi.fn(() =>
            Effect.succeed({ status: 'not_found' as const, key: null })
        ),
        recordAudit: vi.fn((event: RuntimeAppAuditEventInsert) => {
            audits.push(event)
            return Effect.succeed(undefined)
        }),
    }
    return { repository, rows, audits, insert, revoke }
}

function makeService(repository: RuntimeAppPeerRepositoryShape) {
    const service = new RuntimeAppPeerService.live()
    const run = <A, E>(
        effect: Effect.Effect<A, E, RuntimeAppPeerRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            Effect.exit(
                effect.pipe(
                    Effect.provideService(
                        RuntimeAppPeerRepository,
                        repository as never
                    ),
                    Effect.provideService(DatabasePort, { db: {} } as never)
                )
            )
        )
    return { service, run }
}

describe('RuntimeAppPeerService.create', () => {
    it('creates a grant, deduplicates lists and records an audit event', async () => {
        const { repository, audits, insert } = makeRepository()
        const { service, run } = makeService(repository)
        const result = await run(
            service.create(
                'user-1',
                {
                    ...createInput,
                    allowedScopes: ['peer.read', 'peer.read', 'peer.write'],
                    allowedAudiences: ['peer', 'peer', 'billing'],
                },
                NOW
            )
        )
        expect(result._tag).toBe('Success')
        if (result._tag !== 'Success') return
        expect(result.value).toMatchObject({
            organizationId: ORG,
            sourceServiceId: SOURCE,
            targetServiceId: TARGET,
            allowedScopes: ['peer.read', 'peer.write'],
            allowedAudiences: ['peer', 'billing'],
            status: 'active',
            revision: 1,
            createdBy: 'user-1',
        })
        expect(insert).toHaveBeenCalledTimes(1)
        const audit = audits.find(
            (event) => event.action === 'auth.peer.grant.create'
        )
        expect(audit).toMatchObject({
            organizationId: ORG,
            action: 'auth.peer.grant.create',
            resourceType: 'peer_grant',
            resourceId: GRANT_ID,
            outcome: 'allowed',
        })
        expect(audit?.metadata).toMatchObject({ actorUserId: 'user-1' })
    })

    it('rejects self-grants, invalid audiences and past expiry', async () => {
        const { repository, insert } = makeRepository()
        const { service, run } = makeService(repository)
        const self = await run(
            service.create(
                'user-1',
                { ...createInput, targetServiceId: SOURCE },
                NOW
            )
        )
        expect(self._tag).toBe('Failure')
        if (self._tag === 'Failure') {
            expect(Cause.squash(self.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantInvalidError
            )
        }
        const badAudience = await run(
            service.create(
                'user-1',
                { ...createInput, allowedAudiences: ['Bad Audience'] },
                NOW
            )
        )
        expect(badAudience._tag).toBe('Failure')
        const past = await run(
            service.create(
                'user-1',
                { ...createInput, expiresAt: '2026-12-15T00:00:00.000Z' },
                NOW
            )
        )
        expect(past._tag).toBe('Failure')
        expect(insert).not.toHaveBeenCalled()
    })

    it('rejects cross-tenant services and environments', async () => {
        const foreign = makeRepository([], {
            services: {
                [SOURCE]: { organizationId: 'org_other', projectId: PROJECT },
            },
        })
        const foreignService = await makeService(foreign.repository).run(
            makeService(foreign.repository).service.create(
                'user-1',
                createInput,
                NOW
            )
        )
        expect(foreignService._tag).toBe('Failure')
        const foreignEnv = makeRepository([], {
            environments: {
                [ENV]: { organizationId: 'org_other', projectId: PROJECT },
            },
        })
        const badEnv = await makeService(foreignEnv.repository).run(
            makeService(foreignEnv.repository).service.create(
                'user-1',
                { ...createInput, environmentId: ENV },
                NOW
            )
        )
        expect(badEnv._tag).toBe('Failure')
        if (badEnv._tag === 'Failure') {
            expect(Cause.squash(badEnv.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantInvalidError
            )
        }
        const projectMismatch = makeRepository([], {
            services: {
                [SOURCE]: { organizationId: ORG, projectId: 'other_project' },
            },
        })
        const mismatch = await makeService(projectMismatch.repository).run(
            makeService(projectMismatch.repository).service.create(
                'user-1',
                createInput,
                NOW
            )
        )
        expect(mismatch._tag).toBe('Failure')
    })

    it('refuses a duplicate active grant with a typed conflict', async () => {
        const existing = makeRepository([grantFixture()])
        const { service, run } = makeService(existing.repository)
        const result = await run(service.create('user-1', createInput, NOW))
        expect(result._tag).toBe('Failure')
        if (result._tag === 'Failure') {
            expect(Cause.squash(result.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantConflictError
            )
        }
        expect(existing.insert).not.toHaveBeenCalled()
    })
})

describe('RuntimeAppPeerService.list and revoke', () => {
    it('lists tenant rows and revokes with revision guard plus audit', async () => {
        const { repository, audits, revoke } = makeRepository([grantFixture()])
        const { service, run } = makeService(repository)
        const listed = await run(service.list({}))
        expect(listed._tag).toBe('Success')
        if (listed._tag === 'Success') {
            expect(listed.value.grants).toHaveLength(1)
        }

        const revoked = await run(
            service.revoke('user-2', GRANT_ID, {
                revision: 1,
                reason: 'rotation',
            })
        )
        expect(revoked._tag).toBe('Success')
        if (revoked._tag !== 'Success') return
        expect(revoked.value).toMatchObject({
            status: 'revoked',
            enabled: false,
            revision: 2,
            reason: 'rotation',
        })
        expect(revoke).toHaveBeenCalledWith({
            id: GRANT_ID,
            expectedRevision: 1,
            revokedBy: 'user-2',
            reason: 'rotation',
        })
        const revokeAudit = audits.find(
            (event) => event.action === 'auth.peer.grant.revoke'
        )
        expect(revokeAudit).toMatchObject({
            action: 'auth.peer.grant.revoke',
            outcome: 'allowed',
            resourceId: GRANT_ID,
            reason: 'rotation',
        })
        expect(revokeAudit?.metadata).toMatchObject({ actorUserId: 'user-2' })
    })

    it('maps missing, stale and already-revoked grants to typed errors', async () => {
        const { service, run } = makeService(makeRepository([]).repository)
        const missing = await run(
            service.revoke('user-1', GRANT_ID, { revision: 1, reason: null })
        )
        expect(missing._tag).toBe('Failure')
        if (missing._tag === 'Failure') {
            expect(Cause.squash(missing.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantNotFoundError
            )
        }

        const existing = makeRepository([grantFixture({ revision: 2 })])
        const stale = await makeService(existing.repository).run(
            makeService(existing.repository).service.revoke(
                'user-1',
                GRANT_ID,
                {
                    revision: 1,
                    reason: null,
                }
            )
        )
        expect(stale._tag).toBe('Failure')
        if (stale._tag === 'Failure') {
            expect(Cause.squash(stale.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantStaleError
            )
        }

        const revokedRows = makeRepository([
            grantFixture({ status: 'revoked', revision: 2 }),
        ])
        const already = await makeService(revokedRows.repository).run(
            makeService(revokedRows.repository).service.revoke(
                'user-1',
                GRANT_ID,
                { revision: 2, reason: null }
            )
        )
        expect(already._tag).toBe('Failure')
        if (already._tag === 'Failure') {
            expect(Cause.squash(already.cause)).toBeInstanceOf(
                RuntimeAppPeerGrantInvalidError
            )
        }
    })

    it('validates peer grant fields purely', () => {
        expect(
            validatePeerGrantFields({
                sourceServiceId: SOURCE,
                targetServiceId: TARGET,
                allowedScopes: ['peer.read'],
                allowedAudiences: ['peer'],
                expiresAt: '2026-12-17T00:00:00.000Z',
                now: NOW,
            })
        ).toMatchObject({ ok: true, scopes: ['peer.read'] })
        expect(
            validatePeerGrantFields({
                sourceServiceId: SOURCE,
                targetServiceId: TARGET,
                allowedScopes: [],
                allowedAudiences: ['peer'],
                expiresAt: null,
                now: NOW,
            }).ok
        ).toBe(false)
    })
})
