import { Effect, Stream } from 'effect'
import { EMPTY } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS,
    PROJECT_PREVIEW_POLICY_DEFAULTS,
    type EnvironmentRules,
    type ProjectPlan,
} from '@deployer/contracts-entities'
import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'
import { resolvePreviewPolicy } from '@deployer/shared/core/modules/deployment/preview-policy'

import { ActivityStore } from '@/modules/activity/repositories/activity.repository'
import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { ConfigRevisionStore } from '@/modules/config-history/repositories/config-history.repository'
import { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'
import type { CoreEventSyncShape } from '@project/core/ports/core-event-sync.port'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import type { RuntimeConfigurationAccessorShape } from '@project/core/ports/runtime-configuration-accessor.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'
import type { ProjectEventServiceShape } from '@project/modules/project/services/project-event.service'
import { ProjectEventService } from '@project/modules/project/services/project-event.service'

import {
    ProjectConflict,
    ProjectEntitlementExceeded,
    ProjectForbidden,
    ProjectInvalid,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { ProjectStore } from '../../repositories/project.repository'

import { ProjectServiceImpl } from './project.service'

import type { ProjectStoreShape } from '../../repositories/project.repository'

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { [K in keyof T]: Fn }

const now = '2024-01-01T00:00:00.000Z'

const mockProject = {
    id: 'proj-1',
    name: 'Test Project',
    description: 'A test project',
    baseDomain: null,
    ownerId: 'user-1',
    planId: 'free',
    settings: null,
    status: 'active',
    createdAt: now,
    updatedAt: now,
}

const mockPlan: ProjectPlan = {
    id: 'free',
    name: 'Free',
    description: null,
    entitlements: {
        seats: 50,
        projects: 10,
        services: 20,
        concurrency: 3,
        deploysPerMonth: 1000,
        storageBytes: 10 * 1024 ** 3,
    },
}

const mockCollaborator = {
    id: 'collab-1',
    projectId: 'proj-1',
    userId: 'user-2',
    role: 'developer',
    permissions: null,
    invitedBy: 'user-1',
    invitedAt: now,
    acceptedAt: null,
    createdAt: now,
    updatedAt: now,
}

const mockEnvironment = {
    id: 'env-1',
    projectId: 'proj-1',
    name: 'production',
    slug: 'production',
    kind: 'stable',
    type: 'production',
    status: 'pending',
    description: null,
    isActive: true,
    domainConfig: null,
    deploymentConfig: null,
    metadata: null,
    createdBy: 'user-1',
    createdAt: now,
    updatedAt: now,
}

const mockTemplate = {
    id: 'tmpl-1',
    projectId: 'proj-1',
    name: 'Default Template',
    description: null,
    variables: [],
    isSystem: false,
    usageCount: 0,
    createdBy: 'user-1',
    lastUsed: null,
    createdAt: now,
    updatedAt: now,
}

const mockUser = {
    id: 'user-2',
    email: 'other@example.com',
    name: 'Other User',
}

describe('ProjectService', () => {
    let service: ProjectServiceImpl
    let repository: Fakes<ProjectStoreShape>
    let events: Fakes<ProjectEventServiceShape>
    let core: Fakes<CoreEventSyncShape>
    let configuration: Fakes<RuntimeConfigurationAccessorShape>
    let recorder: { record: Fn }

    type Deps =
        | ProjectDb
        | ProjectStore
        | ProjectEventService
        | CoreEventSync
        | ConfigHistoryService
        | ConfigRevisionStore
        | RuntimeConfigurationAccessor
        | DatabasePort
        | ApprovalGuard
        | ActivityRecorder
        | ActivityStore

    /** Run a use case against the fakes, as the module's Effect context would. */
    const run = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ProjectStore,
                    repository as unknown as ProjectStoreShape
                ),
                Effect.provideService(
                    ProjectEventService,
                    events as unknown as ProjectEventServiceShape
                ),
                // PROJ-029: every config write appends a revision; the ledger has
                // its own spec, so recording is a no-op here.
                Effect.provideService(ConfigHistoryService, {
                    record: () => Effect.succeed(null),
                } as unknown as ConfigHistoryService['Service']),
                Effect.provideService(ConfigRevisionStore, {} as never),
                Effect.provideService(
                    CoreEventSync,
                    core as unknown as CoreEventSyncShape
                ),
                Effect.provideService(
                    RuntimeConfigurationAccessor,
                    configuration as unknown as RuntimeConfigurationAccessorShape
                ),
                Effect.provideService(DatabasePort, { db: {} as never }),
                // The store is faked, so nothing reads the database; the type still names it.
                Effect.provideService(ProjectDb, {} as never),
                // Approval enforcement has its own spec; these use cases run as a caller who holds the capability.
                Effect.provideService(ApprovalGuard, {
                    require: () => Effect.void,
                } as unknown as ApprovalGuard['Service']),
                // The activity recorder is faked like the comments spec's: the
                // feed write is asserted, the row itself is the recorder's spec.
                Effect.provideService(
                    ActivityRecorder,
                    recorder as unknown as ActivityRecorder['Service']
                ),
                Effect.provideService(ActivityStore, {} as never)
            )
        )

    beforeEach(() => {
        repository = {
            findMany: vi.fn(() => Effect.succeed({ data: [], meta: {} })),
            findById: vi.fn(() => Effect.succeed(null)),
            findAccessibleProjectIds: vi.fn(() => Effect.succeed([])),
            findPlanById: vi.fn(() => Effect.succeed(mockPlan)),
            findPlanForProject: vi.fn(() => Effect.succeed(mockPlan)),
            findOwnerPlanId: vi.fn(() => Effect.succeed(null)),
            countOwnedLiveProjects: vi.fn(() => Effect.succeed(0)),
            countCollaborators: vi.fn(() => Effect.succeed(0)),
            setPlan: vi.fn(() => Effect.succeed(mockProject)),
            create: vi.fn(() => Effect.succeed(mockProject)),
            update: vi.fn(() => Effect.succeed(null)),
            patchSettings: vi.fn(() => Effect.succeed(null)),
            delete: vi.fn(() => Effect.void),
            countServices: vi.fn(() => Effect.succeed(0)),
            getProjectStats: vi.fn(() =>
                Effect.succeed({
                    _count: { services: 0, environments: 0, members: 1 },
                    latestDeployment: null,
                    plan: mockPlan,
                    usage: {
                        deploymentsThisMonth: 0,
                        liveDeployments: 0,
                    },
                })
            ),
            getProjectStatsMany: vi.fn(() => Effect.succeed(new Map())),
            findCollaboratorsByProject: vi.fn(() => Effect.succeed([])),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
            createCollaborator: vi.fn(() =>
                Effect.succeed({ ok: true, collaborator: mockCollaborator })
            ),
            updateCollaborator: vi.fn(() => Effect.succeed(null)),
            deleteCollaboratorByUserAndProject: vi.fn(() => Effect.void),
            transferOwnership: vi.fn(() => Effect.succeed(null)),
            findEnvironmentsByProject: vi.fn(() => Effect.succeed([])),
            findEnvironmentById: vi.fn(() => Effect.succeed(null)),
            // PROJ-050: the rename/create paths ask for a colliding name/slug.
            findEnvironmentNameOrSlugInProject: vi.fn(() =>
                Effect.succeed(null)
            ),
            countEnabledServicesForEnvironment: vi.fn(() => Effect.succeed(0)),
            countServiceEnvironmentLinks: vi.fn(() => Effect.succeed(0)),
            findEnvironmentDeploymentStatuses: vi.fn(() =>
                Effect.succeed({ serviceIds: [], latestStatusByService: {} })
            ),
            latestSuccessfulDeploymentAt: vi.fn(() => Effect.succeed(null)),
            updateEnvironmentStatus: vi.fn(() => Effect.void),
            createEnvironment: vi.fn(() => Effect.succeed(mockEnvironment)),
            updateEnvironment: vi.fn(() => Effect.succeed(null)),
            deleteEnvironment: vi.fn(() => Effect.void),
            findServiceProjectId: vi.fn(() => Effect.succeed(null)),
            findServiceEnvironmentLinksByProject: vi.fn(() =>
                Effect.succeed([])
            ),
            upsertServiceEnvironmentLink: vi.fn(() => Effect.succeed({})),
            findTemplatesByProject: vi.fn(() => Effect.succeed([])),
            findTemplateById: vi.fn(() => Effect.succeed(null)),
            createTemplate: vi.fn(() => Effect.succeed(mockTemplate)),
            updateTemplate: vi.fn(() => Effect.succeed(null)),
            deleteTemplate: vi.fn(() => Effect.void),
            findUserByEmail: vi.fn(() => Effect.succeed(null)),
        }

        events = {
            emitEffect: vi.fn(() => Effect.void),
            subscribeEffect: vi.fn(() => Stream.empty),
        }

        core = { registerNamespaceAdapter: vi.fn(), selectMany: vi.fn() }

        configuration = {
            resolveStrict: vi.fn(),
            projectConfigFromSettings: vi.fn(),
            serviceConfigFromRecord: vi.fn(),
        }

        recorder = {
            record: vi.fn(() => Effect.succeed({ id: 'activity-1' })),
        }

        service = new ProjectServiceImpl()
        vi.clearAllMocks()
    })

    it('should be defined', () => {
        expect(service).toBeDefined()
    })

    // ========================================
    // listProjects
    // ========================================

    describe('listProjects', () => {
        it('should delegate to repository findMany', async () => {
            const input = { limit: 10, offset: 0 }
            const mockResponse = {
                data: [mockProject],
                meta: { total: 1, limit: 10, offset: 0, hasMore: false },
            }
            repository.findMany.mockReturnValue(Effect.succeed(mockResponse))

            const result = await run(
                service.listProjects(input, { userId: 'user-1', role: 'user' })
            )

            expect(result.data[0]).toMatchObject({
                id: 'proj-1',
                _count: { services: 0, environments: 0, members: 1 },
                latestDeployment: null,
            })
            expect(repository.findMany).toHaveBeenCalledWith(
                expect.objectContaining(input)
            )
        })

        /** A plain user's list is narrowed to their membership, whatever they sent. */
        it('forces the member filter for a non-admin caller', async () => {
            await run(
                service.listProjects(
                    { limit: 10, offset: 0 },
                    { userId: 'user-1', role: 'user' }
                )
            )

            expect(repository.findMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    filter: expect.objectContaining({
                        memberId: { operator: 'eq', value: 'user-1' },
                    }),
                })
            )
        })

        it('does not narrow the list for a platform admin', async () => {
            await run(
                service.listProjects(
                    { limit: 10, offset: 0 },
                    { userId: 'admin-1', role: 'admin' }
                )
            )

            expect(repository.findMany).toHaveBeenCalledWith({
                limit: 10,
                offset: 0,
            })
        })
    })

    // ========================================
    // getProjectById
    // ========================================

    describe('getProjectById', () => {
        it('should return project with stats when found', async () => {
            const stats = {
                _count: { services: 2, environments: 4, members: 3 },
                latestDeployment: null,
                plan: mockPlan,
                usage: {
                    deploymentsThisMonth: 0,
                    liveDeployments: 0,
                },
            }
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.getProjectStats.mockReturnValue(Effect.succeed(stats))

            const result = await run(service.getProjectById('proj-1', 'user-1'))

            expect(result).toEqual({ ...mockProject, ...stats })
            expect(repository.findById).toHaveBeenCalledWith('proj-1')
        })

        it('should fail with ResourceNotFound when project not found', async () => {
            await expect(
                run(service.getProjectById('missing', 'user-1'))
            ).rejects.toThrow(ResourceNotFound)
        })

        /** A foreign project must not be readable, and its stats must not load. */
        it('refuses a non-member before reading the stats', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )

            await expect(
                run(service.getProjectById('proj-1', 'stranger'))
            ).rejects.toThrow(ProjectForbidden)
            expect(repository.getProjectStats).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // createProject
    // ========================================

    describe('createProject', () => {
        it('should create a project and emit projectCreated', async () => {
            const result = await run(
                service.createProject({ name: 'Test', ownerId: 'user-1' })
            )

            expect(result).toEqual(mockProject)
            expect(repository.create).toHaveBeenCalledWith(
                expect.objectContaining({ name: 'Test', ownerId: 'user-1' })
            )
            expect(events.emitEffect).toHaveBeenCalledWith(
                'projectCreated',
                { ownerId: 'user-1' },
                expect.objectContaining({
                    projectId: mockProject.id,
                    ownerId: mockProject.ownerId,
                    name: mockProject.name,
                })
            )
        })

        it('refuses a project beyond the owner plan', async () => {
            repository.countOwnedLiveProjects.mockReturnValue(
                Effect.succeed(10)
            )

            await expect(
                run(service.createProject({ name: 'New', ownerId: 'user-1' }))
            ).rejects.toBeInstanceOf(ProjectEntitlementExceeded)
            expect(repository.create).not.toHaveBeenCalled()
        })

        it('refuses a non-admin asking for another plan', async () => {
            await expect(
                run(
                    service.createProject(
                        {
                            name: 'New',
                            ownerId: 'user-1',
                            planId: 'enterprise',
                        },
                        'user'
                    )
                )
            ).rejects.toBeInstanceOf(ProjectForbidden)
            expect(repository.create).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // updateProject
    // ========================================

    describe('updateProject', () => {
        it('should update when requester is owner', async () => {
            const updated = { ...mockProject, name: 'Renamed' }
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )
            repository.update.mockReturnValue(Effect.succeed(updated))

            const result = await run(
                service.updateProject('proj-1', 'user-1', { name: 'Renamed' })
            )

            expect(result).toEqual(updated)
            expect(events.emitEffect).toHaveBeenCalledWith(
                'projectUpdated',
                { projectId: 'proj-1' },
                expect.objectContaining({
                    projectId: 'proj-1',
                    ownerId: updated.ownerId,
                    changedFields: expect.arrayContaining(['name']),
                })
            )
        })

        it('should update when requester is a maintainer collaborator', async () => {
            const updated = { ...mockProject, name: 'Renamed' }
            // `maintainer`, not `admin`: `admin` is not a project role, and the
            // service used to gate on it — which denied every real collaborator.
            const maintainerCollab = {
                ...mockCollaborator,
                role: 'maintainer',
                userId: 'user-3',
            }
            repository.findById.mockReturnValue(
                Effect.succeed({ ...mockProject, ownerId: 'owner-x' })
            )
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(maintainerCollab)
            )
            repository.update.mockReturnValue(Effect.succeed(updated))

            const result = await run(
                service.updateProject('proj-1', 'user-3', { name: 'Renamed' })
            )

            expect(result).toEqual(updated)
        })

        it('should fail with ProjectForbidden when requester lacks permission', async () => {
            // A viewer may read but not reconfigure the project.
            const viewerCollab = { ...mockCollaborator, role: 'member' }
            repository.findById.mockReturnValue(
                Effect.succeed({ ...mockProject, ownerId: 'owner-x' })
            )
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(viewerCollab)
            )

            await expect(
                run(service.updateProject('proj-1', 'user-2', { name: 'Fail' }))
            ).rejects.toThrow(ProjectForbidden)
        })

        it('should fail with ResourceNotFound when update returns null', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject)) // owner access
            repository.update.mockReturnValue(Effect.succeed(null))

            await expect(
                run(service.updateProject('proj-1', 'user-1', { name: 'X' }))
            ).rejects.toThrow(ResourceNotFound)
        })
    })

    // ========================================
    // setPlan
    // ========================================

    describe('setPlan', () => {
        it('validates the plan, updates the project and emits projectUpdated', async () => {
            const updated = { ...mockProject, planId: 'starter' }
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findPlanById.mockReturnValue(
                Effect.succeed({ ...mockPlan, id: 'starter' })
            )
            repository.setPlan.mockReturnValue(Effect.succeed(updated))

            const result = await run(
                service.setPlan('proj-1', 'starter', 'user-1')
            )

            expect(repository.setPlan).toHaveBeenCalledWith('proj-1', 'starter')
            expect(result.planId).toBe('starter')
            expect(events.emitEffect).toHaveBeenCalledWith(
                'projectUpdated',
                { projectId: 'proj-1' },
                expect.objectContaining({ changedFields: ['planId'] })
            )
        })

        it('refuses an unknown plan', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findPlanById.mockReturnValue(Effect.succeed(null))

            await expect(
                run(service.setPlan('proj-1', 'starter', 'user-1'))
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.setPlan).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // deleteProject
    // ========================================

    describe('deleteProject', () => {
        it('should delete when requester is owner', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            await expect(
                run(service.deleteProject('proj-1', 'user-1'))
            ).resolves.toBeUndefined()
            expect(repository.delete).toHaveBeenCalledWith('proj-1')
        })

        it('refuses to delete a project that still owns services', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.countServices.mockReturnValue(Effect.succeed(2))

            await expect(
                run(service.deleteProject('proj-1', 'user-1'))
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(repository.delete).not.toHaveBeenCalled()
        })

        it('should fail with ResourceNotFound when project not found', async () => {
            await expect(
                run(service.deleteProject('missing', 'user-1'))
            ).rejects.toThrow(ResourceNotFound)
        })

        it('should fail with ProjectForbidden when requester is not owner', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject)) // ownerId: 'user-1'

            await expect(
                run(service.deleteProject('proj-1', 'user-99'))
            ).rejects.toThrow(ProjectForbidden)
        })
    })

    // ========================================
    // getCollaborators
    // ========================================

    describe('getCollaborators', () => {
        it('should return collaborators for a project member', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorsByProject.mockReturnValue(
                Effect.succeed([mockCollaborator])
            )

            const result = await run(
                service.getCollaborators('proj-1', 'user-1')
            )

            expect(result).toEqual([mockCollaborator])
        })
    })

    // ========================================
    // inviteCollaborator
    // ========================================

    describe('inviteCollaborator', () => {
        it('should invite a new collaborator', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject)) // owner
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.createCollaborator.mockReturnValue(
                Effect.succeed({ ok: true, collaborator: mockCollaborator })
            )

            const result = await run(
                service.inviteCollaborator('proj-1', 'user-1', {
                    email: 'other@example.com',
                    role: 'deployer',
                })
            )

            expect(result.inviteId).toBe('collab-1')
        })

        /** D05 §(g): a real grant stamps exactly one `member_added` feed row. */
        it('records member_added exactly once, with the granted role and the inviter as actor', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject)) // owner
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.createCollaborator.mockReturnValue(
                Effect.succeed({ ok: true, collaborator: mockCollaborator })
            )

            await run(
                service.inviteCollaborator('proj-1', 'user-1', {
                    email: 'other@example.com',
                    role: 'deployer',
                })
            )

            expect(recorder.record).toHaveBeenCalledTimes(1)
            expect(recorder.record).toHaveBeenCalledWith({
                kind: 'member_added',
                resourceKind: 'project',
                resourceId: 'proj-1',
                href: '/projects/proj-1',
                projectId: 'proj-1',
                actorKind: 'user',
                actorId: 'user-1',
                detail: 'other@example.com joined as deployer',
                metadata: { userId: 'user-2', role: 'deployer' },
            })
        })

        /** No membership was added on the already-member refusal: no feed row. */
        it('does not record member_added when the user is already a collaborator', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(mockCollaborator)
            )

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(recorder.record).not.toHaveBeenCalled()
        })

        /** The atomic-insert duplicate loser added no membership: no feed row. */
        it('does not record member_added when the atomic insert reports a duplicate', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.createCollaborator.mockReturnValue(
                Effect.succeed({ ok: false, reason: 'duplicate' })
            )

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(recorder.record).not.toHaveBeenCalled()
        })

        /** The feed write is a consequence of the grant, never a condition of it. */
        it('still completes the invite when recording member_added fails', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject)) // owner
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.createCollaborator.mockReturnValue(
                Effect.succeed({ ok: true, collaborator: mockCollaborator })
            )
            recorder.record.mockReturnValue(
                Effect.fail(new Error('feed unavailable'))
            )

            const result = await run(
                service.inviteCollaborator('proj-1', 'user-1', {
                    email: 'other@example.com',
                    role: 'deployer',
                })
            )

            expect(result.inviteId).toBe('collab-1')
            expect(recorder.record).toHaveBeenCalledTimes(1)
        })

        it('refuses to invite the project owner as a collaborator', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(
                Effect.succeed({ ...mockUser, id: mockProject.ownerId })
            )

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(repository.createCollaborator).not.toHaveBeenCalled()
        })

        /**
         * ── WHY THESE EXIST ─────────────────────────────────────────────────
         * `data.role` used to be cast (`as ProjectRole`) straight into the
         * insert, so the role a caller asked for was never checked against the
         * role they held. A maintainer — who has `admin` access, the same as the
         * owner — could invite a second maintainer or an owner and thereby
         * escalate.
         */
        it('refuses to grant ownership, even from the owner', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'owner',
                    })
                )
            ).rejects.toThrow(ProjectForbidden)
            expect(repository.createCollaborator).not.toHaveBeenCalled()
        })

        it('refuses a non-owner granting a role at or above their own', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockImplementation(
                (userId: string) =>
                    Effect.succeed(
                        userId === 'user-2'
                            ? { ...mockCollaborator, role: 'maintainer' }
                            : null
                    )
            )

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-2', {
                        email: 'other@example.com',
                        role: 'maintainer',
                    })
                )
            ).rejects.toThrow(ProjectForbidden)
            expect(repository.createCollaborator).not.toHaveBeenCalled()
        })

        it('lets a maintainer grant a role below their own', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockImplementation(
                (userId: string) =>
                    Effect.succeed(
                        userId === 'user-2'
                            ? { ...mockCollaborator, role: 'maintainer' }
                            : null
                    )
            )
            // The invitee is a DIFFERENT user from the caller.
            repository.findUserByEmail.mockReturnValue(
                Effect.succeed({
                    ...mockUser,
                    id: 'user-3',
                    email: 'new@example.com',
                })
            )
            repository.createCollaborator.mockReturnValue(
                Effect.succeed({ ok: true, collaborator: mockCollaborator })
            )

            await run(
                service.inviteCollaborator('proj-1', 'user-2', {
                    email: 'new@example.com',
                    role: 'deployer',
                })
            )

            expect(repository.createCollaborator).toHaveBeenCalledWith(
                expect.objectContaining({ role: 'deployer' }),
                expect.any(Number)
            )
        })

        it('should fail with ResourceNotFound when invited user does not exist', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(null))

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'nobody@example.com',
                        role: 'deployer',
                    })
                )
            ).rejects.toThrow(ResourceNotFound)
        })

        it('should fail with ProjectConflict when user is already a collaborator', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(mockCollaborator)
            )

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                )
            ).rejects.toThrow(ProjectConflict)
        })

        it('refuses an invite when the atomic insert reports a full project', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.createCollaborator.mockReturnValue(
                Effect.succeed({ ok: false, reason: 'limit' })
            )

            await expect(
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectEntitlementExceeded)
            expect(events.emitEffect).not.toHaveBeenCalled()
        })

        /**
         * The read above can pass in BOTH requests: the unique index on
         * `(project_id, user_id)` is what decides, and its loser is the refusal
         * this checks. Without it the two inserts created two memberships and two
         * "invited" events.
         */
        it('lets exactly one of two concurrent invites win, with one event', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findUserByEmail.mockReturnValue(Effect.succeed(mockUser))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )
            let stored: typeof mockCollaborator | null = null
            repository.createCollaborator.mockImplementation(() => {
                if (stored !== null) {
                    return Effect.succeed({
                        ok: false as const,
                        reason: 'duplicate' as const,
                    })
                }
                stored = mockCollaborator
                return Effect.succeed({
                    ok: true as const,
                    collaborator: mockCollaborator,
                })
            })

            const results = await Promise.allSettled([
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                ),
                run(
                    service.inviteCollaborator('proj-1', 'user-1', {
                        email: 'other@example.com',
                        role: 'deployer',
                    })
                ),
            ])

            expect(
                results.filter((result) => result.status === 'fulfilled')
            ).toHaveLength(1)
            const loser = results.find(
                (result) => result.status === 'rejected'
            )!
            expect(loser.reason).toBeInstanceOf(ProjectConflict)
            expect(events.emitEffect).toHaveBeenCalledTimes(1)
        })
    })

    // ========================================
    // removeCollaborator
    // ========================================

    describe('removeCollaborator', () => {
        it('should remove a collaborator and emit the event', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject)) // owner
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(mockCollaborator)
            )

            await expect(
                run(service.removeCollaborator('proj-1', 'user-1', 'user-2'))
            ).resolves.toBeUndefined()
            expect(events.emitEffect).toHaveBeenCalledWith(
                'projectCollaboratorRemoved',
                { projectId: 'proj-1' },
                expect.objectContaining({
                    projectId: 'proj-1',
                    userId: 'user-2',
                })
            )
        })

        it('should fail with ResourceNotFound when collaborator not found', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )

            await expect(
                run(service.removeCollaborator('proj-1', 'user-1', 'user-99'))
            ).rejects.toThrow(ResourceNotFound)
        })

        it('refuses the owner even when they have no collaborator row', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )

            await expect(
                run(service.removeCollaborator('proj-1', 'user-1', 'user-1'))
            ).rejects.toBeInstanceOf(ProjectForbidden)
            expect(
                repository.deleteCollaboratorByUserAndProject
            ).not.toHaveBeenCalled()
        })

        it('should fail with ProjectForbidden when trying to remove owner', async () => {
            const ownerCollab = { ...mockCollaborator, role: 'owner' }
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(ownerCollab)
            )

            await expect(
                run(service.removeCollaborator('proj-1', 'user-1', 'user-2'))
            ).rejects.toThrow(ProjectForbidden)
        })
    })

    // ========================================
    // listEnvironments / getEnvironment
    // ========================================

    describe('listEnvironments', () => {
        it('should return environments for a project member', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentsByProject.mockReturnValue(
                Effect.succeed([mockEnvironment])
            )

            const result = await run(
                service.listEnvironments('proj-1', 'user-1')
            )

            expect(result).toEqual([mockEnvironment])
        })
    })

    describe('getEnvironment', () => {
        it('should return environment when found in project', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            const result = await run(
                service.getEnvironment('proj-1', 'user-1', 'env-1')
            )

            expect(result).toEqual(mockEnvironment)
        })

        it('should fail with ResourceNotFound when environment belongs to different project', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed({ ...mockEnvironment, projectId: 'other-proj' })
            )

            await expect(
                run(service.getEnvironment('proj-1', 'user-1', 'env-1'))
            ).rejects.toThrow(ResourceNotFound)
        })

        it('should fail with ResourceNotFound when environment not found', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(Effect.succeed(null))

            await expect(
                run(service.getEnvironment('proj-1', 'user-1', 'env-1'))
            ).rejects.toThrow(ResourceNotFound)
        })
    })

    // ========================================
    // createEnvironment / deleteEnvironment
    // ========================================

    describe('createEnvironment', () => {
        it('should create an environment', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            const result = await run(
                service.createEnvironment('proj-1', 'user-1', {
                    name: 'production',
                    kind: 'stable',
                })
            )

            expect(result).toEqual(mockEnvironment)
        })

        it('maps a legacy name to the legacy type', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            await run(
                service.createEnvironment('proj-1', 'user-1', {
                    name: 'Production',
                    kind: 'stable',
                })
            )

            expect(repository.createEnvironment).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'production' })
            )
        })

        it('derives the legacy type of a custom name instead of leaving it implicit', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            await run(
                service.createEnvironment('proj-1', 'user-1', {
                    name: 'qa-eu',
                    kind: 'stable',
                })
            )
            expect(repository.createEnvironment).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'development' })
            )

            await run(
                service.createEnvironment('proj-1', 'user-1', {
                    name: 'pr-1234',
                    kind: 'preview',
                })
            )
            expect(repository.createEnvironment).toHaveBeenLastCalledWith(
                expect.objectContaining({ type: 'preview' })
            )
        })

        it('persists a preview trigger typed, but refuses one on a stable env (PROJ-072)', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            await run(
                service.createEnvironment('proj-1', 'user-1', {
                    name: 'pr-1234',
                    kind: 'preview',
                    trigger: {
                        source: 'branch',
                        sourceBranch: 'feat/*',
                        destroyOnMerge: true,
                    },
                })
            )
            expect(repository.createEnvironment).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    trigger: {
                        source: 'branch',
                        sourceBranch: 'feat/*',
                        destroyOnMerge: true,
                    },
                })
            )

            await expect(
                run(
                    service.createEnvironment('proj-1', 'user-1', {
                        name: 'production',
                        kind: 'stable',
                        trigger: {
                            source: 'branch',
                            sourceBranch: 'main',
                            destroyOnMerge: false,
                        },
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
        })

        /** PROJ-050: name and slug address the environment; both are unique. */
        it('refuses a duplicate environment name in the same project', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentNameOrSlugInProject.mockReturnValue(
                Effect.succeed({ name: 'production', slug: 'production' })
            )

            await expect(
                run(
                    service.createEnvironment('proj-1', 'user-1', {
                        name: 'production',
                        kind: 'stable',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectConflict)

            expect(
                repository.findEnvironmentNameOrSlugInProject
            ).toHaveBeenCalledWith('proj-1', 'production', 'production')
            expect(repository.createEnvironment).not.toHaveBeenCalled()
        })

        it('refuses a distinct name that maps to an existing slug', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentNameOrSlugInProject.mockReturnValue(
                Effect.succeed({ name: 'QA Test', slug: 'qa-test' })
            )

            await expect(
                run(
                    service.createEnvironment('proj-1', 'user-1', {
                        name: 'qa-test',
                        kind: 'stable',
                    })
                )
            ).rejects.toThrow(/slug "qa-test" already exists/)

            expect(repository.createEnvironment).not.toHaveBeenCalled()
        })

        it('creates an environment whose name and slug are free', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            const result = await run(
                service.createEnvironment('proj-1', 'user-1', {
                    name: 'qa-eu',
                    kind: 'stable',
                })
            )

            expect(result).toEqual(mockEnvironment)
            expect(repository.createEnvironment).toHaveBeenCalled()
        })
    })

    // ========================================
    // updateEnvironment (PROJ-065)
    // ========================================

    describe('updateEnvironment', () => {
        const rules: EnvironmentRules = {
            profiles: ['web'],
            autoDeployEnabled: true,
            deploymentStrategy: 'rolling',
            healthGate: 'strict',
            startupMode: 'parallel',
            replicas: { min: 1, max: 1 },
            trafficPolicy: {
                maxErrorRatePercent: 5,
                maxLatencyMs: 1000,
                allowCrossRegionFailover: false,
            },
        }

        it('forwards only the keys the patch sets', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.updateEnvironment.mockReturnValue(
                Effect.succeed({ ...mockEnvironment, name: 'qa-2' })
            )

            await run(
                service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                    name: 'qa-2',
                })
            )

            expect(repository.updateEnvironment).toHaveBeenCalledWith('env-1', {
                name: 'qa-2',
            })
        })

        /** PROJ-050: a rename is subject to the same per-project uniqueness. */
        it('refuses a rename onto another environment name or slug', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.findEnvironmentNameOrSlugInProject.mockReturnValue(
                Effect.succeed({ name: 'staging', slug: 'staging' })
            )

            await expect(
                run(
                    service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                        name: 'staging',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectConflict)

            expect(
                repository.findEnvironmentNameOrSlugInProject
            ).toHaveBeenCalledWith('proj-1', 'staging', 'staging', 'env-1')
            expect(repository.updateEnvironment).not.toHaveBeenCalled()
        })

        it('allows a rename that only collides with the environment itself', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.findEnvironmentNameOrSlugInProject.mockReturnValue(
                Effect.succeed(null)
            )
            repository.updateEnvironment.mockReturnValue(
                Effect.succeed({ ...mockEnvironment, name: 'qa-2' })
            )

            await run(
                service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                    name: 'qa-2',
                })
            )

            expect(repository.updateEnvironment).toHaveBeenCalled()
        })

        it('keeps rules and trigger when the patch omits them', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.updateEnvironment.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await run(
                service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                    description: 'renamed',
                })
            )

            const [, patch] = repository.updateEnvironment.mock.calls[0] as [
                string,
                Record<string, unknown>,
            ]
            expect(patch).not.toHaveProperty('rules')
            expect(patch).not.toHaveProperty('trigger')
        })

        it('parses rules into the canonical entity shape', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.updateEnvironment.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await run(
                service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                    rules: {
                        ...rules,
                        replicas: { min: 2, max: 3 },
                    },
                })
            )

            const [, patch] = repository.updateEnvironment.mock.calls[0] as [
                string,
                { rules: EnvironmentRules },
            ]
            expect(patch.rules.replicas).toEqual({ min: 2, max: 3 })
            expect(patch.rules.deploymentStrategy).toBe('rolling')
        })

        it('rejects an invalid rules patch before writing', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await expect(
                run(
                    service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                        rules: {
                            ...rules,
                            replicas: { min: -1, max: 1 },
                        },
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.updateEnvironment).not.toHaveBeenCalled()
        })

        it('accepts null to clear the trigger', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.updateEnvironment.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await run(
                service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                    trigger: null,
                })
            )

            expect(repository.updateEnvironment).toHaveBeenCalledWith('env-1', {
                trigger: null,
            })
        })

        it('rejects a stable environment trigger (PROJ-072)', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await expect(
                run(
                    service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                        trigger: {
                            source: 'branch',
                            sourceBranch: 'main',
                            destroyOnMerge: false,
                        },
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.updateEnvironment).not.toHaveBeenCalled()
        })

        it('rejects a branch trigger with no matching pattern (PROJ-072)', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed({ ...mockEnvironment, kind: 'preview' })
            )

            await expect(
                run(
                    service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                        trigger: {
                            source: 'branch',
                            destroyOnMerge: false,
                        },
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.updateEnvironment).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // Environment config write enforcement (PROJ-061)
    // ========================================

    describe('environment config writes (PROJ-061)', () => {
        const validRules: EnvironmentRules = {
            profiles: [],
            autoDeployEnabled: true,
            deploymentStrategy: 'rolling',
            healthGate: 'strict',
            startupMode: 'parallel',
            replicas: { min: 1, max: 1 },
            trafficPolicy: {
                maxErrorRatePercent: 5,
                maxLatencyMs: 1000,
                allowCrossRegionFailover: false,
            },
        }

        it('refuses an inverted replica range on update and writes nothing', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            const failed = run(
                service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                    rules: { ...validRules, replicas: { min: 3, max: 1 } },
                })
            )

            await expect(failed).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.updateEnvironment).not.toHaveBeenCalled()
        })

        it('refuses an error-rate budget above 100% on update', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await expect(
                run(
                    service.updateEnvironment('proj-1', 'user-1', 'env-1', {
                        rules: {
                            ...validRules,
                            trafficPolicy: {
                                ...validRules.trafficPolicy,
                                maxErrorRatePercent: 150,
                            },
                        },
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.updateEnvironment).not.toHaveBeenCalled()
        })

        it('refuses an inverted replica range on create', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            await expect(
                run(
                    service.createEnvironment('proj-1', 'user-1', {
                        name: 'qa',
                        kind: 'stable',
                        rules: { ...validRules, replicas: { min: 4, max: 2 } },
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.createEnvironment).not.toHaveBeenCalled()
        })

        it('refuses an enabled link whose overrides say disabled', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findServiceProjectId.mockReturnValue(
                Effect.succeed('proj-1')
            )
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            const failed = run(
                service.upsertServiceEnvironmentLink('proj-1', 'user-1', {
                    serviceId: 'svc-1',
                    environmentId: 'env-1',
                    isEnabled: true,
                    overrides: { disabled: true },
                })
            )

            await expect(failed).rejects.toBeInstanceOf(ProjectInvalid)
            expect(
                repository.upsertServiceEnvironmentLink
            ).not.toHaveBeenCalled()
        })

        it('refuses to clone a triggered environment as stable', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed({
                    ...mockEnvironment,
                    kind: 'preview',
                    trigger: { source: 'branch' },
                })
            )

            await expect(
                run(
                    service.cloneEnvironment('proj-1', 'user-1', 'env-1', {
                        name: 'promoted',
                        kind: 'stable',
                    })
                )
            ).rejects.toBeInstanceOf(ProjectInvalid)
            expect(repository.createEnvironment).not.toHaveBeenCalled()
        })

        it('stores canonical overrides for a disabled link', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findServiceProjectId.mockReturnValue(
                Effect.succeed('proj-1')
            )
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await run(
                service.upsertServiceEnvironmentLink('proj-1', 'user-1', {
                    serviceId: 'svc-1',
                    environmentId: 'env-1',
                    isEnabled: false,
                    overrides: {
                        disabled: true,
                        replicas: { min: 1, max: 2 },
                    },
                })
            )

            expect(
                repository.upsertServiceEnvironmentLink
            ).toHaveBeenCalledWith({
                serviceId: 'svc-1',
                environmentId: 'env-1',
                isEnabled: false,
                overrides: { disabled: true, replicas: { min: 1, max: 2 } },
            })
        })
    })

    describe('deleteEnvironment', () => {
        it('should delete an environment', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )

            await expect(
                run(service.deleteEnvironment('proj-1', 'user-1', 'env-1'))
            ).resolves.toBeUndefined()
        })

        it('refuses to delete an environment that still has service links', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findEnvironmentById.mockReturnValue(
                Effect.succeed(mockEnvironment)
            )
            repository.countServiceEnvironmentLinks.mockReturnValue(
                Effect.succeed(1)
            )

            await expect(
                run(service.deleteEnvironment('proj-1', 'user-1', 'env-1'))
            ).rejects.toBeInstanceOf(ProjectConflict)
            expect(repository.deleteEnvironment).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // Variable templates
    // ========================================

    describe('listVariableTemplates', () => {
        it('should return templates', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplatesByProject.mockReturnValue(
                Effect.succeed([mockTemplate])
            )

            const result = await run(
                service.listVariableTemplates('proj-1', 'user-1')
            )

            expect(result).toEqual([mockTemplate])
        })
    })

    describe('template project scoping (PROJ-008)', () => {
        it('lists only the templates the project may see (global + own)', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplatesByProject.mockReturnValue(
                Effect.succeed([mockTemplate])
            )

            await run(service.listVariableTemplates('proj-1', 'user-1'))

            expect(repository.findTemplatesByProject).toHaveBeenCalledWith(
                'proj-1'
            )
        })

        it('creates the template under the project the caller was checked on', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            await run(
                service.createVariableTemplate('proj-1', 'user-1', {
                    name: 'Local',
                })
            )

            expect(repository.createTemplate).toHaveBeenCalledWith(
                expect.objectContaining({ projectId: 'proj-1' })
            )
        })

        it('hides another project template from get', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed({ ...mockTemplate, projectId: 'other-project' })
            )

            await expect(
                run(service.getVariableTemplate('proj-1', 'user-1', 'tmpl-1'))
            ).rejects.toThrow(ResourceNotFound)
        })

        it('reads a global (ownerless) template', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            const globalTemplate = { ...mockTemplate, projectId: null }
            repository.findTemplateById.mockReturnValue(
                Effect.succeed(globalTemplate)
            )

            await expect(
                run(service.getVariableTemplate('proj-1', 'user-1', 'tmpl-1'))
            ).resolves.toEqual(globalTemplate)
        })

        it('refuses to update another project template', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed({ ...mockTemplate, projectId: 'other-project' })
            )

            await expect(
                run(
                    service.updateVariableTemplate(
                        'proj-1',
                        'user-1',
                        'tmpl-1',
                        {
                            name: 'Hijacked',
                        }
                    )
                )
            ).rejects.toThrow(ResourceNotFound)
            expect(repository.updateTemplate).not.toHaveBeenCalled()
        })

        it('refuses to update a global template', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed({ ...mockTemplate, projectId: null })
            )

            await expect(
                run(
                    service.updateVariableTemplate(
                        'proj-1',
                        'user-1',
                        'tmpl-1',
                        {
                            name: 'Hijacked',
                        }
                    )
                )
            ).rejects.toThrow(ResourceNotFound)
            expect(repository.updateTemplate).not.toHaveBeenCalled()
        })

        it('updates an owned template, scoped to the project', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed(mockTemplate)
            )
            repository.updateTemplate.mockReturnValue(
                Effect.succeed(mockTemplate)
            )

            await run(
                service.updateVariableTemplate('proj-1', 'user-1', 'tmpl-1', {
                    name: 'Renamed',
                })
            )

            expect(repository.updateTemplate).toHaveBeenCalledWith(
                'tmpl-1',
                'proj-1',
                expect.objectContaining({ name: 'Renamed' })
            )
        })

        it('refuses to delete another project template', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed({ ...mockTemplate, projectId: 'other-project' })
            )

            await expect(
                run(
                    service.deleteVariableTemplate('proj-1', 'user-1', 'tmpl-1')
                )
            ).rejects.toThrow(ResourceNotFound)
            expect(repository.deleteTemplate).not.toHaveBeenCalled()
        })
    })

    describe('deleteVariableTemplate', () => {
        it('should delete a non-system template', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed(mockTemplate)
            )

            await expect(
                run(
                    service.deleteVariableTemplate('proj-1', 'user-1', 'tmpl-1')
                )
            ).resolves.toBeUndefined()
            expect(repository.deleteTemplate).toHaveBeenCalledWith(
                'tmpl-1',
                'proj-1'
            )
        })

        it('should fail with ProjectInvalid for system template', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(
                Effect.succeed({ ...mockTemplate, isSystem: true })
            )

            await expect(
                run(
                    service.deleteVariableTemplate('proj-1', 'user-1', 'tmpl-1')
                )
            ).rejects.toThrow(ProjectInvalid)
        })

        it('should fail with ResourceNotFound when template not found', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findTemplateById.mockReturnValue(Effect.succeed(null))

            await expect(
                run(
                    service.deleteVariableTemplate('proj-1', 'user-1', 'tmpl-1')
                )
            ).rejects.toThrow(ResourceNotFound)
        })
    })

    describe('updateCollaborator', () => {
        it("refuses a role patch at or above the caller's own", async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockImplementation(
                (userId: string) =>
                    Effect.succeed(
                        userId === 'user-2'
                            ? { ...mockCollaborator, role: 'maintainer' }
                            : {
                                  ...mockCollaborator,
                                  userId: 'user-3',
                                  role: 'member',
                              }
                    )
            )

            await expect(
                run(
                    service.updateCollaborator('proj-1', 'user-2', 'user-3', {
                        role: 'owner',
                    })
                )
            ).rejects.toThrow(ProjectForbidden)
            expect(repository.updateCollaborator).not.toHaveBeenCalled()
        })
    })

    describe('transferOwnership', () => {
        it('hands the project to an existing member', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(mockCollaborator)
            )
            repository.transferOwnership.mockReturnValue(
                Effect.succeed({ ...mockProject, ownerId: 'user-2' })
            )

            const result = await run(
                service.transferOwnership('proj-1', 'user-1', 'user-2')
            )

            expect(result.ownerId).toBe('user-2')
            expect(repository.transferOwnership).toHaveBeenCalledWith(
                'proj-1',
                'user-1',
                'user-2'
            )
        })

        it('refuses a target that is not a member', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )

            await expect(
                run(service.transferOwnership('proj-1', 'user-1', 'stranger'))
            ).rejects.toThrow(ProjectConflict)
            expect(repository.transferOwnership).not.toHaveBeenCalled()
        })

        it('refuses a maintainer: ownership is the owner row, not admin', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ ...mockCollaborator, role: 'maintainer' })
            )

            await expect(
                run(service.transferOwnership('proj-1', 'user-2', 'user-3'))
            ).rejects.toThrow(ProjectForbidden)
            expect(repository.transferOwnership).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // security config — the secret is write-only
    // ========================================

    describe('security config', () => {
        const projectWithSecrets = {
            ...mockProject,
            settings: {
                webhookSecret: 'whsec_live_do_not_echo',
                basicAuthUsername: 'staging',
                basicAuthPassword: 'hunter2',
                enableBasicAuth: true,
                allowedDomains: [],
                ipWhitelist: [],
            },
        }

        beforeEach(() => {
            repository.findById.mockReturnValue(
                Effect.succeed(projectWithSecrets)
            )
            configuration.projectConfigFromSettings.mockReturnValue(undefined)
            configuration.resolveStrict.mockReturnValue(
                Effect.succeed({
                    effective: { routing: { forceHttps: true } },
                })
            )
        })

        /**
         * The read used to return the stored values verbatim, so every role with
         * `read` — including `viewer` — could read the webhook HMAC key and the
         * basic-auth password.
         */
        it('masks the stored secrets on read and says only whether they are set', async () => {
            const result = await run(
                service.getSecurityConfig('proj-1', 'user-1')
            )

            expect(result.webhookSecret).toBeNull()
            expect(result.basicAuthPassword).toBeNull()
            expect(result.hasWebhookSecret).toBe(true)
            expect(result.hasBasicAuthPassword).toBe(true)
            // The non-secret half still reads normally.
            expect(result.basicAuthUsername).toBe('staging')
            expect(result.enableHttpsRedirect).toBe(true)
            expect(JSON.stringify(result)).not.toContain(
                'whsec_live_do_not_echo'
            )
            expect(JSON.stringify(result)).not.toContain('hunter2')
        })

        it('accepts a new secret on write and still never echoes it', async () => {
            repository.patchSettings.mockReturnValue(
                Effect.succeed({
                    ...projectWithSecrets,
                    settings: {
                        ...projectWithSecrets.settings,
                        basicAuthPassword: 'rotated',
                    },
                })
            )

            const result = await run(
                service.updateSecurityConfig('proj-1', 'user-1', {
                    basicAuthPassword: 'rotated',
                })
            )

            expect(repository.patchSettings).toHaveBeenCalledWith('proj-1', {
                basicAuthPassword: 'rotated',
            })
            expect(result.basicAuthPassword).toBeNull()
            expect(result.hasBasicAuthPassword).toBe(true)
        })
    })

    // ========================================
    // notification config — the Slack webhook is write-only
    // ========================================

    describe('notification config', () => {
        const slack = 'https://hooks.slack.com/services/T000/B000/abcdSECRET'

        const projectWithNotifications = {
            ...mockProject,
            settings: {
                enableSlackNotifications: true,
                slackWebhookUrl: slack,
                enableEmailNotifications: true,
                emailRecipients: ['ops@example.com'],
                notifyOnDeploymentFailure: true,
                notifyOnServiceDown: false,
            },
        }

        beforeEach(() => {
            repository.findById.mockReturnValue(
                Effect.succeed(projectWithNotifications)
            )
        })

        /** A read-access caller could otherwise POST to the project's Slack channel. */
        it('masks the stored Slack webhook on read and says whether one is set', async () => {
            const result = await run(
                service.getNotificationConfig('proj-1', 'user-1')
            )

            expect(result.slackWebhookConfigured).toBe(true)
            expect(result.slackWebhookUrl).toBe('https://hooks.slack.com/…CRET')
            expect(JSON.stringify(result)).not.toContain('abcdSECRET')
            // The non-secret settings still read normally.
            expect(result.enableSlackNotifications).toBe(true)
            expect(result.emailRecipients).toEqual(['ops@example.com'])
            expect(result.notifyOnServiceDown).toBe(false)
        })

        it('reports no webhook when none is stored', async () => {
            repository.findById.mockReturnValue(
                Effect.succeed({ ...mockProject, settings: {} })
            )

            const result = await run(
                service.getNotificationConfig('proj-1', 'user-1')
            )

            expect(result.slackWebhookUrl).toBeUndefined()
            expect(result.slackWebhookConfigured).toBe(false)
        })

        /** A form that loaded the masked value sends it back; storing it would break delivery. */
        it('ignores a write that repeats the masked value', async () => {
            repository.patchSettings.mockReturnValue(
                Effect.succeed(projectWithNotifications)
            )

            const result = await run(
                service.updateNotificationConfig('proj-1', 'user-1', {
                    slackWebhookUrl: 'https://hooks.slack.com/…CRET',
                    notifyOnDeploymentSuccess: true,
                })
            )

            expect(repository.patchSettings).toHaveBeenCalledWith('proj-1', {
                notifyOnDeploymentSuccess: true,
            })
            expect(result.slackWebhookUrl).toBe('https://hooks.slack.com/…CRET')
        })

        it('accepts a new webhook on write and still never echoes it', async () => {
            const rotated = 'https://hooks.slack.com/services/T111/B111/rotated'
            repository.patchSettings.mockReturnValue(
                Effect.succeed({
                    ...projectWithNotifications,
                    settings: {
                        ...projectWithNotifications.settings,
                        slackWebhookUrl: rotated,
                    },
                })
            )

            const result = await run(
                service.updateNotificationConfig('proj-1', 'user-1', {
                    slackWebhookUrl: rotated,
                })
            )

            expect(repository.patchSettings).toHaveBeenCalledWith('proj-1', {
                slackWebhookUrl: rotated,
            })
            expect(result.slackWebhookConfigured).toBe(true)
            expect(JSON.stringify(result)).not.toContain('rotated')
        })
    })

    describe('settings writes — no lost update', () => {
        /**
         * The fake is the real statement: `settings = settings || patch` on the stored row, one
         * statement per call. Two edits of DIFFERENT keys therefore both survive; the old
         * read-merge-write gave each caller a snapshot without the other's key.
         */
        const withMergingStore = (initial: Record<string, unknown>) => {
            let stored = initial
            repository.findById.mockImplementation(() =>
                Effect.succeed({ ...mockProject, settings: stored })
            )
            repository.patchSettings.mockImplementation(
                (_id: string, patch: object) => {
                    stored = { ...stored, ...patch }
                    return Effect.succeed({
                        ...mockProject,
                        settings: stored,
                    })
                }
            )
            return () => stored
        }

        it('keeps both keys when two config edits run concurrently', async () => {
            const read = withMergingStore({ autoDeployEnabled: true })

            await Promise.all([
                run(
                    service.updateGeneralConfig('proj-1', 'user-1', {
                        defaultBranch: 'trunk',
                    })
                ),
                run(
                    service.updateDeploymentConfig('proj-1', 'user-1', {
                        autoCleanupDays: 7,
                    })
                ),
            ])

            expect(read()).toMatchObject({
                autoDeployEnabled: true,
                defaultBranch: 'trunk',
                autoCleanupDays: 7,
            })
        })

        it('patches the whole settings object, never a copy it read first', async () => {
            withMergingStore({})

            await run(
                service.updateResourceConfig('proj-1', 'user-1', {
                    defaultCpuLimit: '2',
                })
            )

            expect(repository.patchSettings).toHaveBeenCalledWith('proj-1', {
                defaultCpuLimit: '2',
            })
            expect(repository.update).not.toHaveBeenCalled()
        })
    })

    /**
     * The store applies each patch to the stored row (JSONB `||`), so the fake
     * keeps state across calls; a read of a default is then visible as a no-op.
     */
    const withStoredSettings = (initial: Record<string, unknown>) => {
        let stored = initial
        // The write path proves access before it patches, so the fake row
        // has to exist and reflect what was stored.
        repository.findById.mockImplementation(() =>
            Effect.succeed({ ...mockProject, settings: stored })
        )
        repository.patchSettings.mockImplementation(
            (_id: string, patch: object) => {
                stored = { ...stored, ...patch }
                return Effect.succeed({
                    ...mockProject,
                    settings: stored,
                })
            }
        )
        return () => stored
    }

    describe('preview policy settings (PROJ-071)', () => {
        it('reports the same defaults the fleet enforces when nothing is stored', async () => {
            const stored = withStoredSettings({})

            const result = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {})
            )

            expect(result.autoCleanupDays).toBe(
                PROJECT_PREVIEW_POLICY_DEFAULTS.autoCleanupDays
            )
            expect(result.maxPreviewEnvironments).toBe(
                PROJECT_PREVIEW_POLICY_DEFAULTS.maxPreviewEnvironments
            )
            // A read of the defaults is not a write of them.
            expect(stored()).toEqual({})
        })

        it('stores exactly the values it reports, and resolution agrees with them', async () => {
            const stored = withStoredSettings({})

            const result = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {
                    autoCleanupDays: 14,
                    maxPreviewEnvironments: 3,
                })
            )

            expect(result.autoCleanupDays).toBe(14)
            expect(result.maxPreviewEnvironments).toBe(3)
            expect(stored()).toMatchObject({
                autoCleanupDays: 14,
                maxPreviewEnvironments: 3,
            })
            // The fleet reads the SAME blob through the SAME resolver.
            expect(resolvePreviewPolicy(stored())).toEqual({
                autoCleanupDays: 14,
                ttlHours: 14 * 24,
                maxPreviews: 3,
            })
        })

        /**
         * DEPLOY-106 / PROJ-073: the public-PR (fork) toggle is the setting the
         * project previews page writes. Off by default; an explicit `true` is
         * persisted, and an explicit `false` is stored as `false` rather than
         * removed — the runtime fork gate reads the same key and must see the
         * operator's choice.
         */
        it('defaults the fork-PR preview toggle off and stores it when a project opts in', async () => {
            const stored = withStoredSettings({})

            const before = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {})
            )
            expect(before.allowForkPrPreviews).toBe(false)
            expect(stored()).toEqual({})

            const enabled = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {
                    allowForkPrPreviews: true,
                })
            )
            expect(enabled.allowForkPrPreviews).toBe(true)
            expect(stored()).toMatchObject({ allowForkPrPreviews: true })

            const disabled = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {
                    allowForkPrPreviews: false,
                })
            )
            expect(disabled.allowForkPrPreviews).toBe(false)
            expect(stored()).toMatchObject({ allowForkPrPreviews: false })
        })
    })

    describe('deployment concurrency setting', () => {
        it('reports the runtime default and does not write it when nothing is stored', async () => {
            const stored = withStoredSettings({})

            const result = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {})
            )

            expect(result.maxConcurrentDeployments).toBe(
                PROJECT_DEPLOYMENT_CONCURRENCY_DEFAULTS.maxConcurrentDeployments
            )
            // A read of the default is not a write of it: the queue resolver
            // applies the same fallback when the key is absent.
            expect(stored()).toEqual({})
        })

        it('persists an explicit limit and echoes it', async () => {
            const stored = withStoredSettings({})

            const result = await run(
                service.updateDeploymentConfig('proj-1', 'user-1', {
                    maxConcurrentDeployments: 5,
                })
            )

            expect(result.maxConcurrentDeployments).toBe(5)
            expect(stored()).toEqual({ maxConcurrentDeployments: 5 })
        })
    })

    describe('streamQueryEvents', () => {
        it('should apply fluent filters and fuzzy search when provided', async () => {
            const queryBuilder = {
                whereEventName: vi.fn().mockReturnThis(),
                wherePayload: vi.fn().mockReturnThis(),
                whereFuzzy: vi.fn().mockReturnThis(),
                execute: vi.fn().mockReturnValue(EMPTY),
            }
            core.selectMany.mockReturnValue(queryBuilder)
            repository.findById.mockReturnValue(Effect.succeed(mockProject))

            const iterable = await run(
                service.streamQueryEvents(
                    {
                        projectId: 'proj-1',
                        ownerId: 'user-1',
                        eventTypes: ['projectUpdated'],
                        fuzzy: 'rename',
                        replay: false,
                        replayLimit: 20,
                    },
                    { userId: 'user-1', role: 'user' }
                )
            )

            expect(iterable).toBeDefined()
            expect(core.selectMany).toHaveBeenCalledTimes(1)
            expect(queryBuilder.whereEventName).toHaveBeenCalledTimes(1)
            // projectId + ownerId + the caller's visible-project set.
            expect(queryBuilder.wherePayload).toHaveBeenCalledTimes(3)
            expect(repository.findAccessibleProjectIds).toHaveBeenCalledWith(
                'user-1'
            )
            expect(queryBuilder.whereFuzzy).toHaveBeenCalledWith('rename')
            expect(queryBuilder.execute).toHaveBeenCalledTimes(1)
        })

        /** Selecting a foreign project is refused before the stream is built. */
        it('refuses a project the caller cannot read', async () => {
            repository.findById.mockReturnValue(Effect.succeed(mockProject))
            repository.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )

            await expect(
                run(
                    service.streamQueryEvents(
                        {
                            projectId: 'proj-1',
                            replay: false,
                            replayLimit: 20,
                        },
                        { userId: 'stranger', role: 'user' }
                    )
                )
            ).rejects.toThrow(ProjectForbidden)
            expect(core.selectMany).not.toHaveBeenCalled()
        })
    })
})
