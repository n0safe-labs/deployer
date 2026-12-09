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
import { clearRoleSnapshot } from '@deployer/shared/core/authz/role-catalog'

import { DatabasePort } from '@identity/core/database/database.port'
import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { ProjectAccessService } from './project-access.service'
import { RoleForbidden, RoleInvalid, RoleNotFound } from './role.errors'
import {
    RoleRepository,
    type RoleAssignmentRow,
    type RoleRepositoryShape,
    type RoleRow,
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
    roleScope: 'project',
    resourceId: 'project-1',
    rolePermissions: ['service:deploy'],
    scope: 'project',
    scopeId: 'project-1',
    effect: 'allow',
    createdAt: new Date('2026-12-08T00:00:00Z'),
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
        userRole: vi.fn(),
    }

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
        repo.userRole.mockImplementation(() => Effect.succeed('user'))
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
                        record: () => Effect.void,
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
})
