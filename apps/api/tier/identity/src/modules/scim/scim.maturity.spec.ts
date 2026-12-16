import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { HttpRequest, systemRequest } from '@n0safe-labs/effect-core'

import { provisionUserAccount } from '@deployer/auth/server'
import { AuthCoreService } from '@deployer/shared/core/modules/auth/services/auth-core.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'

import {
    ScimConflict,
    ScimInvalid,
    ScimNotFound,
    isUniqueViolation,
} from './scim.errors'
import { SCIM_PATCH_SCHEMA, SCIM_ROLE_EXTENSION } from './scim.patch'
import {
    ScimRepository,
    type ScimGroupRecord,
    type ScimRepositoryShape,
    type ScimUserRecord,
} from './scim.repository'
import { SCIM_USER_SCHEMA, ScimService, type ScimActor } from './scim.service'

vi.mock('@deployer/auth/server', () => ({
    provisionUserAccount: vi.fn(() => Promise.resolve('user-new')),
}))

const now = new Date('2026-01-01T00:00:00Z')

const audit = { record: vi.fn(() => Effect.void) }

const platformActor: ScimActor = {
    tokenId: 'tok-platform',
    tokenName: 'Legacy',
    createdBy: 'admin-1',
    organizationId: null,
}

const orgActor: ScimActor = {
    tokenId: 'tok-org',
    tokenName: 'Acme IdP',
    createdBy: 'admin-2',
    organizationId: 'org-1',
}

const userMapping = (
    overrides: Partial<ScimUserRecord> = {}
): ScimUserRecord => ({
    id: 'm1',
    userId: 'u1',
    organizationId: 'org-1',
    externalId: 'ext-1',
    userName: 'jane@example.com',
    active: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
})

const groupRecord = (
    overrides: Partial<ScimGroupRecord> = {}
): ScimGroupRecord => ({
    id: 'g1',
    organizationId: 'org-1',
    displayName: 'Admins',
    externalId: 'g-ext-1',
    role: 'admin',
    members: ['u1'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
})

const localUser = (overrides: Record<string, unknown> = {}) => ({
    name: 'Jane Doe',
    email: 'jane@example.com',
    emailVerified: true,
    ...overrides,
})

type Env =
    DatabasePort | ScimRepository | AuditService | HttpRequest | AuthCoreService

function run<A, E>(
    repository: Partial<ScimRepositoryShape>,
    use: (scim: ScimService['Service']) => Effect.Effect<A, E, Env>
): Promise<A> {
    const repo = repository as ScimRepositoryShape
    const scim = new ScimService.live(repo)
    return Effect.runPromise(
        use(scim).pipe(
            Effect.provideService(DatabasePort, {} as never),
            Effect.provideService(ScimRepository, repo),
            Effect.provideService(AuditService, audit as never),
            Effect.provideService(HttpRequest, systemRequest),
            Effect.provideService(AuthCoreService, {
                instance: {},
            } as never)
        )
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(provisionUserAccount).mockImplementation(() =>
        Promise.resolve('user-new')
    )
})

describe('SCIM PATCH and PUT semantics', () => {
    it('applies pathless User replace objects across name, email and userName', async () => {
        const mapping = userMapping()
        const updateUserMapping = vi.fn(() =>
            Effect.succeed({ ...mapping, externalId: 'ext-2' })
        )
        const updateLocalUser = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
            findUserMappingByExternalId: vi.fn(() => Effect.succeed(null)),
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
            updateUserMapping,
            updateLocalUser,
        }

        const result = await run(repository, (scim) =>
            scim.patchUser(
                'm1',
                {
                    schemas: [SCIM_PATCH_SCHEMA],
                    Operations: [
                        {
                            op: 'replace',
                            value: {
                                userName: 'Jane.Doe@Example.com',
                                externalId: 'ext-2',
                                active: true,
                                displayName: 'Jane Doe',
                                emails: [{ value: 'Jane.Doe@Example.com' }],
                            },
                        },
                    ],
                },
                orgActor
            )
        )

        expect(updateUserMapping).toHaveBeenCalledWith(
            'm1',
            {
                externalId: 'ext-2',
                userName: 'jane.doe@example.com',
                active: true,
            },
            'org-1'
        )
        expect(updateLocalUser).toHaveBeenCalledWith('u1', {
            name: 'Jane Doe',
            email: 'jane.doe@example.com',
            banned: false,
        })
        expect(result).toMatchObject({
            schemas: [SCIM_USER_SCHEMA],
            id: 'm1',
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-user-provisioned',
                detail: expect.objectContaining({ operation: 'update' }),
            })
        )
    })

    it('updates name.givenName and removes externalId with the right paths', async () => {
        const mapping = userMapping()
        const updateUserMapping = vi.fn(() => Effect.succeed(mapping))
        const updateLocalUser = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
            updateUserMapping,
            updateLocalUser,
        }

        await run(repository, (scim) =>
            scim.patchUser(
                'm1',
                {
                    Operations: [
                        {
                            op: 'replace',
                            path: 'name.givenName',
                            value: 'Janet',
                        },
                        { op: 'remove', path: 'externalId' },
                    ],
                },
                orgActor
            )
        )

        expect(updateLocalUser).toHaveBeenCalledWith('u1', {
            name: 'Janet Doe',
        })
        expect(updateUserMapping).toHaveBeenCalledWith(
            'm1',
            { externalId: null },
            'org-1'
        )
    })

    it('rejects unknown operations and paths with typed scimType codes', async () => {
        const mapping = userMapping()
        const updateUserMapping = vi.fn(() => Effect.succeed(mapping))
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
            updateUserMapping,
        }

        const badOp = await run(repository, (scim) =>
            Effect.flip(
                scim.patchUser(
                    'm1',
                    {
                        Operations: [
                            { op: 'upsert', path: 'active', value: false },
                        ],
                    },
                    orgActor
                )
            )
        )
        expect(badOp).toBeInstanceOf(ScimInvalid)
        expect((badOp as ScimInvalid).scimType).toBe('invalidSyntax')

        const badPath = await run(repository, (scim) =>
            Effect.flip(
                scim.patchUser(
                    'm1',
                    {
                        Operations: [
                            {
                                op: 'replace',
                                path: 'enterprise.zombie',
                                value: 'x',
                            },
                        ],
                    },
                    orgActor
                )
            )
        )
        expect(badPath).toBeInstanceOf(ScimInvalid)
        expect((badPath as ScimInvalid).scimType).toBe('invalidPath')

        const badSchema = await run(repository, (scim) =>
            Effect.flip(
                scim.patchUser(
                    'm1',
                    {
                        schemas: ['urn:wrong'],
                        Operations: [
                            { op: 'replace', path: 'active', value: false },
                        ],
                    },
                    orgActor
                )
            )
        )
        expect(badSchema).toBeInstanceOf(ScimInvalid)
        expect((badSchema as ScimInvalid).scimType).toBe('invalidSyntax')
        expect(updateUserMapping).not.toHaveBeenCalled()
    })

    it('removes members by value filter and by index', async () => {
        const group = groupRecord({ members: ['u1', 'u2'] })
        const m1 = userMapping({ id: 'm1', userId: 'u1' })
        const m2 = userMapping({
            id: 'm2',
            userId: 'u2',
            userName: 'bob@example.com',
        })
        const updateGroup = vi.fn(
            (
                _id: string,
                input: {
                    displayName?: string
                    externalId?: string | null
                    role?: string | null
                    members?: readonly string[]
                },
                organizationId: string | null
            ) =>
                Effect.succeed<ScimGroupRecord>({
                    id: group.id,
                    organizationId,
                    displayName: input.displayName ?? group.displayName,
                    externalId:
                        input.externalId === undefined
                            ? group.externalId
                            : input.externalId,
                    role: input.role === undefined ? group.role : input.role,
                    members: input.members ?? group.members,
                    createdAt: group.createdAt,
                    updatedAt: group.updatedAt,
                })
        )
        const syncGroupRoleBinding = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findGroup: vi.fn(() => Effect.succeed(group)),
            findUserMappingByUserId: vi.fn((userId: string) =>
                Effect.succeed(
                    userId === 'u1' ? m1 : userId === 'u2' ? m2 : null
                )
            ),
            updateGroup,
            revokeGroupGrantsExcept: vi.fn(() => Effect.void),
            syncGroupRoleBinding,
        }

        const byFilter = await run(repository, (scim) =>
            scim.patchGroup(
                'g1',
                {
                    Operations: [
                        {
                            op: 'remove',
                            path: 'members[value eq "m2"]',
                        },
                    ],
                },
                orgActor
            )
        )
        expect(updateGroup).toHaveBeenCalledWith(
            'g1',
            {
                displayName: 'Admins',
                externalId: 'g-ext-1',
                role: 'admin',
                members: ['u1'],
            },
            'org-1'
        )
        expect(syncGroupRoleBinding).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'g1', members: ['u1'] })
        )
        expect(byFilter.members).toEqual([{ value: 'm1' }])

        updateGroup.mockClear()
        await run(repository, (scim) =>
            scim.patchGroup(
                'g1',
                {
                    Operations: [{ op: 'remove', path: 'members[1]' }],
                },
                orgActor
            )
        )
        expect(updateGroup).toHaveBeenCalledWith(
            'g1',
            expect.objectContaining({ members: ['u1'] }),
            'org-1'
        )
    })

    it('reports noTarget for missing member index or value', async () => {
        const group = groupRecord()
        const repository: Partial<ScimRepositoryShape> = {
            findGroup: vi.fn(() => Effect.succeed(group)),
            findUserMappingByUserId: vi.fn(() => Effect.succeed(userMapping())),
            findUserMapping: vi.fn(() => Effect.succeed(null)),
            updateGroup: vi.fn(() => Effect.succeed(group)),
        }

        const outOfRange = await run(repository, (scim) =>
            Effect.flip(
                scim.patchGroup(
                    'g1',
                    { Operations: [{ op: 'remove', path: 'members[3]' }] },
                    orgActor
                )
            )
        )
        expect(outOfRange).toBeInstanceOf(ScimInvalid)
        expect((outOfRange as ScimInvalid).scimType).toBe('noTarget')

        const missing = await run(repository, (scim) =>
            Effect.flip(
                scim.patchGroup(
                    'g1',
                    {
                        Operations: [
                            {
                                op: 'remove',
                                path: 'members',
                                value: [{ value: 'missing' }],
                            },
                        ],
                    },
                    orgActor
                )
            )
        )
        expect(missing).toBeInstanceOf(ScimInvalid)
        expect((missing as ScimInvalid).scimType).toBe('noTarget')
    })

    it('replaces a User through PUT and audits the replace', async () => {
        const mapping = userMapping()
        const updateUserMapping = vi.fn(() => Effect.succeed(mapping))
        const updateLocalUser = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
            findUserMappingByExternalId: vi.fn(() => Effect.succeed(null)),
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
            updateUserMapping,
            updateLocalUser,
        }

        await run(repository, (scim) =>
            scim.replaceUser(
                'm1',
                {
                    userName: 'Jane.New@Example.com',
                    externalId: 'ext-new',
                    displayName: 'Jane New',
                    emails: [{ value: 'jane.new@example.com', primary: true }],
                    active: true,
                },
                orgActor
            )
        )
        expect(updateUserMapping).toHaveBeenCalledWith(
            'm1',
            {
                userName: 'jane.new@example.com',
                externalId: 'ext-new',
                active: true,
            },
            'org-1'
        )
        expect(updateLocalUser).toHaveBeenCalledWith('u1', {
            name: 'Jane New',
            email: 'jane.new@example.com',
            banned: false,
        })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-user-provisioned',
                detail: expect.objectContaining({ operation: 'replace' }),
            })
        )
    })

    it('replaces a Group through PUT and syncs its org role binding', async () => {
        const group = groupRecord()
        const updated = {
            ...group,
            displayName: 'Viewers',
            externalId: 'g-ext-2',
            role: 'viewer',
            members: [],
        }
        const updateGroup = vi.fn(() => Effect.succeed(updated))
        const syncGroupRoleBinding = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findGroup: vi.fn(() => Effect.succeed(group)),
            findGroupByExternalId: vi.fn(() => Effect.succeed(null)),
            updateGroup,
            revokeGroupGrantsExcept: vi.fn(() => Effect.void),
            syncGroupRoleBinding,
        }

        const result = await run(repository, (scim) =>
            scim.replaceGroup(
                'g1',
                {
                    displayName: 'Viewers',
                    externalId: 'g-ext-2',
                    members: [],
                    [SCIM_ROLE_EXTENSION]: { role: 'viewer' },
                },
                orgActor
            )
        )
        expect(updateGroup).toHaveBeenCalledWith(
            'g1',
            {
                displayName: 'Viewers',
                externalId: 'g-ext-2',
                role: 'viewer',
                members: [],
            },
            'org-1'
        )
        expect(syncGroupRoleBinding).toHaveBeenCalledWith(updated)
        expect(result[SCIM_ROLE_EXTENSION]).toEqual({ role: 'viewer' })
    })
})

describe('SCIM conflicts', () => {
    it('detects nested database unique violations', () => {
        expect(isUniqueViolation({ code: '23505' })).toBe(true)
        expect(
            isUniqueViolation({ cause: { driverError: { code: '23505' } } })
        ).toBe(true)
        expect(
            isUniqueViolation({
                message:
                    'duplicate key value violates unique constraint "user_email"',
            })
        ).toBe(true)
        expect(isUniqueViolation({ code: '23514' })).toBe(false)
    })

    it('returns 409 conflict for duplicate userName on provision and patch', async () => {
        const existing = userMapping({
            id: 'm2',
            userId: 'u2',
            userName: 'taken@example.com',
        })
        const repository: Partial<ScimRepositoryShape> = {
            findUserMappingByUserName: vi.fn(() => Effect.succeed(existing)),
        }
        const duplicateCreate = await run(repository, (scim) =>
            Effect.flip(
                scim.createUser({ userName: 'taken@example.com' }, orgActor)
            )
        )
        expect(duplicateCreate).toBeInstanceOf(ScimConflict)
        expect(provisionUserAccount).not.toHaveBeenCalled()

        const mapping = userMapping()
        const updateUserMapping = vi.fn(() => Effect.succeed(mapping))
        const repositoryPatch: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
            findUserMappingByUserName: vi.fn(() => Effect.succeed(existing)),
            updateUserMapping,
        }
        const duplicatePatch = await run(repositoryPatch, (scim) =>
            Effect.flip(
                scim.patchUser(
                    'm1',
                    {
                        Operations: [
                            {
                                op: 'replace',
                                path: 'userName',
                                value: 'taken@example.com',
                            },
                        ],
                    },
                    orgActor
                )
            )
        )
        expect(duplicatePatch).toBeInstanceOf(ScimConflict)
        expect(updateUserMapping).not.toHaveBeenCalled()
    })

    it('maps a duplicate-email unique violation during account provisioning to ScimConflict', async () => {
        vi.mocked(provisionUserAccount).mockRejectedValueOnce({ code: '23505' })
        const repository: Partial<ScimRepositoryShape> = {
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
        }
        const outcome = await run(repository, (scim) =>
            Effect.flip(
                scim.createUser(
                    { userName: 'jane@example.com' },
                    { ...platformActor }
                )
            )
        )
        expect(outcome).toBeInstanceOf(ScimConflict)
    })

    it('returns ScimConflict for a group externalId clash on PATCH', async () => {
        const group = groupRecord()
        const repository: Partial<ScimRepositoryShape> = {
            findGroup: vi.fn(() => Effect.succeed(group)),
            findGroupByExternalId: vi.fn(() =>
                Effect.succeed(groupRecord({ id: 'g2', externalId: 'g-ext-2' }))
            ),
            updateGroup: vi.fn(() => Effect.succeed(group)),
        }
        const outcome = await run(repository, (scim) =>
            Effect.flip(
                scim.patchGroup(
                    'g1',
                    {
                        Operations: [
                            {
                                op: 'replace',
                                path: 'externalId',
                                value: 'g-ext-2',
                            },
                        ],
                    },
                    orgActor
                )
            )
        )
        expect(outcome).toBeInstanceOf(ScimConflict)
        expect(repository.updateGroup).not.toHaveBeenCalled()
    })
})

describe('SCIM tenant scoping and organization role bindings', () => {
    it('scopes user and group reads to the token organization', async () => {
        const mapping = userMapping()
        const listUserMappings = vi.fn(() => Effect.succeed([mapping]))
        const listGroups = vi.fn(() => Effect.succeed([]))
        const findUserMapping = vi.fn(() => Effect.succeed(null))
        const findGroup = vi.fn(() => Effect.succeed(null))
        const repository: Partial<ScimRepositoryShape> = {
            listUserMappings,
            localUser: vi.fn(() => Effect.succeed(localUser())),
            listGroups,
            findUserMapping,
            findGroup,
        }

        const listed = await run(repository, (scim) =>
            scim.listUsers({ startIndex: 1, count: 100 }, orgActor)
        )
        expect(listUserMappings).toHaveBeenCalledWith('org-1')
        expect(listed.Resources).toHaveLength(1)

        const missingUser = await run(repository, (scim) =>
            Effect.flip(scim.getUser('m-other', orgActor))
        )
        expect(missingUser).toBeInstanceOf(ScimNotFound)
        expect(findUserMapping).toHaveBeenCalledWith('m-other', 'org-1')

        await run(repository, (scim) =>
            scim.listGroups({ startIndex: 1, count: 100 }, orgActor)
        )
        expect(listGroups).toHaveBeenCalledWith('org-1')

        const missingGroup = await run(repository, (scim) =>
            Effect.flip(scim.getGroup('g-other', orgActor))
        )
        expect(missingGroup).toBeInstanceOf(ScimNotFound)
        expect(findGroup).toHaveBeenCalledWith('g-other', 'org-1')
    })

    it('creates an org-scoped user mapping and membership without clobbering roles', async () => {
        const mapping = userMapping({
            id: 'm-new',
            userId: 'user-new',
            userName: 'new@example.com',
            externalId: null,
        })
        const insertUserMapping = vi.fn(() => Effect.succeed(mapping))
        const ensureOrganizationMember = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
            insertUserMapping,
            ensureOrganizationMember,
            localUser: vi.fn(() =>
                Effect.succeed(localUser({ email: 'new@example.com' }))
            ),
        }
        const result = await run(repository, (scim) =>
            scim.createUser(
                { userName: 'new@example.com', externalId: null },
                orgActor
            )
        )
        expect(insertUserMapping).toHaveBeenCalledWith({
            userId: 'user-new',
            organizationId: 'org-1',
            externalId: null,
            userName: 'new@example.com',
        })
        expect(ensureOrganizationMember).toHaveBeenCalledWith(
            'org-1',
            'user-new'
        )
        expect(result.userName).toBe('new@example.com')
    })

    it('rejects roles claims from an organization token', async () => {
        const repository: Partial<ScimRepositoryShape> = {
            findUserMappingByUserName: vi.fn(() => Effect.succeed(null)),
        }
        const outcome = await run(repository, (scim) =>
            Effect.flip(
                scim.createUser(
                    {
                        userName: 'jane@example.com',
                        roles: [{ value: 'admin' }],
                    },
                    orgActor
                )
            )
        )
        expect(outcome).toBeInstanceOf(ScimInvalid)
        expect(provisionUserAccount).not.toHaveBeenCalled()
    })

    it('rejects membership of a user from another tenant', async () => {
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(null)),
            insertGroup: vi.fn(() => Effect.succeed(groupRecord())),
        }
        const outcome = await run(repository, (scim) =>
            Effect.flip(
                scim.createGroup(
                    {
                        displayName: 'Team',
                        members: [{ value: 'foreign-mapping' }],
                    },
                    orgActor
                )
            )
        )
        expect(outcome).toBeInstanceOf(ScimInvalid)
        expect(repository.findUserMapping).toHaveBeenCalledWith(
            'foreign-mapping',
            'org-1'
        )
        expect(repository.insertGroup).not.toHaveBeenCalled()
    })

    it('syncs organization_role_binding for org groups and clears stale platform grants', async () => {
        const created = groupRecord({
            id: 'g-new',
            displayName: 'Admins',
            externalId: 'g-ext-new',
            role: 'admin',
            members: ['u1'],
        })
        const insertGroup = vi.fn(() => Effect.succeed(created))
        const syncGroupRoleBinding = vi.fn(() => Effect.void)
        const revokeGroupGrantsExcept = vi.fn(() => Effect.void)
        const grantRole = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findGroupByExternalId: vi.fn(() => Effect.succeed(null)),
            findUserMapping: vi.fn(() => Effect.succeed(userMapping())),
            insertGroup,
            revokeGroupGrantsExcept,
            syncGroupRoleBinding,
            grantRole,
            findUserMappingByUserId: vi.fn(() => Effect.succeed(userMapping())),
        }
        await run(repository, (scim) =>
            scim.createGroup(
                {
                    displayName: 'Admins',
                    externalId: 'g-ext-new',
                    members: [{ value: 'm1' }],
                    [SCIM_ROLE_EXTENSION]: { role: 'admin' },
                },
                orgActor
            )
        )
        expect(insertGroup).toHaveBeenCalledWith({
            displayName: 'Admins',
            externalId: 'g-ext-new',
            role: 'admin',
            members: ['u1'],
            organizationId: 'org-1',
        })
        expect(revokeGroupGrantsExcept).toHaveBeenCalledWith('g-new', [])
        expect(syncGroupRoleBinding).toHaveBeenCalledWith(created)
        expect(grantRole).not.toHaveBeenCalled()
    })

    it('rejects platform role names for an org-scoped group', async () => {
        const repository: Partial<ScimRepositoryShape> = {
            findGroupByExternalId: vi.fn(() => Effect.succeed(null)),
            insertGroup: vi.fn(() => Effect.succeed(groupRecord())),
        }
        const outcome = await run(repository, (scim) =>
            Effect.flip(
                scim.createGroup(
                    {
                        displayName: 'Platform Operators',
                        externalId: 'g-platform',
                        [SCIM_ROLE_EXTENSION]: { role: 'operator' },
                    },
                    orgActor
                )
            )
        )
        expect(outcome).toBeInstanceOf(ScimInvalid)
        expect(repository.insertGroup).not.toHaveBeenCalled()
    })

    it('keeps the platform authz_grants bridge for legacy groups', async () => {
        const created = groupRecord({
            id: 'g-legacy',
            organizationId: null,
            displayName: 'Operators',
            externalId: null,
            role: 'operator',
            members: ['u1'],
        })
        const grantRole = vi.fn(() => Effect.void)
        const revokeGroupGrantsExcept = vi.fn(() => Effect.void)
        const syncGroupRoleBinding = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            platformRoleId: vi.fn(() => Effect.succeed('role-op')),
            findUserMapping: vi.fn(() => Effect.succeed(userMapping())),
            insertGroup: vi.fn(() => Effect.succeed(created)),
            grantRole,
            revokeGroupGrantsExcept,
            syncGroupRoleBinding,
            findUserMappingByUserId: vi.fn(() => Effect.succeed(userMapping())),
        }
        await run(repository, (scim) =>
            scim.createGroup(
                {
                    displayName: 'Operators',
                    members: [{ value: 'm1' }],
                    [SCIM_ROLE_EXTENSION]: { role: 'operator' },
                },
                platformActor
            )
        )
        expect(grantRole).toHaveBeenCalledWith({
            userId: 'u1',
            roleId: 'role-op',
            dedupeKey: 'scim:group:g-legacy:user:u1',
            grantedBy: 'admin-1',
        })
        expect(revokeGroupGrantsExcept).toHaveBeenCalledWith('g-legacy', [
            'scim:group:g-legacy:user:u1',
        ])
        expect(syncGroupRoleBinding).not.toHaveBeenCalled()
    })

    it('updates a group role to null and removes its org binding', async () => {
        const group = groupRecord({ id: 'g1', role: 'admin', members: [] })
        const updated = { ...group, role: null }
        const updateGroup = vi.fn(() => Effect.succeed(updated))
        const syncGroupRoleBinding = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findGroup: vi.fn(() => Effect.succeed(group)),
            updateGroup,
            revokeGroupGrantsExcept: vi.fn(() => Effect.void),
            syncGroupRoleBinding,
        }
        const result = await run(repository, (scim) =>
            scim.patchGroup(
                'g1',
                {
                    Operations: [
                        {
                            op: 'remove',
                            path: SCIM_ROLE_EXTENSION,
                        },
                    ],
                },
                orgActor
            )
        )
        expect(updateGroup).toHaveBeenCalledWith(
            'g1',
            expect.objectContaining({ role: null }),
            'org-1'
        )
        expect(syncGroupRoleBinding).toHaveBeenCalledWith(updated)
        expect(result[SCIM_ROLE_EXTENSION]).toEqual({ role: null })
    })

    it('deletes org role bindings when an org group is deleted', async () => {
        const group = groupRecord()
        const revokeGroupRoleBindings = vi.fn(() => Effect.void)
        const deleteGroup = vi.fn(() => Effect.succeed(true))
        const repository: Partial<ScimRepositoryShape> = {
            findGroup: vi.fn(() => Effect.succeed(group)),
            revokeGroupGrantsExcept: vi.fn(() => Effect.void),
            revokeGroupRoleBindings,
            deleteGroup,
        }
        await run(repository, (scim) => scim.deleteGroup('g1', orgActor))
        expect(revokeGroupRoleBindings).toHaveBeenCalledWith('g1', 'org-1')
        expect(deleteGroup).toHaveBeenCalledWith('g1', 'org-1')
    })
})

describe('SCIM deprovisioning', () => {
    it('removes org access and ends credentials for an org token', async () => {
        const mapping = userMapping()
        const updateUserMapping = vi.fn(() =>
            Effect.succeed({ ...mapping, active: false })
        )
        const updateLocalUser = vi.fn(() => Effect.void)
        const revokeUserGrants = vi.fn(() => Effect.void)
        const revokeUserCredentials = vi.fn(() => Effect.void)
        const revokeUserOrganizationAccess = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
            updateUserMapping,
            updateLocalUser,
            revokeUserGrants,
            revokeUserCredentials,
            revokeUserOrganizationAccess,
        }
        await run(repository, (scim) =>
            scim.patchUser(
                'm1',
                {
                    Operations: [
                        { op: 'replace', path: 'active', value: false },
                    ],
                },
                orgActor
            )
        )
        expect(revokeUserGrants).toHaveBeenCalledWith('u1')
        expect(revokeUserCredentials).toHaveBeenCalledWith('u1')
        expect(revokeUserOrganizationAccess).toHaveBeenCalledWith('u1', 'org-1')
        expect(updateLocalUser).toHaveBeenCalledWith('u1', { banned: true })
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'scim-user-deactivated',
                targetId: 'u1',
            })
        )
    })

    it('is idempotent on DELETE of an already inactive mapping but 404s unknown ids', async () => {
        const mapping = userMapping({ active: false })
        const updateUserMapping = vi.fn(() => Effect.succeed(mapping))
        const revokeUserGrants = vi.fn(() => Effect.void)
        const revokeUserCredentials = vi.fn(() => Effect.void)
        const revokeUserOrganizationAccess = vi.fn(() => Effect.void)
        const repository: Partial<ScimRepositoryShape> = {
            findUserMapping: vi.fn(() => Effect.succeed(mapping)),
            updateUserMapping,
            updateLocalUser: vi.fn(() => Effect.void),
            revokeUserGrants,
            revokeUserCredentials,
            revokeUserOrganizationAccess,
        }
        await run(repository, (scim) => scim.deleteUser('m1', platformActor))
        expect(updateUserMapping).toHaveBeenCalledWith(
            'm1',
            { active: false },
            null
        )
        expect(revokeUserGrants).toHaveBeenCalledWith('u1')
        expect(revokeUserCredentials).toHaveBeenCalledWith('u1')
        expect(revokeUserOrganizationAccess).toHaveBeenCalledWith('u1', null)

        const missing = await run(
            {
                findUserMapping: vi.fn(() => Effect.succeed(null)),
            },
            (scim) => Effect.flip(scim.deleteUser('missing', platformActor))
        )
        expect(missing).toBeInstanceOf(ScimNotFound)
    })
})

describe('SCIM list filtering and pagination', () => {
    it('filters, counts and paginates users with accurate totalResults', async () => {
        const rows = [
            userMapping({
                id: 'm1',
                userId: 'u1',
                userName: 'jane@example.com',
                active: true,
            }),
            userMapping({
                id: 'm2',
                userId: 'u2',
                userName: 'bob@example.com',
                active: false,
            }),
            userMapping({
                id: 'm3',
                userId: 'u3',
                userName: 'janet@example.com',
                active: true,
            }),
        ]
        const repository: Partial<ScimRepositoryShape> = {
            listUserMappings: vi.fn(() => Effect.succeed(rows)),
            localUser: vi.fn((userId: string) =>
                Effect.succeed(
                    localUser({
                        name: userId === 'u2' ? 'Bob' : 'Jane',
                        email: `${userId}@example.com`,
                    })
                )
            ),
        }
        const result = await run(repository, (scim) =>
            scim.listUsers(
                {
                    startIndex: 2,
                    count: 1,
                    filter: 'userName co "example.com" and active eq true',
                },
                orgActor
            )
        )
        expect(result.totalResults).toBe(2)
        expect(result.startIndex).toBe(2)
        expect(result.itemsPerPage).toBe(1)
        expect(result.Resources.map((resource) => resource.id)).toEqual(['m3'])
    })

    it('clamps count to the advertised maxResults of 200', async () => {
        const rows = Array.from({ length: 205 }, (_, index) =>
            userMapping({
                id: `m-${String(index)}`,
                userId: `u-${String(index)}`,
                userName: `user-${String(index)}@example.com`,
            })
        )
        const repository: Partial<ScimRepositoryShape> = {
            listUserMappings: vi.fn(() => Effect.succeed(rows)),
            localUser: vi.fn(() => Effect.succeed(localUser())),
        }
        const result = await run(repository, (scim) =>
            scim.listUsers({ startIndex: 1, count: 1000 }, orgActor)
        )
        expect(result.totalResults).toBe(205)
        expect(result.itemsPerPage).toBe(200)
        expect(result.Resources).toHaveLength(200)
    })

    it('filters groups by displayName and rejects invalid filters with invalidFilter', async () => {
        const groups = [
            groupRecord({
                id: 'g1',
                displayName: 'Platform Admins',
                members: [],
            }),
            groupRecord({
                id: 'g2',
                displayName: 'Platform Devs',
                members: [],
            }),
            groupRecord({ id: 'g3', displayName: 'Ops', members: [] }),
        ]
        const repository: Partial<ScimRepositoryShape> = {
            listGroups: vi.fn(() => Effect.succeed(groups)),
            findUserMappingByUserId: vi.fn(() => Effect.succeed(null)),
        }
        const result = await run(repository, (scim) =>
            scim.listGroups(
                {
                    startIndex: 1,
                    count: 1,
                    filter: 'displayName sw "Platform"',
                },
                orgActor
            )
        )
        expect(result.totalResults).toBe(2)
        expect(result.itemsPerPage).toBe(1)
        expect(result.Resources[0]?.id).toBe('g1')

        const invalid = await run(repository, (scim) =>
            Effect.flip(
                scim.listGroups(
                    {
                        startIndex: 1,
                        count: 10,
                        filter: 'userName eq "x"',
                    },
                    orgActor
                )
            )
        )
        expect(invalid).toBeInstanceOf(ScimInvalid)
        expect((invalid as ScimInvalid).scimType).toBe('invalidFilter')

        const invalidUserFilter = await run(
            { listUserMappings: vi.fn(() => Effect.succeed([])) },
            (scim) =>
                Effect.flip(
                    scim.listUsers(
                        {
                            startIndex: 1,
                            count: 10,
                            filter: 'unknownAttr eq "x"',
                        },
                        orgActor
                    )
                )
        )
        expect(invalidUserFilter).toBeInstanceOf(ScimInvalid)
        expect((invalidUserFilter as ScimInvalid).scimType).toBe(
            'invalidFilter'
        )
    })
})
