import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { ProjectAccessRepositoryShape } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    type ProjectAccessShape,
} from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    DEV_SESSION_READ_ROLES,
    DEV_SESSION_WRITE_ROLES,
    ProjectAccessDevSessionAccess,
} from './dev-sessions.access'
import { DevSessionRefused } from './dev-sessions.errors'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = 'project-1'
const ACTOR = 'user-1'

function makeAccess(
    options: {
        readonly projectId?: string | null
        readonly assertProjectAccess?: ProjectAccessShape['assertProjectAccess']
    } = {}
) {
    const getServiceProjectId = vi.fn(() =>
        Promise.resolve(
            options.projectId === undefined ? PROJECT_ID : options.projectId
        )
    )
    const assertProjectAccess =
        options.assertProjectAccess ??
        vi.fn(() =>
            Effect.succeed({
                id: PROJECT_ID,
                ownerId: 'owner-1',
                archivedAt: null,
            })
        )
    const projectAccess = {
        assertProjectAccess,
    } as unknown as ProjectAccessShape
    const projectAccessRepository: ProjectAccessRepositoryShape = {
        findProjectById: vi.fn(() =>
            Effect.succeed({
                id: PROJECT_ID,
                ownerId: 'owner-1',
                archivedAt: null,
            })
        ),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
    }
    const access = new ProjectAccessDevSessionAccess(
        { getServiceProjectId },
        projectAccess,
        projectAccessRepository
    )
    return { access, getServiceProjectId, assertProjectAccess }
}

describe('ProjectAccessDevSessionAccess', () => {
    it('forwards the schedules read roles (member included) with projectId and actor', async () => {
        const { access, getServiceProjectId, assertProjectAccess } =
            makeAccess()

        await Effect.runPromise(access.assertAccess(SERVICE_ID, ACTOR, 'read'))

        expect(getServiceProjectId).toHaveBeenCalledWith(SERVICE_ID)
        expect(assertProjectAccess).toHaveBeenCalledWith(PROJECT_ID, ACTOR, [
            'owner',
            'maintainer',
            'deployer',
            'member',
        ])
        expect([...DEV_SESSION_READ_ROLES]).toEqual([
            'owner',
            'maintainer',
            'deployer',
            'member',
        ])
    })

    it('forwards the schedules write roles (member excluded)', async () => {
        const { access, assertProjectAccess } = makeAccess()

        await Effect.runPromise(access.assertAccess(SERVICE_ID, ACTOR, 'write'))

        expect(assertProjectAccess).toHaveBeenCalledWith(PROJECT_ID, ACTOR, [
            'owner',
            'maintainer',
            'deployer',
        ])
        expect([...DEV_SESSION_WRITE_ROLES]).toEqual([
            'owner',
            'maintainer',
            'deployer',
        ])
    })

    it('refuses service_not_found for an unknown service without calling the access service', async () => {
        const { access, assertProjectAccess } = makeAccess({
            projectId: null,
        })

        const exit = await Effect.runPromise(
            Effect.exit(access.assertAccess(SERVICE_ID, ACTOR, 'read'))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(DevSessionRefused)
            expect((error as DevSessionRefused).code).toBe('service_not_found')
        }
        expect(assertProjectAccess).not.toHaveBeenCalled()
    })

    it("propagates the access service's own denial instead of a dev-session code", async () => {
        const denied = new ProjectAccessDenied({
            message: 'You do not have permission to perform this action',
            projectId: PROJECT_ID,
        })
        const { access } = makeAccess({
            assertProjectAccess: vi.fn(() => Effect.fail(denied)),
        })

        const exit = await Effect.runPromise(
            Effect.exit(access.assertAccess(SERVICE_ID, ACTOR, 'write'))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBe(denied)
        }
    })
})
