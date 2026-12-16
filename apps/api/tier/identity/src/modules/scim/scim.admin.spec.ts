import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'

import { ScimForbidden, ScimInvalid, ScimNotFound } from './scim.errors'
import {
    ScimRepository,
    type ScimGroupRecord,
    type ScimRepositoryShape,
} from './scim.repository'
import { ScimService } from './scim.service'

const now = new Date('2026-01-01T00:00:00Z')

const group = (overrides: Partial<ScimGroupRecord> = {}): ScimGroupRecord => ({
    id: 'g1',
    organizationId: 'org-1',
    displayName: 'Admins',
    externalId: 'g-ext-1',
    role: 'admin',
    members: ['u1', 'u2'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
})

const audit = { record: vi.fn(() => Effect.void) }
const roleService = {
    platformRole: vi.fn((name: string) =>
        Effect.succeed(
            name === 'operator' ? { id: 'role-op', name, rank: 1 } : null
        )
    ),
}

function run<A, E>(
    repository: Partial<ScimRepositoryShape>,
    role: string,
    use: (scim: ScimService['Service']) => Effect.Effect<A, E, unknown>
): Promise<A> {
    const repo = repository as ScimRepositoryShape
    const scim = new ScimService.live(repo)
    return Effect.runPromise(
        use(scim).pipe(
            Effect.provideService(DatabasePort, {} as never),
            Effect.provideService(ScimRepository, repo),
            Effect.provideService(AuditService, audit as never),
            Effect.provideService(RoleService, roleService as never),
            Effect.provideService(CurrentActor, Actor.user('admin-1', role))
        ) as unknown as Effect.Effect<A, E>
    )
}

beforeEach(() => {
    vi.clearAllMocks()
})

describe('SCIM admin group mapping', () => {
    it('lists every group for settings:read and refuses lower roles', async () => {
        const listAllGroups = vi.fn(() =>
            Effect.succeed([
                group(),
                group({ id: 'g2', organizationId: null, role: 'operator' }),
            ])
        )
        const repository: Partial<ScimRepositoryShape> = { listAllGroups }

        const items = await run(repository, 'admin', (scim) =>
            scim.listGroupsForAdmin({ organizationId: 'org-1' })
        )
        expect(listAllGroups).toHaveBeenCalledWith('org-1')
        expect(items).toEqual([
            expect.objectContaining({
                id: 'g1',
                memberCount: 2,
                organizationId: 'org-1',
            }),
            expect.objectContaining({
                id: 'g2',
                organizationId: null,
                role: 'operator',
            }),
        ])

        const denied = await run(repository, 'user', (scim) =>
            Effect.flip(scim.listGroupsForAdmin())
        )
        expect(denied).toBeInstanceOf(ScimForbidden)
    })

    it('sets an organization-scoped group role on the org ladder only', async () => {
        const existing = group({ role: 'member' })
        const updated = { ...existing, role: 'viewer' }
        const updateGroup = vi.fn(() => Effect.succeed(updated))
        const syncGroupRoleBinding = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findGroupById: vi.fn(() => Effect.succeed(existing)),
            updateGroup,
            revokeGroupGrantsExcept: vi.fn(() => Effect.void),
            syncGroupRoleBinding,
        }

        const result = await run(repository, 'admin', (scim) =>
            scim.setGroupRole('g1', 'viewer')
        )
        expect(updateGroup).toHaveBeenCalledWith(
            'g1',
            { role: 'viewer' },
            'org-1'
        )
        expect(syncGroupRoleBinding).toHaveBeenCalledWith(updated)
        expect(result.role).toBe('viewer')
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-group-synced',
                actorId: 'admin-1',
                targetId: 'g1',
            })
        )

        const invalid = await run(repository, 'admin', (scim) =>
            Effect.flip(scim.setGroupRole('g1', 'operator'))
        )
        expect(invalid).toBeInstanceOf(ScimInvalid)
        expect(updateGroup).toHaveBeenCalledTimes(1)

        const cleared = await run(
            {
                ...repository,
                updateGroup: vi.fn(() =>
                    Effect.succeed({ ...existing, role: null })
                ),
            },
            'admin',
            (scim) => scim.setGroupRole('g1', null)
        )
        expect(cleared.role).toBeNull()
    })

    it('validates platform-scoped group roles through RoleService', async () => {
        const existing = group({
            id: 'g-legacy',
            organizationId: null,
            role: 'operator',
            members: [],
        })
        const updateGroup = vi.fn(
            (_id: string, input: { role?: string | null }) =>
                Effect.succeed({ ...existing, role: input.role ?? null })
        )
        const repository: Partial<ScimRepositoryShape> = {
            platformRoleId: vi.fn(() => Effect.succeed('role-op')),
            findGroupById: vi.fn(() => Effect.succeed(existing)),
            updateGroup,
            revokeGroupGrantsExcept: vi.fn(() => Effect.void),
        }

        const invalid = await run(repository, 'admin', (scim) =>
            Effect.flip(scim.setGroupRole('g-legacy', 'viewer'))
        )
        expect(invalid).toBeInstanceOf(ScimInvalid)
        expect(roleService.platformRole).toHaveBeenCalledWith('viewer')
        expect(updateGroup).not.toHaveBeenCalled()

        const valid = await run(repository, 'admin', (scim) =>
            scim.setGroupRole('g-legacy', 'operator')
        )
        expect(valid.role).toBe('operator')
        expect(updateGroup).toHaveBeenCalledWith(
            'g-legacy',
            { role: 'operator' },
            null
        )
    })

    it('refuses missing groups and lower roles with typed errors', async () => {
        const repository: Partial<ScimRepositoryShape> = {
            findGroupById: vi.fn(() => Effect.succeed(null)),
        }
        const missing = await run(repository, 'admin', (scim) =>
            Effect.flip(scim.setGroupRole('missing', 'viewer'))
        )
        expect(missing).toBeInstanceOf(ScimNotFound)

        const forbidden = await run(
            {
                findGroupById: vi.fn(() => Effect.succeed(group())),
            },
            'user',
            (scim) => Effect.flip(scim.setGroupRole('g1', 'viewer'))
        )
        expect(forbidden).toBeInstanceOf(ScimForbidden)
    })
})

describe('SCIM PATCH audit operation classification', () => {
    it('reports update, not reactivate, when active was already true', async () => {
        const mapping = {
            id: 'm1',
            userId: 'u1',
            organizationId: 'org-1',
            externalId: 'ext-1',
            userName: 'jane@example.com',
            active: true,
            createdAt: now,
            updatedAt: now,
        }
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() =>
                Effect.succeed({
                    name: 'Jane',
                    email: 'jane@example.com',
                    emailVerified: true,
                })
            ),
            findUserMappingByExternalId: vi.fn(() => Effect.succeed(null)),
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
            updateUserMapping: vi.fn(() => Effect.succeed(mapping)),
            updateLocalUser: vi.fn(() => Effect.void),
        }
        const actor = {
            tokenId: 'tok-org',
            tokenName: 'Acme IdP',
            createdBy: 'admin-1',
            organizationId: 'org-1',
        }
        const scim = new ScimService.live(repository as ScimRepositoryShape)
        await Effect.runPromise(
            (
                scim.patchUser(
                    'm1',
                    {
                        Operations: [
                            { op: 'replace', path: 'active', value: true },
                        ],
                    },
                    actor
                ) as unknown as Effect.Effect<unknown, unknown>
            ).pipe(
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(
                    ScimRepository,
                    repository as ScimRepositoryShape
                ),
                Effect.provideService(AuditService, audit as never)
            )
        )
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-user-provisioned',
                detail: expect.objectContaining({ operation: 'update' }),
            })
        )
    })

    it('reports reactivate when an inactive mapping becomes active', async () => {
        const mapping = {
            id: 'm1',
            userId: 'u1',
            organizationId: 'org-1',
            externalId: 'ext-1',
            userName: 'jane@example.com',
            active: false,
            createdAt: now,
            updatedAt: now,
        }
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() =>
                Effect.succeed({
                    name: 'Jane',
                    email: 'jane@example.com',
                    emailVerified: true,
                })
            ),
            findUserMappingByExternalId: vi.fn(() => Effect.succeed(null)),
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
            updateUserMapping: vi.fn(() =>
                Effect.succeed({ ...mapping, active: true })
            ),
            updateLocalUser: vi.fn(() => Effect.void),
        }
        const actor = {
            tokenId: 'tok-org',
            tokenName: 'Acme IdP',
            createdBy: 'admin-1',
            organizationId: 'org-1',
        }
        const scim = new ScimService.live(repository as ScimRepositoryShape)
        await Effect.runPromise(
            (
                scim.patchUser(
                    'm1',
                    {
                        Operations: [
                            { op: 'replace', path: 'active', value: true },
                        ],
                    },
                    actor
                ) as unknown as Effect.Effect<unknown, unknown>
            ).pipe(
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(
                    ScimRepository,
                    repository as ScimRepositoryShape
                ),
                Effect.provideService(AuditService, audit as never)
            )
        )
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-user-provisioned',
                detail: expect.objectContaining({ operation: 'reactivate' }),
            })
        )
    })
})
