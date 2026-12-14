import { Effect, Stream } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The config-history/activity import chains currently resolve through a
// parallel refactor's missing modules; both are seams this spec fakes anyway.
vi.mock('@/modules/config-history/record', async () => {
    const { Effect: Eff } = await import('effect')
    return { recordConfigRevision: () => Eff.succeed(null) }
})
vi.mock('@/modules/activity/services/activity-recorder.service', async () => {
    const { Context, Effect: Eff } = await import('effect')
    class ActivityRecorder extends Context.Service<
        ActivityRecorder,
        { record: (input: never) => ReturnType<typeof Eff.succeed> }
    >()('project/ActivityRecorder') {}
    return { ActivityRecorder }
})

import { ApprovalGuard } from '@deployer/shared/core/modules/approval/approval.guard'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'
import type { CoreEventSyncShape } from '@project/core/ports/core-event-sync.port'
import { CoreEventSync } from '@project/core/ports/core-event-sync.port'
import type { RuntimeConfigurationAccessorShape } from '@project/core/ports/runtime-configuration-accessor.port'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'

import {
    ProjectForbidden,
    ResourceNotFound,
} from '../domain/project/project.errors'
import { ProjectStore } from '../repositories/project.repository'

import {
    ProjectEventService,
    type ProjectEventServiceShape,
} from './project-event.service'
import { ProjectServiceImpl } from './project/project.service'

import type { ProjectStoreShape } from '../repositories/project.repository'

/**
 * PROJ-155 — the collaborator role matrix.
 *
 * The matrix is written out as literal expectations on purpose: the point is to
 * pin the ANSWER, not to restate `projectRules` in the test (which would pass
 * even if the rule were wrong).
 *
 * ── THE CEILING ────────────────────────────────────────────────────────────
 * Authority flows DOWN. A grant at or above the granter's own is a promotion
 * the granter was never given:
 *
 *   owner       can hand out maintainer/deployer/member, never owner
 *   maintainer  can hand out deployer/member, never maintainer/owner
 *   the rest    cannot manage membership at all
 *
 * The same ceiling applies to the ROW being modified or removed, so a
 * maintainer cannot demote or remove another maintainer. Ownership transfer is
 * a separate operation (PROJ-111, not implemented); until it exists the API
 * must refuse to move ownership rather than half-move it.
 */

const OWNER_USER = 'owner-user'
const MAINTAINER_USER = 'maintainer-user'
const DEPLOYER_USER = 'deployer-user'
const MEMBER_USER = 'member-user'
const STRANGER_USER = 'stranger-user'
const INVITEE_ID = 'invitee-user'

type ActorRole = 'owner' | 'maintainer' | 'deployer' | 'member' | 'stranger'
type GrantableRole = 'owner' | 'maintainer' | 'deployer' | 'member'

const ACTOR_ID: Record<ActorRole, string> = {
    owner: OWNER_USER,
    maintainer: MAINTAINER_USER,
    deployer: DEPLOYER_USER,
    member: MEMBER_USER,
    stranger: STRANGER_USER,
}

const MEMBERSHIP: Record<string, GrantableRole | undefined> = {
    // The collaborator row the pre-fix API could address directly; the project
    // row separately says who owns it. Both must be refused.
    [OWNER_USER]: 'owner',
    [MAINTAINER_USER]: 'maintainer',
    [DEPLOYER_USER]: 'deployer',
    [MEMBER_USER]: 'member',
}

const now = '2024-01-01T00:00:00.000Z'

const project = {
    id: 'proj-1',
    name: 'Test Project',
    description: null,
    baseDomain: null,
    ownerId: OWNER_USER,
    settings: null,
    status: 'active',
    createdAt: now,
    updatedAt: now,
}

const collaborator = (userId: string, role: GrantableRole) => ({
    id: `collab-${userId}`,
    projectId: project.id,
    userId,
    role,
    permissions: null,
    invitedBy: OWNER_USER,
    invitedAt: now,
    acceptedAt: null,
    createdAt: now,
    updatedAt: now,
})

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { [K in keyof T]: Fn }

describe('collaborator role matrix (PROJ-155)', () => {
    let service: ProjectServiceImpl
    let repository: Fakes<ProjectStoreShape>

    type Deps =
        | ProjectDb
        | ProjectStore
        | ProjectEventService
        | CoreEventSync
        | RuntimeConfigurationAccessor
        | DatabasePort
        | ApprovalGuard

    /** Run a use case against the fakes, as the module's Effect context would. */
    const run = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ProjectStore,
                    repository as unknown as ProjectStoreShape
                ),
                Effect.provideService(ProjectEventService, {
                    emitEffect: () => Effect.void,
                    subscribeEffect: () => Stream.empty,
                } as unknown as ProjectEventServiceShape),
                Effect.provideService(CoreEventSync, {
                    registerNamespaceAdapter: () => undefined,
                    selectMany: () => {
                        throw new Error('not used')
                    },
                } as unknown as CoreEventSyncShape),
                Effect.provideService(RuntimeConfigurationAccessor, {
                    resolveStrict: () => Effect.succeed({ effective: {} }),
                    projectConfigFromSettings: () => undefined,
                    serviceConfigFromRecord: () => ({}),
                } as unknown as RuntimeConfigurationAccessorShape),
                Effect.provideService(DatabasePort, { db: {} as never }),
                Effect.provideService(ProjectDb, {} as never),
                Effect.provideService(ApprovalGuard, {
                    require: () => Effect.void,
                } as unknown as ApprovalGuard['Service'])
            )
        )

    /** `true` when the operation resolved, `false` when it was refused. */
    const allowed = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        run(effect).then(
            () => true,
            () => false
        )

    beforeEach(() => {
        repository = {
            findById: vi.fn(() => Effect.succeed(project)),
            findCollaboratorByUserAndProject: vi.fn((userId: string) => {
                const role = MEMBERSHIP[userId]
                return Effect.succeed(role ? collaborator(userId, role) : null)
            }),
            findUserByEmail: vi.fn(() =>
                Effect.succeed({ id: INVITEE_ID, email: 'new@example.com' })
            ),
            findPlanForProject: vi.fn(() => Effect.succeed(null)),
            countCollaborators: vi.fn(() => Effect.succeed(0)),
            createCollaborator: vi.fn((data: { role: GrantableRole }) =>
                Effect.succeed({
                    ok: true as const,
                    collaborator: collaborator(INVITEE_ID, data.role),
                })
            ),
            // Minting a copy-link invitation is the invite write now: it
            // stores a pending row and never touches `createCollaborator`.
            findPendingInvitationByEmail: vi.fn(() => Effect.succeed(null)),
            countPendingInvitations: vi.fn(() => Effect.succeed(0)),
            createInvitation: vi.fn((data: { role: GrantableRole }) =>
                Effect.succeed({
                    id: 'inv-1',
                    projectId: project.id,
                    email: 'new@example.com',
                    role: data.role,
                    permissions: null,
                    invitedBy: OWNER_USER,
                    createdAt: now,
                    expiresAt: '2999-01-01T00:00:00.000Z',
                    status: 'pending',
                    acceptedAt: null,
                    revokedAt: null,
                })
            ),
            updateCollaborator: vi.fn(
                (_id: string, data: { role?: GrantableRole }) =>
                    Effect.succeed({
                        ...collaborator(DEPLOYER_USER, 'deployer'),
                        role: data.role ?? 'deployer',
                    })
            ),
            deleteCollaboratorByUserAndProject: vi.fn(() => Effect.void),
            findCollaboratorsByProject: vi.fn(() => Effect.succeed([])),
        } as unknown as Fakes<ProjectStoreShape>

        service = new ProjectServiceImpl()
        vi.clearAllMocks()
    })

    // ── invite ────────────────────────────────────────────────────────────

    const INVITE: [ActorRole, GrantableRole, boolean][] = [
        // The owner hands every role DOWN, never ownership itself.
        ['owner', 'maintainer', true],
        ['owner', 'deployer', true],
        ['owner', 'member', true],
        ['owner', 'owner', false],
        // A maintainer is capped below their own role.
        ['maintainer', 'maintainer', false],
        ['maintainer', 'deployer', true],
        ['maintainer', 'member', true],
        ['maintainer', 'owner', false],
        // No admin access: cannot invite at all.
        ['deployer', 'member', false],
        ['deployer', 'deployer', false],
        ['member', 'member', false],
        ['stranger', 'member', false],
    ]

    it.each(INVITE)(
        'invite: %s grants %s -> %s',
        async (actor, role, expected) => {
            const granted = await allowed(
                service.inviteCollaborator(project.id, ACTOR_ID[actor], {
                    email: 'new@example.com',
                    role,
                })
            )

            expect(granted).toBe(expected)
            expect(repository.createInvitation).toHaveBeenCalledTimes(
                expected ? 1 : 0
            )
            expect(repository.createCollaborator).not.toHaveBeenCalled()
        }
    )

    // ── update / role patch ───────────────────────────────────────────────

    const UPDATE: [
        ActorRole,
        'maintainer-user' | 'deployer-user' | 'member-user' | 'owner-user',
        GrantableRole,
        boolean,
    ][] = [
        // The owner clears the ceiling for everyone below maintainer.
        ['owner', DEPLOYER_USER, 'maintainer', true],
        ['owner', DEPLOYER_USER, 'member', true],
        // Ownership is never moved through the membership API.
        ['owner', DEPLOYER_USER, 'owner', false],
        ['owner', OWNER_USER, 'deployer', false],
        // A maintainer grants DOWN, and cannot touch an equal role.
        ['maintainer', DEPLOYER_USER, 'member', true],
        ['maintainer', DEPLOYER_USER, 'maintainer', false],
        ['maintainer', MAINTAINER_USER, 'member', false],
        // No admin access.
        ['deployer', MEMBER_USER, 'member', false],
        ['member', MEMBER_USER, 'member', false],
        ['stranger', MEMBER_USER, 'member', false],
    ]

    it.each(UPDATE)(
        'update: %s patches %s to %s -> %s',
        async (actor, target, role, expected) => {
            const granted = await allowed(
                service.updateCollaborator(
                    project.id,
                    ACTOR_ID[actor],
                    target,
                    {
                        role,
                    }
                )
            )

            expect(granted).toBe(expected)
            expect(repository.updateCollaborator).toHaveBeenCalledTimes(
                expected ? 1 : 0
            )
        }
    )

    // ── remove ────────────────────────────────────────────────────────────

    const REMOVE: [ActorRole, string, boolean][] = [
        ['owner', MAINTAINER_USER, true],
        ['owner', DEPLOYER_USER, true],
        ['owner', MEMBER_USER, true],
        ['owner', OWNER_USER, false],
        ['maintainer', DEPLOYER_USER, true],
        ['maintainer', MEMBER_USER, true],
        // Equal rank: a maintainer cannot remove another maintainer.
        ['maintainer', MAINTAINER_USER, false],
        ['maintainer', OWNER_USER, false],
        ['deployer', MEMBER_USER, false],
        ['member', DEPLOYER_USER, false],
        ['stranger', MEMBER_USER, false],
    ]

    it.each(REMOVE)(
        'remove: %s removes %s -> %s',
        async (actor, target, expected) => {
            const granted = await allowed(
                service.removeCollaborator(project.id, ACTOR_ID[actor], target)
            )

            expect(granted).toBe(expected)
            expect(
                repository.deleteCollaboratorByUserAndProject
            ).toHaveBeenCalledTimes(expected ? 1 : 0)
        }
    )

    // ── ownership transfer ────────────────────────────────────────────────

    describe('ownership transfer is not grantable through the membership API', () => {
        it('refuses to promote anybody to owner (even from the owner)', async () => {
            await expect(
                run(
                    service.updateCollaborator(
                        project.id,
                        OWNER_USER,
                        DEPLOYER_USER,
                        { role: 'owner' }
                    )
                )
            ).rejects.toBeInstanceOf(ProjectForbidden)
            expect(repository.updateCollaborator).not.toHaveBeenCalled()
        })

        it('refuses to demote the owner row', async () => {
            await expect(
                run(
                    service.updateCollaborator(
                        project.id,
                        OWNER_USER,
                        OWNER_USER,
                        {
                            role: 'deployer',
                        }
                    )
                )
            ).rejects.toBeInstanceOf(ProjectForbidden)
            expect(repository.updateCollaborator).not.toHaveBeenCalled()
        })

        it('refuses to remove the owner row', async () => {
            await expect(
                run(
                    service.removeCollaborator(
                        project.id,
                        OWNER_USER,
                        OWNER_USER
                    )
                )
            ).rejects.toBeInstanceOf(ProjectForbidden)
            expect(
                repository.deleteCollaboratorByUserAndProject
            ).not.toHaveBeenCalled()
        })
    })

    // ── unknown target ────────────────────────────────────────────────────

    it('reports a missing collaborator as not-found, not as a role failure', async () => {
        await expect(
            run(
                service.updateCollaborator(project.id, OWNER_USER, 'nobody', {
                    role: 'member',
                })
            )
        ).rejects.toBeInstanceOf(ResourceNotFound)
    })
})
