import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    CurrentActor,
    HttpRequest,
    systemRequest,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { SYSTEM_ROLES_TABLE, capabilitiesOfRole } from '@deployer/auth/authz'
import { clearRoleSnapshot } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { ProjectAccessService } from './project-access.service'
import { RoleForbidden, RoleInvalid, RoleNotFound } from './role.errors'
import {
    RoleRepository,
    type RoleAssignmentRow,
    type RoleRepositoryShape,
    type RoleRow,
    type RoleTemplateRow,
    type SubjectGrantRow,
} from './role.repository'
import { RoleService } from './role.service'

const roleRow = (overrides: Partial<RoleRow> = {}): RoleRow => ({
    id: 'role-1',
    name: 'admin',
    scope: 'platform',
    resourceId: null,
    rank: 2,
    label: 'Admin',
    description: null,
    color: null,
    isSystem: true,
    template: null,
    permissions: ['role:read'],
    assignedCount: 0,
    source: 'builtin',
    ...overrides,
})

const assignmentRow = (
    overrides: Partial<RoleAssignmentRow> = {}
): RoleAssignmentRow => ({
    id: 'assignment-1',
    subjectType: 'user',
    subjectId: 'u-target',
    roleId: 'role-project',
    roleName: 'release-manager',
    roleLabel: 'Release manager',
    roleRank: 0,
    roleScope: 'project',
    resourceId: 'project-1',
    rolePermissions: ['service:deploy'],
    scope: 'project',
    scopeId: 'project-1',
    effect: 'allow',
    expiresAt: null,
    notBefore: null,
    condition: null,
    reason: null,
    createdAt: new Date('2026-12-08T00:00:00Z'),
    ...overrides,
})

const subjectGrant = (
    overrides: Partial<SubjectGrantRow> = {}
): SubjectGrantRow => ({
    id: 'grant-1',
    roleId: 'role-project',
    roleName: 'release-manager',
    roleScope: 'project',
    permissions: ['service:deploy'],
    scope: 'project',
    scopeId: 'project-1',
    effect: 'allow',
    expiresAt: null,
    notBefore: null,
    condition: null,
    createdAt: new Date('2026-12-08T00:00:00Z'),
    ...overrides,
})

const templateRow = (
    overrides: Partial<RoleTemplateRow> = {}
): RoleTemplateRow => ({
    id: 'template-1',
    slug: 'deployer',
    name: 'deployer',
    label: 'Deployer',
    description: null,
    scope: 'project',
    baseRoleSlug: null,
    rank: 1,
    permissions: ['service:read', 'service:deploy'],
    kind: 'system',
    version: 1,
    createdAt: new Date('2026-12-08T00:00:00Z'),
    updatedAt: new Date('2026-12-08T00:00:00Z'),
    ...overrides,
})

describe('RoleService', () => {
    const repo = {
        list: vi.fn(),
        findById: vi.fn(),
        findByName: vi.fn(),
        findPlatformByName: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        loadCatalogue: vi.fn(),
        isKnownPlatformRole: vi.fn(),
        seed: vi.fn(),
        countLiveAssignments: vi.fn(),
        countUsersWithRole: vi.fn(),
        listAssignments: vi.fn(),
        findAssignmentById: vi.fn(),
        assign: vi.fn(),
        unassign: vi.fn(),
        revokeExternalGrant: vi.fn(),
        findExternalGrant: vi.fn(),
        projectRankContext: vi.fn(),
        serviceProjectId: vi.fn(),
        groupRankChain: vi.fn(),
        actorGroupGrants: vi.fn(),
        groupChain: vi.fn(),
        projectRootGroupId: vi.fn(),
        userRole: vi.fn(),
        listTemplates: vi.fn(),
        findTemplateBySlug: vi.fn(),
        seedTemplates: vi.fn(),
        listSubjectGrants: vi.fn(),
        listSubjectGroupGrants: vi.fn(),
        listNodeInventory: vi.fn(),
        appendDecisions: vi.fn(),
        recentDecisions: vi.fn(),
    }

    const auditRecord = vi.fn((_event: unknown) => Effect.void)

    const groupGrantRecord = (overrides: Record<string, unknown> = {}) => ({
        grantId: 'gg-1',
        groupId: 'root-group',
        groupName: 'Platform',
        role: 'owner',
        subjectType: 'user' as const,
        subjectId: 'u-target',
        ...overrides,
    })

    const projectAccess = {
        projectPermissions: vi.fn(),
        environmentProjectId: vi.fn(),
    }

    beforeEach(() => {
        vi.clearAllMocks()
        // Each test starts from the code fallback; a write test installs its own snapshot.
        clearRoleSnapshot()
        repo.list.mockImplementation(() => Effect.succeed([roleRow()]))
        repo.findByName.mockImplementation(() => Effect.succeed(null))
        repo.findPlatformByName.mockImplementation(() => Effect.succeed(null))
        repo.isKnownPlatformRole.mockImplementation(() => Effect.succeed(false))
        repo.create.mockImplementation(() =>
            Effect.succeed(
                roleRow({
                    id: 'new',
                    isSystem: false,
                    name: 'auditor',
                    source: 'custom',
                })
            )
        )
        repo.update.mockImplementation(() =>
            Effect.succeed(roleRow({ id: 'role-2', isSystem: false }))
        )
        repo.delete.mockImplementation(() => Effect.succeed('deleted'))
        repo.countLiveAssignments.mockImplementation(() => Effect.succeed(0))
        repo.countUsersWithRole.mockImplementation(() => Effect.succeed(0))
        repo.listAssignments.mockImplementation(() => Effect.succeed([]))
        repo.findAssignmentById.mockImplementation(() =>
            Effect.succeed(assignmentRow())
        )
        repo.assign.mockImplementation(() => Effect.succeed(assignmentRow()))
        repo.unassign.mockImplementation(() => Effect.succeed('revoked'))
        repo.revokeExternalGrant.mockImplementation(() => Effect.succeed(null))
        repo.findExternalGrant.mockImplementation(() => Effect.succeed(null))
        repo.projectRankContext.mockImplementation(() =>
            Effect.succeed({ ownerId: 'a1', actorRole: null })
        )
        repo.serviceProjectId.mockImplementation(() =>
            Effect.succeed('project-1')
        )
        repo.groupRankChain.mockImplementation(() =>
            Effect.succeed({
                ok: true as const,
                nodes: [
                    {
                        id: 'root-group',
                        parentId: null,
                        ownerId: 'u-owner',
                        projectId: 'project-1',
                    },
                ],
            })
        )
        repo.actorGroupGrants.mockImplementation(() => Effect.succeed([]))
        repo.groupChain.mockImplementation(() => Effect.succeed([]))
        repo.projectRootGroupId.mockImplementation(() => Effect.succeed(null))
        repo.userRole.mockImplementation(() => Effect.succeed('user'))
        repo.listTemplates.mockImplementation(() =>
            Effect.succeed([templateRow()])
        )
        repo.findTemplateBySlug.mockImplementation(() =>
            Effect.succeed(templateRow())
        )
        repo.seedTemplates.mockImplementation(() => Effect.void)
        repo.listSubjectGrants.mockImplementation(() => Effect.succeed([]))
        repo.listSubjectGroupGrants.mockImplementation(() => Effect.succeed([]))
        repo.listNodeInventory.mockImplementation(() =>
            Effect.succeed({ ok: true, nodes: [] })
        )
        repo.appendDecisions.mockImplementation(() => Effect.void)
        repo.recentDecisions.mockImplementation(() => Effect.succeed([]))
        projectAccess.projectPermissions.mockImplementation((actorId: string) =>
            Effect.succeed(actorId === 'a1' ? capabilitiesOfRole('owner') : [])
        )
        projectAccess.environmentProjectId.mockImplementation(() =>
            Effect.succeed('project-1')
        )
        repo.loadCatalogue.mockImplementation(() =>
            Effect.succeed({
                epoch: 1,
                roles: Object.values(SYSTEM_ROLES_TABLE).map((role) => ({
                    name: role.name,
                    permissions: [...role.permissions],
                    scope: role.scope,
                    resourceId: null,
                })),
                assignments: [],
            })
        )
    })

    /** The service over a fake repository, run as one actor. */
    const run = <A, E>(
        actor: Actor,
        use: (
            roles: RoleService['Service']
        ) => Effect.Effect<
            A,
            E,
            | RoleRepository
            | CurrentActor
            | DatabasePort
            | ProjectAccessService
            | AuditService
            | HttpRequest
            | StepUpService
        >,
        stepUp: 'ok' | 'missing' = 'ok'
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const roles = yield* RoleService
            return yield* use(roles)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        RoleService,
                        new RoleService.live(
                            repo as unknown as RoleRepositoryShape
                        )
                    ),
                    Layer.succeed(
                        RoleRepository,
                        repo as unknown as RoleRepositoryShape
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(
                        ProjectAccessService,
                        projectAccess as unknown as ProjectAccessService['Service']
                    ),
                    Layer.succeed(AuditService, {
                        record: (event: unknown) => auditRecord(event),
                    } as unknown as AuditService['Service']),
                    Layer.succeed(StepUpService, {
                        assertCritical: () =>
                            stepUp === 'ok'
                                ? Effect.void
                                : Effect.fail(
                                      new ForbiddenError('step-up required')
                                  ),
                        status: () => Effect.die(new Error('unused')),
                    } as unknown as StepUpService['Service'])
                )
            )
        )

    it('refuses an actor without `role:read`', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(run(Actor.user('u1', 'user'), (r) => r.list(undefined)))
        )

        expect(outcome).toBeInstanceOf(RoleForbidden)
        expect(repo.list).not.toHaveBeenCalled()
    })

    it('returns the catalogue for an actor holding `role:read`, scoped when asked', async () => {
        const rows = await Effect.runPromise(
            run(Actor.user('u2', 'viewer'), (r) => r.list('global'))
        )

        expect(rows).toEqual([
            expect.objectContaining({ id: 'role-1', scope: 'global' }),
        ])
        expect(repo.list).toHaveBeenCalledWith('platform')
    })

    it('maps the stored platform scope to the product global scope', async () => {
        repo.list.mockImplementation(() =>
            Effect.succeed([
                roleRow(),
                roleRow({
                    id: 'role-p',
                    name: 'release-manager',
                    scope: 'project',
                    isSystem: false,
                    source: 'custom',
                }),
            ])
        )

        const rows = await Effect.runPromise(
            run(Actor.user('u2', 'viewer'), (r) => r.list(undefined))
        )

        expect(rows.map((row) => row.scope)).toEqual(['global', 'project'])
    })

    describe('create', () => {
        const body = {
            name: 'auditor',
            scope: 'global' as const,
            resourceId: null,
            rank: 1,
            label: 'Auditor',
            description: null,
            color: null,
            permissions: ['audit:read'],
            template: null,
        }

        it('refuses an actor without `role:write`', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('u1', 'operator'), (r) => r.create(body))
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
            expect(repo.create).not.toHaveBeenCalled()
        })

        it("refuses a rank at or above the creator's", async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.create({ ...body, rank: 2 })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
        })

        it('refuses a permission the creator does not hold', async () => {
            // `admin` holds platform-admin but not the danger bundle, so a reveal permission is outside its capabilities.
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.create({
                            ...body,
                            permissions: ['platform.secret:reveal'],
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
            expect(repo.create).not.toHaveBeenCalled()
        })

        it('refuses a platform capability on a project-scoped role', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.create({
                            ...body,
                            scope: 'project',
                            resourceId: 'project-1',
                            permissions: ['user:delete'],
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
            expect(repo.create).not.toHaveBeenCalled()
        })

        it('refuses a name that already exists', async () => {
            repo.findByName.mockImplementation(() =>
                Effect.succeed(roleRow({ name: 'auditor', isSystem: false }))
            )

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) => r.create(body))
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('refuses to create a role without a fresh passkey proof', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(
                        Actor.user('a1', 'admin'),
                        (r) => r.create(body),
                        'missing'
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
            expect(repo.create).not.toHaveBeenCalled()
        })

        it("creates a custom role below the creator's rank with permissions it holds", async () => {
            const created = await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) => r.create(body))
            )

            expect(created.name).toBe('auditor')
            expect(repo.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    name: 'auditor',
                    isSystem: false,
                    scope: 'platform',
                    resourceId: null,
                })
            )
        })

        it('records the template slug as provenance when creating from a known template', async () => {
            // The default stub resolves any slug to the `deployer` template row.
            await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.create({ ...body, template: 'deployer' })
                )
            )

            expect(repo.findTemplateBySlug).toHaveBeenCalledWith('deployer')
            expect(repo.create).toHaveBeenCalledWith(
                expect.objectContaining({ template: 'deployer' })
            )
        })

        it('refuses an unknown template slug and writes nothing', async () => {
            // No stored row, and the slug is not a code-fallback template either.
            repo.findTemplateBySlug.mockImplementation(() =>
                Effect.succeed(null)
            )

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.create({ ...body, template: 'nope-template' })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
            expect(outcome.publicMessage()).toBe(
                'no role template named "nope-template"'
            )
            expect(repo.create).not.toHaveBeenCalled()
        })
    })

    it('refuses to edit a built-in role', async () => {
        repo.findById.mockImplementation(() =>
            Effect.succeed(roleRow({ isSystem: true }))
        )

        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'superAdmin'), (r) =>
                    r.update('role-1', { label: 'Nope' })
                )
            )
        )

        expect(outcome).toBeInstanceOf(RoleForbidden)
    })

    it('applies a label-only edit without writing the other fields', async () => {
        repo.findById.mockImplementation(() =>
            Effect.succeed(
                roleRow({
                    id: 'role-2',
                    name: 'auditor',
                    scope: 'platform',
                    rank: 0,
                    isSystem: false,
                    source: 'custom',
                    permissions: ['role:read'],
                })
            )
        )

        await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (r) =>
                r.update('role-2', { label: 'Ops' })
            )
        )

        // A patch is the caller's delta: an absent rank/scope/resourceId is not reset.
        expect(repo.update).toHaveBeenCalledWith('role-2', { label: 'Ops' })
    })

    it('refuses to delete a role an account still holds (the DELETE itself refuses)', async () => {
        repo.findById.mockImplementation(() =>
            Effect.succeed(
                roleRow({ id: 'role-2', isSystem: false, name: 'auditor' })
            )
        )
        repo.countLiveAssignments.mockImplementation(() => Effect.succeed(1))

        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (r) => r.remove('role-2'))
            )
        )

        expect(outcome).toBeInstanceOf(RoleInvalid)
        expect(repo.delete).not.toHaveBeenCalled()
    })

    it('answers NotFound when the row vanished before the delete', async () => {
        repo.findById.mockImplementation(() =>
            Effect.succeed(
                roleRow({ id: 'role-2', isSystem: false, name: 'auditor' })
            )
        )
        repo.delete.mockImplementation(() => Effect.succeed('missing'))

        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (r) => r.remove('role-2'))
            )
        )

        expect(outcome).toBeInstanceOf(RoleNotFound)
    })

    it('deletes an unused custom role', async () => {
        repo.findById.mockImplementation(() =>
            Effect.succeed(
                roleRow({ id: 'role-2', isSystem: false, name: 'auditor' })
            )
        )
        repo.delete.mockImplementation(() => Effect.succeed('deleted'))

        await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (r) => r.remove('role-2'))
        )

        expect(repo.delete).toHaveBeenCalledWith('role-2')
    })

    describe('assignments', () => {
        const customRole = roleRow({
            id: 'role-project',
            name: 'release-manager',
            scope: 'project',
            resourceId: 'project-1',
            rank: 0,
            isSystem: false,
            source: 'custom',
            permissions: ['service:deploy'],
        })

        it('refuses an actor without role:assign', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('v1', 'viewer'), (r) =>
                        r.assign({
                            subjectType: 'user',
                            subjectId: 'u-target',
                            roleId: 'role-project',
                            scope: 'project',
                            scopeId: 'project-1',
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
            expect(repo.assign).not.toHaveBeenCalled()
        })

        it('refuses to assign a built-in role through a custom assignment', async () => {
            repo.findById.mockImplementation(() =>
                Effect.succeed(roleRow({ isSystem: true }))
            )

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.assign({
                            subjectType: 'user',
                            subjectId: 'u-target',
                            roleId: 'role-1',
                            scope: 'global',
                            scopeId: null,
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('refuses an assignment whose scope differs from the role', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.assign({
                            subjectType: 'user',
                            subjectId: 'u-target',
                            roleId: 'role-project',
                            scope: 'environment',
                            scopeId: 'env-1',
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('assigns a project role when the caller manages the project', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            const assigned = await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.assign({
                        subjectType: 'user',
                        subjectId: 'u-target',
                        roleId: 'role-project',
                        scope: 'project',
                        scopeId: 'project-1',
                    })
                )
            )

            expect(assigned.id).toBe('assignment-1')
            expect(repo.assign).toHaveBeenCalledWith(
                expect.objectContaining({
                    roleId: 'role-project',
                    scope: 'project',
                    scopeId: 'project-1',
                })
            )
        })

        it('refuses a project assignment when the caller does not manage the project', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))
            projectAccess.projectPermissions.mockImplementation(() =>
                Effect.succeed(capabilitiesOfRole('member'))
            )

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.assign({
                            subjectType: 'user',
                            subjectId: 'u-target',
                            roleId: 'role-project',
                            scope: 'project',
                            scopeId: 'project-1',
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
        })

        it('unassigns a live assignment', async () => {
            await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.unassign('assignment-1')
                )
            )

            expect(repo.unassign).toHaveBeenCalledWith('assignment-1')
            expect(repo.revokeExternalGrant).not.toHaveBeenCalled()
        })

        it('revokes an external project collaborator and audits it', async () => {
            repo.findAssignmentById.mockImplementation(() =>
                Effect.succeed(null)
            )
            repo.findExternalGrant.mockImplementation(() =>
                Effect.succeed({
                    grantKind: 'project_collaborator' as const,
                    id: 'collab-1',
                    userId: 'u-collab',
                    role: 'deployer',
                    projectId: 'project-1',
                })
            )
            repo.revokeExternalGrant.mockImplementation(() =>
                Effect.succeed({
                    grantKind: 'project_collaborator' as const,
                    subjectId: 'u-collab',
                    role: 'deployer',
                    projectId: 'project-1',
                    scopeId: 'project-1',
                })
            )

            await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) => r.unassign('collab-1'))
            )

            expect(repo.unassign).not.toHaveBeenCalled()
            expect(repo.revokeExternalGrant).toHaveBeenCalledWith('collab-1')
            expect(repo.loadCatalogue).not.toHaveBeenCalled()
            expect(auditRecord).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'role-unassigned',
                    actorId: 'a1',
                    targetId: 'u-collab',
                    detail: expect.objectContaining({
                        grantKind: 'project_collaborator',
                        role: 'deployer',
                        scopeId: 'project-1',
                        projectId: 'project-1',
                    }),
                })
            )
        })

        it('revokes an external group grant and audits it', async () => {
            repo.findAssignmentById.mockImplementation(() =>
                Effect.succeed(null)
            )
            repo.findExternalGrant.mockImplementation(() =>
                Effect.succeed({
                    grantKind: 'group_grant' as const,
                    id: 'gg-1',
                    groupId: 'root-group',
                    projectId: 'project-1',
                    subjectType: 'user' as const,
                    subjectId: 'u-collab',
                    role: 'maintainer',
                })
            )
            repo.revokeExternalGrant.mockImplementation(() =>
                Effect.succeed({
                    grantKind: 'group_grant' as const,
                    subjectId: 'u-collab',
                    role: 'maintainer',
                    projectId: 'project-1',
                    scopeId: 'root-group',
                })
            )

            await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) => r.unassign('gg-1'))
            )

            expect(repo.unassign).not.toHaveBeenCalled()
            expect(repo.revokeExternalGrant).toHaveBeenCalledWith('gg-1')
            expect(auditRecord).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'role-unassigned',
                    actorId: 'a1',
                    targetId: 'u-collab',
                    detail: expect.objectContaining({
                        grantKind: 'group_grant',
                        role: 'maintainer',
                        scopeId: 'root-group',
                        projectId: 'project-1',
                    }),
                })
            )
        })

        it('answers NotFound when an external grant id matches neither table', async () => {
            repo.findAssignmentById.mockImplementation(() =>
                Effect.succeed(null)
            )
            repo.findExternalGrant.mockImplementation(() =>
                Effect.succeed(null)
            )
            repo.revokeExternalGrant.mockImplementation(() =>
                Effect.succeed(null)
            )

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) => r.unassign('missing'))
                )
            )

            expect(outcome).toBeInstanceOf(RoleNotFound)
            expect(auditRecord).not.toHaveBeenCalled()
        })
    })

    describe('unassign rank checks', () => {
        const collaboratorGrant = (role: string, projectId = 'project-1') => ({
            grantKind: 'project_collaborator' as const,
            id: 'collab-1',
            userId: 'u-collab',
            projectId,
            role,
        })

        const groupGrant = (role: string, groupId = 'root-group') => ({
            grantKind: 'group_grant' as const,
            id: 'gg-1',
            groupId,
            projectId: 'project-1',
            subjectType: 'user' as const,
            subjectId: 'u-collab',
            role,
        })

        const expectForbidden = async (
            actor: Actor,
            id: string
        ): Promise<{
            readonly outcome: unknown
            readonly revoked: boolean
        }> => {
            const outcome = await Effect.runPromise(
                Effect.flip(run(actor, (r) => r.unassign(id)))
            )
            return {
                outcome,
                revoked: repo.unassign.mock.calls.length > 0,
            }
        }

        const mockExternal = (
            info: unknown,
            revoked: {
                readonly grantKind: 'project_collaborator' | 'group_grant'
                readonly subjectId: string
                readonly role: string
                readonly projectId: string | null
                readonly scopeId: string | null
            }
        ) => {
            repo.findAssignmentById.mockImplementation(() =>
                Effect.succeed(null)
            )
            repo.findExternalGrant.mockImplementation(() =>
                Effect.succeed(info)
            )
            repo.revokeExternalGrant.mockImplementation(() =>
                Effect.succeed(revoked)
            )
        }

        describe('platform scope', () => {
            it('allows an admin to revoke a platform role strictly below its rank', async () => {
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'platform',
                            scopeId: null,
                            roleScope: 'platform',
                            roleRank: 1,
                        })
                    )
                )

                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.unassign('assignment-1')
                    )
                )

                expect(repo.unassign).toHaveBeenCalledWith('assignment-1')
            })

            it('refuses equal or higher platform roles, including for superAdmin', async () => {
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'platform',
                            scopeId: null,
                            roleScope: 'platform',
                            roleRank: 2,
                        })
                    )
                )
                const equal = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'assignment-1'
                )
                expect(equal.outcome).toBeInstanceOf(RoleForbidden)
                expect(equal.revoked).toBe(false)
                expect(repo.unassign).not.toHaveBeenCalled()

                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'platform',
                            scopeId: null,
                            roleScope: 'platform',
                            roleRank: 3,
                        })
                    )
                )
                const rootEqual = await expectForbidden(
                    Actor.user('a1', 'superAdmin'),
                    'assignment-1'
                )
                expect(rootEqual.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.unassign).not.toHaveBeenCalled()
            })
        })

        describe('project and descendant scope', () => {
            it('allows a project maintainer to revoke a lower custom role', async () => {
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'project',
                            scopeId: 'project-1',
                            roleScope: 'project',
                            roleRank: 1,
                        })
                    )
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({
                        ownerId: 'u-owner',
                        actorRole: 'maintainer',
                    })
                )

                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.unassign('assignment-1')
                    )
                )

                expect(repo.projectRankContext).toHaveBeenCalledWith(
                    'project-1',
                    'a1'
                )
                expect(repo.unassign).toHaveBeenCalledWith('assignment-1')
            })

            it('refuses equal, lower and non-member project revokes fail closed', async () => {
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'project',
                            scopeId: 'project-1',
                            roleScope: 'project',
                            roleRank: 1,
                        })
                    )
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({
                        ownerId: 'u-owner',
                        actorRole: 'deployer',
                    })
                )
                const lower = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'assignment-1'
                )
                expect(lower.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.unassign).not.toHaveBeenCalled()

                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed(null)
                )
                const nonMember = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'assignment-1'
                )
                expect(nonMember.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.unassign).not.toHaveBeenCalled()
            })

            it('lets platform superAdmin override project scope, not platform admin', async () => {
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'project',
                            scopeId: 'project-1',
                            roleScope: 'project',
                            roleRank: 1,
                        })
                    )
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed(null)
                )
                const admin = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'assignment-1'
                )
                expect(admin.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.unassign).not.toHaveBeenCalled()

                await Effect.runPromise(
                    run(Actor.user('a1', 'superAdmin'), (r) =>
                        r.unassign('assignment-1')
                    )
                )
                expect(repo.unassign).toHaveBeenCalledWith('assignment-1')
            })

            it('resolves environment and service grants to their project rank', async () => {
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({
                        ownerId: 'u-owner',
                        actorRole: 'maintainer',
                    })
                )
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'environment',
                            scopeId: 'env-1',
                            roleScope: 'environment',
                            roleRank: 1,
                        })
                    )
                )
                projectAccess.environmentProjectId.mockImplementation(() =>
                    Effect.succeed('project-2')
                )
                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.unassign('assignment-1')
                    )
                )
                expect(projectAccess.environmentProjectId).toHaveBeenCalledWith(
                    'env-1'
                )
                expect(repo.projectRankContext).toHaveBeenCalledWith(
                    'project-2',
                    'a1'
                )
                expect(repo.unassign).toHaveBeenCalledWith('assignment-1')

                vi.clearAllMocks()
                repo.unassign.mockImplementation(() =>
                    Effect.succeed('revoked')
                )
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'service',
                            scopeId: 'svc-1',
                            roleScope: 'service',
                            roleRank: 1,
                        })
                    )
                )
                repo.serviceProjectId.mockImplementation(() =>
                    Effect.succeed('project-2')
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({
                        ownerId: 'u-owner',
                        actorRole: 'maintainer',
                    })
                )
                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.unassign('assignment-1')
                    )
                )
                expect(repo.serviceProjectId).toHaveBeenCalledWith('svc-1')
                expect(repo.unassign).toHaveBeenCalledWith('assignment-1')

                repo.serviceProjectId.mockImplementation(() =>
                    Effect.succeed(null)
                )
                repo.unassign.mockClear()
                const unresolved = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'assignment-1'
                )
                expect(unresolved.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.unassign).not.toHaveBeenCalled()
            })

            it('allows a maintainer to revoke a lower collaborator and blocks equal or higher', async () => {
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({
                        ownerId: 'u-owner',
                        actorRole: 'maintainer',
                    })
                )
                mockExternal(collaboratorGrant('deployer'), {
                    grantKind: 'project_collaborator',
                    subjectId: 'u-collab',
                    role: 'deployer',
                    projectId: 'project-1',
                    scopeId: 'project-1',
                })
                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.unassign('collab-1')
                    )
                )
                expect(repo.revokeExternalGrant).toHaveBeenCalledWith(
                    'collab-1'
                )

                repo.revokeExternalGrant.mockClear()
                mockExternal(collaboratorGrant('maintainer'), {
                    grantKind: 'project_collaborator',
                    subjectId: 'u-collab',
                    role: 'maintainer',
                    projectId: 'project-1',
                    scopeId: 'project-1',
                })
                const equal = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'collab-1'
                )
                expect(equal.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.revokeExternalGrant).not.toHaveBeenCalled()

                mockExternal(collaboratorGrant('viewer'), {
                    grantKind: 'project_collaborator',
                    subjectId: 'u-collab',
                    role: 'viewer',
                    projectId: 'project-1',
                    scopeId: 'project-1',
                })
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({ ownerId: 'a1', actorRole: null })
                )
                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.unassign('collab-1')
                    )
                )
                expect(repo.revokeExternalGrant).toHaveBeenCalledWith(
                    'collab-1'
                )

                repo.revokeExternalGrant.mockClear()
                mockExternal(collaboratorGrant('owner'), {
                    grantKind: 'project_collaborator',
                    subjectId: 'u-collab',
                    role: 'owner',
                    projectId: 'project-1',
                    scopeId: 'project-1',
                })
                const ownerEqual = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'collab-1'
                )
                expect(ownerEqual.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.revokeExternalGrant).not.toHaveBeenCalled()

                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed(null)
                )
                const nonMember = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'collab-1'
                )
                expect(nonMember.outcome).toBeInstanceOf(RoleForbidden)
            })
        })

        describe('group scope', () => {
            const rootChain = {
                ok: true as const,
                nodes: [
                    {
                        id: 'sub-group',
                        parentId: 'root-group',
                        ownerId: 'u-owner',
                        projectId: null,
                    },
                    {
                        id: 'root-group',
                        parentId: null,
                        ownerId: 'u-owner',
                        projectId: 'project-1',
                    },
                ],
            }

            it('allows an inherited group maintainer to revoke a lower group grant', async () => {
                repo.groupRankChain.mockImplementation(() =>
                    Effect.succeed(rootChain)
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({ ownerId: 'u-owner', actorRole: null })
                )
                repo.actorGroupGrants.mockImplementation(() =>
                    Effect.succeed([
                        {
                            id: 'gg-actor',
                            groupId: 'root-group',
                            subjectType: 'user' as const,
                            subjectId: 'u-gm',
                            role: 'maintainer',
                        },
                    ])
                )
                mockExternal(groupGrant('developer', 'sub-group'), {
                    grantKind: 'group_grant',
                    subjectId: 'u-collab',
                    role: 'developer',
                    projectId: 'project-1',
                    scopeId: 'sub-group',
                })

                await Effect.runPromise(
                    run(Actor.user('u-gm', 'admin'), (r) => r.unassign('gg-1'))
                )

                expect(repo.groupRankChain).toHaveBeenCalledWith('sub-group')
                expect(repo.actorGroupGrants).toHaveBeenCalledWith(
                    ['sub-group', 'root-group'],
                    'u-gm',
                    ['admin']
                )
                expect(repo.revokeExternalGrant).toHaveBeenCalledWith('gg-1')
            })

            it('refuses equal group role and actors without a group role', async () => {
                repo.groupRankChain.mockImplementation(() =>
                    Effect.succeed(rootChain)
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({ ownerId: 'u-owner', actorRole: null })
                )
                repo.actorGroupGrants.mockImplementation(() =>
                    Effect.succeed([
                        {
                            id: 'gg-actor',
                            groupId: 'root-group',
                            subjectType: 'user' as const,
                            subjectId: 'u-gm',
                            role: 'maintainer',
                        },
                    ])
                )
                mockExternal(groupGrant('maintainer', 'sub-group'), {
                    grantKind: 'group_grant',
                    subjectId: 'u-collab',
                    role: 'maintainer',
                    projectId: 'project-1',
                    scopeId: 'sub-group',
                })
                const equal = await expectForbidden(
                    Actor.user('u-gm', 'admin'),
                    'gg-1'
                )
                expect(equal.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.revokeExternalGrant).not.toHaveBeenCalled()

                repo.actorGroupGrants.mockImplementation(() =>
                    Effect.succeed([])
                )
                const noRole = await expectForbidden(
                    Actor.user('u-gm', 'admin'),
                    'gg-1'
                )
                expect(noRole.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.revokeExternalGrant).not.toHaveBeenCalled()
            })

            it('refuses cyclic, over-deep, detached and unresolved group chains fail closed', async () => {
                const cases = [
                    { ok: false as const, reason: 'cycle' as const },
                    { ok: false as const, reason: 'depth-exceeded' as const },
                    { ok: false as const, reason: 'missing' as const },
                    {
                        ok: true as const,
                        nodes: [
                            {
                                id: 'root-group',
                                parentId: null,
                                ownerId: 'u-owner',
                                projectId: null,
                            },
                        ],
                    },
                ]
                for (const chain of cases) {
                    repo.groupRankChain.mockImplementation(() =>
                        Effect.succeed(chain)
                    )
                    mockExternal(groupGrant('developer'), {
                        grantKind: 'group_grant',
                        subjectId: 'u-collab',
                        role: 'developer',
                        projectId: null,
                        scopeId: 'root-group',
                    })
                    const refused = await expectForbidden(
                        Actor.user('a1', 'admin'),
                        'gg-1'
                    )
                    expect(refused.outcome).toBeInstanceOf(RoleForbidden)
                    expect(repo.revokeExternalGrant).not.toHaveBeenCalled()
                }

                repo.groupRankChain.mockImplementation(() =>
                    Effect.succeed({
                        ok: true as const,
                        nodes: [
                            {
                                id: 'root-group',
                                parentId: null,
                                ownerId: 'u-owner',
                                projectId: 'project-1',
                            },
                        ],
                    })
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed(null)
                )
                mockExternal(groupGrant('developer'), {
                    grantKind: 'group_grant',
                    subjectId: 'u-collab',
                    role: 'developer',
                    projectId: 'project-1',
                    scopeId: 'root-group',
                })
                const unresolved = await expectForbidden(
                    Actor.user('a1', 'admin'),
                    'gg-1'
                )
                expect(unresolved.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.revokeExternalGrant).not.toHaveBeenCalled()
            })

            it('lets a project owner and platform superAdmin use group revoke authority', async () => {
                repo.groupRankChain.mockImplementation(() =>
                    Effect.succeed({
                        ok: true as const,
                        nodes: [
                            {
                                id: 'root-group',
                                parentId: null,
                                ownerId: 'u-owner',
                                projectId: 'project-1',
                            },
                        ],
                    })
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({ ownerId: 'a1', actorRole: null })
                )
                mockExternal(groupGrant('maintainer'), {
                    grantKind: 'group_grant',
                    subjectId: 'u-collab',
                    role: 'maintainer',
                    projectId: 'project-1',
                    scopeId: 'root-group',
                })
                await Effect.runPromise(
                    run(Actor.user('a1', 'admin'), (r) => r.unassign('gg-1'))
                )
                expect(repo.revokeExternalGrant).toHaveBeenCalledWith('gg-1')

                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed(null)
                )
                repo.revokeExternalGrant.mockClear()
                await Effect.runPromise(
                    run(Actor.user('a1', 'superAdmin'), (r) =>
                        r.unassign('gg-1')
                    )
                )
                expect(repo.revokeExternalGrant).toHaveBeenCalledWith('gg-1')
            })

            it('checks authz assignments on a group against chain role rank', async () => {
                repo.groupRankChain.mockImplementation(() =>
                    Effect.succeed(rootChain)
                )
                repo.projectRankContext.mockImplementation(() =>
                    Effect.succeed({ ownerId: 'u-owner', actorRole: null })
                )
                repo.actorGroupGrants.mockImplementation(() =>
                    Effect.succeed([
                        {
                            id: 'gg-actor',
                            groupId: 'root-group',
                            subjectType: 'role' as const,
                            subjectId: 'admin',
                            role: 'maintainer',
                        },
                    ])
                )
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'group',
                            scopeId: 'sub-group',
                            roleScope: 'group',
                            roleRank: 1,
                        })
                    )
                )
                await Effect.runPromise(
                    run(Actor.user('u-gm', 'admin'), (r) =>
                        r.unassign('assignment-1')
                    )
                )
                expect(repo.unassign).toHaveBeenCalledWith('assignment-1')

                repo.unassign.mockClear()
                repo.findAssignmentById.mockImplementation(() =>
                    Effect.succeed(
                        assignmentRow({
                            scope: 'group',
                            scopeId: 'sub-group',
                            roleScope: 'group',
                            roleRank: 2,
                        })
                    )
                )
                const equal = await expectForbidden(
                    Actor.user('u-gm', 'admin'),
                    'assignment-1'
                )
                expect(equal.outcome).toBeInstanceOf(RoleForbidden)
                expect(repo.unassign).not.toHaveBeenCalled()
            })
        })
    })

    describe('effective', () => {
        it('merges the built-in role with the custom assignment', async () => {
            repo.userRole.mockImplementation(() => Effect.succeed('user'))
            repo.listAssignments.mockImplementation(() =>
                Effect.succeed([
                    assignmentRow({
                        rolePermissions: ['service:deploy'],
                    }),
                ])
            )

            const effective = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effective({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                    })
                )
            )

            expect(effective.custom).toEqual(['service:deploy'])
            expect(effective.permissions).toEqual(['service:deploy'])
            expect(effective.sources).toContain(
                'release-manager@project:project-1'
            )
        })

        it('never lets a project assignment leak a platform capability', async () => {
            repo.listAssignments.mockImplementation(() =>
                Effect.succeed([
                    assignmentRow({
                        rolePermissions: ['user:delete', 'service:deploy'],
                    }),
                ])
            )

            const effective = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effective({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                    })
                )
            )

            expect(effective.permissions).not.toContain('user:delete')
            expect(effective.permissions).toContain('service:deploy')
        })

        it('subtracts an explicit deny', async () => {
            repo.listAssignments.mockImplementation(() =>
                Effect.succeed([
                    assignmentRow({
                        effect: 'deny',
                        rolePermissions: ['service:deploy'],
                    }),
                ])
            )

            const effective = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effective({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                    })
                )
            )

            expect(effective.permissions).not.toContain('service:deploy')
            expect(effective.denied).toContain('service:deploy')
        })
    })

    describe('templates', () => {
        const customRole = roleRow({
            id: 'role-project',
            name: 'release-manager',
            scope: 'project',
            resourceId: 'project-1',
            rank: 0,
            isSystem: false,
            source: 'custom',
            permissions: ['service:read'],
        })

        it('lists seeded templates system-first and rank-descending', async () => {
            repo.listTemplates.mockImplementation(() =>
                Effect.succeed([
                    templateRow({
                        id: 'template-2',
                        slug: 'auditor',
                        name: 'auditor',
                        kind: 'custom',
                        rank: 9,
                    }),
                    templateRow({ id: 'template-1', rank: 1 }),
                ])
            )

            const templates = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) => r.templates(undefined))
            )

            expect(templates.map((template) => template.slug)).toEqual([
                'deployer',
                'auditor',
            ])
            expect(templates[0]?.system).toBe(true)
            expect(templates[1]?.source).toBe('database')
        })

        it('diffs a template: adds, retains and refuses what the actor cannot grant', async () => {
            repo.findTemplateBySlug.mockImplementation(() =>
                Effect.succeed(
                    templateRow({
                        permissions: [
                            'service:read',
                            'service:deploy',
                            'user:delete',
                            'platform.secret:reveal',
                        ],
                    })
                )
            )
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            const diff = await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.templateDiff('deployer', 'role-project')
                )
            )

            expect(diff.current).toEqual(['service:read'])
            expect(diff.proposed).toEqual(['service:read', 'service:deploy'])
            expect(diff.added).toEqual(['service:deploy'])
            expect(diff.retained).toEqual(['service:read'])
            expect(diff.removed).toEqual([])
            expect(diff.refused.map((entry) => entry.permission)).toEqual([
                'user:delete',
                'platform.secret:reveal',
            ])
        })

        it('reports a removal when the role holds a permission the template does not', async () => {
            repo.findTemplateBySlug.mockImplementation(() =>
                Effect.succeed(templateRow({ permissions: ['service:read'] }))
            )
            repo.findById.mockImplementation(() =>
                Effect.succeed(
                    roleRow({
                        ...customRole,
                        permissions: ['service:read', 'service:deploy'],
                    })
                )
            )

            const diff = await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.templateDiff('deployer', 'role-project')
                )
            )

            expect(diff.removed).toEqual(['service:deploy'])
        })
    })

    describe('effectiveExplain', () => {
        it('lets a live deny win over the role permissions', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        effect: 'deny',
                        permissions: ['service:deploy'],
                    }),
                ])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )

            expect(explain.allowed).toBe(false)
            expect(explain.denied).toContain('service:deploy')
            expect(
                explain.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.reason
            ).toContain('denied by')
            expect(repo.appendDecisions).toHaveBeenCalled()
            const entries = repo.appendDecisions.mock.calls[0]?.[0] as
                { actorId: string }[] | undefined
            expect(entries?.[0]?.actorId).not.toBe('u-target')
            expect(entries?.[0]?.actorId).toContain('sha256:')
        })

        it('refuses an expired allow and reports the expiry', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        expiresAt: new Date('2020-01-01T00:00:00.000Z'),
                    }),
                ])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )

            const decision = explain.decisions.find(
                (row) => row.permission === 'service:deploy'
            )
            expect(decision?.allowed).toBe(false)
            expect(decision?.reason).toContain('grant expired at')
            expect(
                explain.grants.find((grant) => grant.id === 'grant-1')
                    ?.expiresAt
            ).toBe('2020-01-01T00:00:00.000Z')
        })

        it('never allows a condition that needs request facts (ip)', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        condition: {
                            kind: 'ip',
                            params: { ip: '10.0.0.1' },
                            reason: null,
                        },
                    }),
                ])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )

            const decision = explain.decisions.find(
                (row) => row.permission === 'service:deploy'
            )
            expect(decision?.allowed).toBe(false)
            expect(decision?.reason).toContain(
                'condition requires request facts (ip)'
            )
        })

        it('allows an owner condition that names the subject', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        condition: {
                            kind: 'owner',
                            params: { ownerId: 'u-target' },
                            reason: null,
                        },
                    }),
                ])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )

            expect(explain.allowed).toBe(true)
        })

        it('reports a group grant as unattributed instead of folding it into permissions', async () => {
            repo.listSubjectGroupGrants.mockImplementation(() =>
                Effect.succeed([
                    {
                        grantId: 'gg-1',
                        groupId: 'group-1',
                        groupName: 'Platform',
                        role: 'owner',
                        subjectType: 'user',
                        subjectId: 'u-target',
                    },
                ])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: null,
                    })
                )
            )

            // The subject's stored role (`user` in the default stub) is one of the
            // role names whose group grants are gathered.
            expect(repo.listSubjectGroupGrants).toHaveBeenCalledWith(
                'u-target',
                ['user']
            )
            expect(explain.unattributed).toEqual([
                {
                    source: 'group',
                    detail: expect.stringContaining(
                        'group "Platform" grants owner to user "u-target"'
                    ),
                    permissions: [],
                },
            ])
            expect(explain.permissions).not.toContain('owner')
        })

        it('allows an ip condition only with an explicit matching requestIp', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        condition: {
                            kind: 'ip',
                            params: { ip: '10.0.0.1' },
                            reason: null,
                        },
                    }),
                ])
            )

            const refused = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )
            const refusedDecision = refused.decisions.find(
                (decision) => decision.permission === 'service:deploy'
            )
            expect(refused.allowed).toBe(false)
            expect(refusedDecision?.conditionRefusal).toBe(
                'client_ip_unavailable'
            )
            expect(refusedDecision?.reason).toContain(
                'condition requires request facts (ip)'
            )

            const allowed = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                        requestIp: '10.0.0.1',
                    })
                )
            )
            expect(allowed.allowed).toBe(true)
            expect(
                allowed.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.conditionRefusal
            ).toBeNull()

            const mismatch = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                        requestIp: '10.0.0.2',
                    })
                )
            )
            expect(mismatch.allowed).toBe(false)
            expect(
                mismatch.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.conditionRefusal
            ).toBe('condition-not-met')
        })

        it('allows an environment condition only with explicit matching requestEnvironmentKind', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        condition: {
                            kind: 'environment',
                            params: { kind: 'production' },
                            reason: null,
                        },
                    }),
                ])
            )

            const refused = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )
            expect(refused.allowed).toBe(false)
            expect(
                refused.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.reason
            ).toContain('condition requires request facts (environment)')

            const allowed = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                        requestEnvironmentKind: 'production',
                    })
                )
            )
            expect(allowed.allowed).toBe(true)
        })

        it('fails closed on an unknown condition kind', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        condition: {
                            kind: 'unknown',
                            params: { rawKind: 'geo' },
                            reason: null,
                        },
                    }),
                ])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )
            const decision = explain.decisions.find(
                (row) => row.permission === 'service:deploy'
            )
            expect(explain.allowed).toBe(false)
            expect(decision?.reason).toContain('unknown condition kind "geo"')
            expect(decision?.conditionRefusal).toBe('unknown-condition')
        })

        it('folds group grants at group scope and keeps out-of-chain grants unattributed', async () => {
            repo.listSubjectGroupGrants.mockImplementation(() =>
                Effect.succeed([
                    groupGrantRecord({
                        grantId: 'gg-root',
                        groupId: 'root-group',
                        role: 'developer',
                    }),
                    groupGrantRecord({
                        grantId: 'gg-other',
                        groupId: 'other-group',
                        groupName: 'Other',
                        role: 'owner',
                    }),
                ])
            )
            repo.groupChain.mockImplementation(() =>
                Effect.succeed(['child-group', 'root-group'])
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'group',
                        scopeId: 'child-group',
                        permission: 'service:deploy',
                    })
                )
            )

            expect(repo.groupChain).toHaveBeenCalledWith('child-group', 8)
            expect(
                explain.grants.find((grant) => grant.id === 'group:gg-root')
            ).toEqual(
                expect.objectContaining({
                    source: 'group',
                    role: 'Platform (developer)',
                    scope: 'group',
                    scopeId: 'child-group',
                    inherited: true,
                })
            )
            expect(explain.allowed).toBe(true)
            expect(
                explain.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.grantId
            ).toBe('group:gg-root')
            expect(explain.unattributed).toEqual([
                expect.objectContaining({
                    source: 'group',
                    detail: expect.stringContaining('group "Other"'),
                    permissions: [],
                }),
            ])
        })

        it('folds only project-root group grants at project scope', async () => {
            repo.listSubjectGroupGrants.mockImplementation(() =>
                Effect.succeed([
                    groupGrantRecord({
                        grantId: 'gg-root',
                        groupId: 'root-group',
                        role: 'maintainer',
                    }),
                    groupGrantRecord({
                        grantId: 'gg-sub',
                        groupId: 'sub-group',
                        groupName: 'Apps',
                        role: 'owner',
                    }),
                ])
            )
            repo.projectRootGroupId.mockImplementation(() =>
                Effect.succeed('root-group')
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )

            expect(repo.projectRootGroupId).toHaveBeenCalledWith('project-1')
            expect(explain.grants.map((grant) => grant.id)).toEqual([
                'group:gg-root',
            ])
            expect(
                explain.grants.find((grant) => grant.id === 'group:gg-root')
            ).toEqual(
                expect.objectContaining({
                    scope: 'project',
                    scopeId: 'project-1',
                    inherited: false,
                })
            )
            expect(explain.allowed).toBe(true)
            expect(explain.unattributed).toEqual([
                expect.objectContaining({
                    source: 'group',
                    detail: expect.stringContaining(
                        'outside the requested project scope'
                    ),
                }),
            ])
        })

        it('folds project-root group grants at environment scope', async () => {
            repo.listSubjectGroupGrants.mockImplementation(() =>
                Effect.succeed([
                    groupGrantRecord({
                        grantId: 'gg-root',
                        groupId: 'root-group',
                        role: 'maintainer',
                    }),
                ])
            )
            repo.projectRootGroupId.mockImplementation(() =>
                Effect.succeed('root-group')
            )

            const explain = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'environment',
                        scopeId: 'env-1',
                        permission: 'service:deploy',
                    })
                )
            )

            expect(projectAccess.environmentProjectId).toHaveBeenCalledWith(
                'env-1'
            )
            expect(repo.projectRootGroupId).toHaveBeenCalledWith('project-1')
            expect(
                explain.grants.find((grant) => grant.id === 'group:gg-root')
            ).toEqual(
                expect.objectContaining({
                    scope: 'environment',
                    scopeId: 'env-1',
                    inherited: true,
                })
            )
            expect(explain.allowed).toBe(true)
            expect(explain.unattributed).toEqual([])
        })

        it('evaluates cidr/ip-range/time/weekday conditions and surfaces typed violations', async () => {
            const now = new Date()
            const today = now.getUTCDay()
            const otherDay = (today + 1) % 7

            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        id: 'grant-cidr',
                        permissions: ['service:deploy'],
                        condition: {
                            kind: 'cidr',
                            params: { cidr: '10.0.0.0/8' },
                            reason: null,
                        },
                    }),
                ])
            )
            const missing = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )
            expect(missing.allowed).toBe(false)
            expect(missing.violations).toEqual([
                expect.objectContaining({
                    code: 'client_ip_unavailable',
                    permission: 'service:deploy',
                    grantId: 'grant-cidr',
                    dependency: 'trusted_proxy_client_ip',
                }),
            ])
            const matched = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                        requestIp: '10.0.0.7',
                    })
                )
            )
            expect(matched.allowed).toBe(true)
            expect(matched.violations).toEqual([])

            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        id: 'grant-range',
                        permissions: ['service:deploy'],
                        condition: {
                            kind: 'ip-range',
                            params: { from: '10.0.0.10', to: '10.0.0.20' },
                            reason: null,
                        },
                    }),
                ])
            )
            const range = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                        requestIp: '10.0.0.15',
                    })
                )
            )
            expect(range.allowed).toBe(true)

            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        id: 'grant-time',
                        permissions: ['service:deploy'],
                        condition: {
                            kind: 'time',
                            params: {
                                notAfter: '2000-01-01T00:00:00.000Z',
                            },
                            reason: null,
                        },
                    }),
                ])
            )
            const expired = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )
            expect(expired.allowed).toBe(false)
            expect(expired.violations).toEqual([
                expect.objectContaining({
                    code: 'condition_not_met',
                    permission: 'service:deploy',
                    grantId: 'grant-time',
                }),
            ])

            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        id: 'grant-weekday',
                        permissions: ['service:deploy'],
                        condition: {
                            kind: 'weekday',
                            params: { days: [otherDay] },
                            reason: null,
                        },
                    }),
                ])
            )
            const weekday = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        permission: 'service:deploy',
                    })
                )
            )
            expect(weekday.allowed).toBe(false)
            expect(weekday.violations[0]).toMatchObject({
                code: 'condition_not_met',
                permission: 'service:deploy',
            })
        })

        it('expands node_selector grants against active node inventory and fails closed when unavailable', async () => {
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([
                    subjectGrant({
                        id: 'grant-selector',
                        permissions: ['node:read'],
                        scope: 'node_selector',
                        scopeId: null,
                        scopeSelector: { region: 'eu' },
                    }),
                ])
            )
            repo.listNodeInventory.mockImplementation(() =>
                Effect.succeed({
                    ok: true,
                    nodes: [
                        { nodeId: 'node-eu', labels: { region: 'eu' } },
                        { nodeId: 'node-us', labels: { region: 'us' } },
                    ],
                })
            )
            const matched = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'node',
                        scopeId: 'node-eu',
                        permission: 'node:read',
                    })
                )
            )
            expect(matched.allowed).toBe(true)
            expect(
                matched.grants.find(
                    (entry) => entry.id === 'grant-selector:node-eu'
                )
            ).toEqual(
                expect.objectContaining({
                    scope: 'node',
                    scopeId: 'node-eu',
                })
            )
            const notMatched = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'node',
                        scopeId: 'node-us',
                        permission: 'node:read',
                    })
                )
            )
            expect(notMatched.allowed).toBe(false)

            repo.listNodeInventory.mockImplementation(() =>
                Effect.succeed({
                    ok: false,
                    reason: 'relation cluster_nodes does not exist',
                })
            )
            const unavailable = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'node',
                        scopeId: 'node-eu',
                        permission: 'node:read',
                    })
                )
            )
            expect(unavailable.allowed).toBe(false)
            expect(unavailable.violations).toEqual([
                {
                    code: 'node_selector_unresolved',
                    permission: null,
                    grantId: 'grant-selector',
                    dependency: 'node_inventory',
                    detail: expect.stringContaining('cluster_nodes'),
                },
            ])

            repo.listNodeInventory.mockImplementation(() =>
                Effect.succeed({
                    ok: true,
                    nodes: [{ nodeId: 'node-us', labels: { region: 'us' } }],
                })
            )
            const noMatch = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.effectiveExplain({
                        subjectId: 'u-target',
                        scope: 'node',
                        scopeId: 'node-eu',
                        permission: 'node:read',
                    })
                )
            )
            expect(noMatch.allowed).toBe(false)
            expect(noMatch.violations[0]).toMatchObject({
                code: 'node_selector_unresolved',
                dependency: 'node_inventory',
                grantId: 'grant-selector',
            })
        })
    })

    describe('simulate', () => {
        const customRole = roleRow({
            id: 'role-project',
            name: 'release-manager',
            scope: 'project',
            resourceId: 'project-1',
            rank: 0,
            isSystem: false,
            source: 'custom',
            permissions: ['service:deploy'],
        })

        it('revokes in memory and writes nothing', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))
            repo.listSubjectGrants.mockImplementation(() =>
                Effect.succeed([subjectGrant()])
            )

            const simulation = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.simulate({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        change: {
                            kind: 'revoke',
                            roleId: 'role-project',
                            permissions: [],
                            effect: 'allow',
                            expiresAt: null,
                            condition: null,
                        },
                    })
                )
            )

            expect(simulation.applied).toBe(false)
            expect(simulation.before).toContain('service:deploy')
            expect(simulation.after).not.toContain('service:deploy')
            expect(simulation.removed).toContain('service:deploy')
            expect(repo.assign).not.toHaveBeenCalled()
            expect(repo.unassign).not.toHaveBeenCalled()
            expect(repo.appendDecisions).not.toHaveBeenCalled()
            expect(repo.loadCatalogue).not.toHaveBeenCalled()
            expect(repo.create).not.toHaveBeenCalled()
        })

        it('refuses both a role and direct permissions in one change', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('u1', 'viewer'), (r) =>
                        r.simulate({
                            subjectId: 'u-target',
                            scope: 'project',
                            scopeId: 'project-1',
                            change: {
                                kind: 'grant',
                                roleId: 'role-project',
                                permissions: ['service:read'],
                                effect: 'allow',
                                expiresAt: null,
                                condition: null,
                            },
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('refuses a change with neither a role nor permissions', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('u1', 'viewer'), (r) =>
                        r.simulate({
                            subjectId: 'u-target',
                            scope: 'project',
                            scopeId: 'project-1',
                            change: {
                                kind: 'grant',
                                roleId: null,
                                permissions: [],
                                effect: 'allow',
                                expiresAt: null,
                                condition: null,
                            },
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('refuses an expiry in the past', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('u1', 'viewer'), (r) =>
                        r.simulate({
                            subjectId: 'u-target',
                            scope: 'project',
                            scopeId: 'project-1',
                            change: {
                                kind: 'grant',
                                roleId: null,
                                permissions: ['service:read'],
                                effect: 'allow',
                                expiresAt: '2020-01-01T00:00:00.000Z',
                                condition: null,
                            },
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('refuses an allow grant of a permission the actor does not hold', async () => {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('u1', 'viewer'), (r) =>
                        r.simulate({
                            subjectId: 'u-target',
                            scope: 'project',
                            scopeId: 'project-1',
                            change: {
                                kind: 'grant',
                                roleId: null,
                                permissions: ['service:deploy'],
                                effect: 'allow',
                                expiresAt: null,
                                condition: null,
                            },
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
            expect(outcome.publicMessage()).toBe(
                'you cannot grant "service:deploy": you do not hold it'
            )
            expect(repo.assign).not.toHaveBeenCalled()
            expect(repo.appendDecisions).not.toHaveBeenCalled()
        })

        it('refuses an allow role grant at or above the actor’s rank', async () => {
            repo.findById.mockImplementation(() =>
                Effect.succeed(
                    roleRow({
                        ...customRole,
                        id: 'role-high',
                        rank: 2,
                        permissions: ['service:read'],
                    })
                )
            )

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.simulate({
                            subjectId: 'u-target',
                            scope: 'project',
                            scopeId: 'project-1',
                            change: {
                                kind: 'grant',
                                roleId: 'role-high',
                                permissions: [],
                                effect: 'allow',
                                expiresAt: null,
                                condition: null,
                            },
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleForbidden)
            expect(outcome.publicMessage()).toBe(
                'you may only grant a role that ranks strictly below your own'
            )
            expect(repo.assign).not.toHaveBeenCalled()
        })

        it('allows a deny grant without the allow subset rule', async () => {
            // `viewer` holds no project capability; a deny only removes access, so the
            // no-escalation rule must not block the preview.
            const simulation = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.simulate({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        change: {
                            kind: 'grant',
                            roleId: null,
                            permissions: ['service:deploy'],
                            effect: 'deny',
                            expiresAt: null,
                            condition: null,
                        },
                    })
                )
            )

            expect(simulation.applied).toBe(false)
            expect(simulation.denied).toContain('service:deploy')
            expect(repo.assign).not.toHaveBeenCalled()
            expect(repo.unassign).not.toHaveBeenCalled()
            expect(repo.appendDecisions).not.toHaveBeenCalled()
            expect(repo.loadCatalogue).not.toHaveBeenCalled()
        })

        it('evaluates a simulated condition against explicit request facts', async () => {
            const change = {
                kind: 'grant' as const,
                roleId: null,
                permissions: ['service:deploy'],
                effect: 'allow' as const,
                expiresAt: null,
                condition: { kind: 'ip' as const, params: { ip: '10.0.0.9' } },
            }

            const refused = await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.simulate({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        change,
                    })
                )
            )
            expect(refused.applied).toBe(false)
            expect(refused.after).not.toContain('service:deploy')
            expect(
                refused.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.conditionRefusal
            ).toBe('client_ip_unavailable')
            expect(refused.violations).toEqual([
                expect.objectContaining({
                    code: 'client_ip_unavailable',
                    permission: 'service:deploy',
                    dependency: 'trusted_proxy_client_ip',
                }),
            ])

            const allowed = await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) =>
                    r.simulate({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        change,
                        requestIp: '10.0.0.9',
                    })
                )
            )
            expect(allowed.after).toContain('service:deploy')
            expect(allowed.added).toContain('service:deploy')
            expect(
                allowed.decisions.find(
                    (decision) => decision.permission === 'service:deploy'
                )?.conditionRefusal
            ).toBeNull()
            expect(repo.appendDecisions).not.toHaveBeenCalled()
            expect(repo.loadCatalogue).not.toHaveBeenCalled()
        })

        it('folds group grants and carries residual group unattributed', async () => {
            repo.projectRootGroupId.mockImplementation(() =>
                Effect.succeed('root-group')
            )
            repo.listSubjectGroupGrants.mockImplementation(() =>
                Effect.succeed([
                    groupGrantRecord({
                        grantId: 'gg-root',
                        groupId: 'root-group',
                        role: 'developer',
                    }),
                    groupGrantRecord({
                        grantId: 'gg-sub',
                        groupId: 'sub-group',
                        groupName: 'Apps',
                        role: 'owner',
                    }),
                ])
            )

            const simulation = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) =>
                    r.simulate({
                        subjectId: 'u-target',
                        scope: 'project',
                        scopeId: 'project-1',
                        change: {
                            kind: 'grant',
                            roleId: null,
                            permissions: ['service:deploy'],
                            effect: 'deny',
                            expiresAt: null,
                            condition: null,
                        },
                    })
                )
            )

            expect(simulation.before).toContain('service:deploy')
            expect(simulation.after).not.toContain('service:deploy')
            expect(simulation.after).not.toContain('group:gg-root')
            expect(simulation.unattributed).toEqual([
                expect.objectContaining({
                    source: 'group',
                    detail: expect.stringContaining(
                        'outside the requested project scope'
                    ),
                    permissions: [],
                }),
            ])
            expect(simulation.applied).toBe(false)
            expect(repo.assign).not.toHaveBeenCalled()
            expect(repo.unassign).not.toHaveBeenCalled()
            expect(repo.appendDecisions).not.toHaveBeenCalled()
            expect(repo.loadCatalogue).not.toHaveBeenCalled()
            expect(repo.create).not.toHaveBeenCalled()
        })
    })

    describe('deny assignments', () => {
        const customRole = roleRow({
            id: 'role-project',
            name: 'release-manager',
            scope: 'project',
            resourceId: 'project-1',
            rank: 0,
            isSystem: false,
            source: 'custom',
            permissions: ['service:deploy'],
        })

        const denyInput = {
            subjectType: 'user' as const,
            subjectId: 'u-target',
            roleId: 'role-project',
            scope: 'project' as const,
            scopeId: 'project-1',
            effect: 'deny' as const,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            condition: {
                kind: 'time' as const,
                params: { notAfter: '2026-12-31T00:00:00.000Z' },
            },
            reason: 'incident lockdown',
        }

        it('requires a reason for a deny', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.assign({ ...denyInput, reason: null })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
            expect(repo.assign).not.toHaveBeenCalled()
        })

        it('writes the reason and the typed condition for a deny', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) => r.assign(denyInput))
            )

            expect(repo.assign).toHaveBeenCalledWith(
                expect.objectContaining({
                    effect: 'deny',
                    reason: 'incident lockdown',
                    condition: denyInput.condition,
                    expiresAt: expect.any(Date),
                })
            )
        })

        it('skips the grantable subset check for a deny (a deny is not an escalation)', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))
            // The actor manages the project but does not hold the role's permission;
            // an allow would be refused by `assertGrantable`, a deny is not.
            projectAccess.projectPermissions.mockImplementation(() =>
                Effect.succeed(['project:write'])
            )

            await Effect.runPromise(
                run(Actor.user('a1', 'admin'), (r) => r.assign(denyInput))
            )

            expect(repo.assign).toHaveBeenCalled()
        })

        it('refuses an expiry in the past', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.assign({
                            ...denyInput,
                            expiresAt: '2020-01-01T00:00:00.000Z',
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })

        it('refuses a deny that outlives 365 days', async () => {
            repo.findById.mockImplementation(() => Effect.succeed(customRole))

            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (r) =>
                        r.assign({
                            ...denyInput,
                            expiresAt: new Date(
                                Date.now() + 400 * 86_400_000
                            ).toISOString(),
                        })
                    )
                )
            )

            expect(outcome).toBeInstanceOf(RoleInvalid)
        })
    })

    describe('decisions', () => {
        it('reads the bounded log for a role reader', async () => {
            repo.recentDecisions.mockImplementation(() =>
                Effect.succeed([
                    {
                        id: 4,
                        at: new Date('2026-12-13T09:00:00.000Z'),
                        actorKind: 'user',
                        actorId: 'sha256:abcd',
                        actorRole: 'viewer',
                        permission: 'service:deploy',
                        resource: 'service',
                        action: 'deploy',
                        scopeKind: 'project',
                        scopeId: 'project-1',
                        decision: 'allow',
                        mode: 'shadow',
                        enforced: false,
                        wouldStatus: 200,
                        reason: 'allowed by role deployer (grant-1)',
                        undeclared: false,
                        correlationId: null,
                    },
                ])
            )

            const page = await Effect.runPromise(
                run(Actor.user('u1', 'viewer'), (r) => r.decisions(50))
            )

            expect(page.bounded).toBe(5000)
            expect(page.items[0]?.at).toBe('2026-12-13T09:00:00.000Z')
        })
    })
})
