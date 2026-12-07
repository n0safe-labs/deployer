import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectAccessService,
} from '@deployer/shared/core/modules/project/services/project-access.service'

import { ContainerTenancy } from './container-tenancy'

const container = (labels: Record<string, string> | undefined) => ({
    containers: {
        inspect: vi.fn(() =>
            Effect.succeed({
                Config: { Labels: labels },
            })
        ),
    },
})

const runWith = (
    engine: ReturnType<typeof container>,
    projectAccess: {
        assertProjectAccess: ReturnType<typeof vi.fn>
    },
    input: Parameters<
        InstanceType<typeof ContainerTenancy.live>['assertAccess']
    >[0]
) =>
    Effect.runPromise(
        new ContainerTenancy.live()
            .assertAccess(input)
            .pipe(
                Effect.provideService(DockerEngine, engine as never),
                Effect.provideService(
                    ProjectAccessService,
                    projectAccess as never
                ),
                Effect.provideService(ProjectAccessRepository, {} as never)
            )
    )

const user = { id: 'user-1', role: 'viewer' as const }

describe('ContainerTenancy', () => {
    it('lets a platform operator act on any container (the operator bypass)', async () => {
        const engine = container({ 'deployer.project_id': 'project-a' })
        const projectAccess = {
            assertProjectAccess: vi.fn(() => Effect.void),
        }

        await runWith(engine, projectAccess, {
            containerId: 'c1',
            actor: { id: 'op', role: 'operator' },
            level: 'write',
        })

        expect(engine.containers.inspect).not.toHaveBeenCalled()
        expect(projectAccess.assertProjectAccess).not.toHaveBeenCalled()
    })

    it('requires membership of the container project', async () => {
        const engine = container({ 'deployer.project_id': 'project-a' })
        const projectAccess = {
            assertProjectAccess: vi.fn(() => Effect.void),
        }

        await runWith(engine, projectAccess, {
            containerId: 'c1',
            actor: user,
            level: 'read',
        })

        expect(projectAccess.assertProjectAccess).toHaveBeenCalledWith(
            'project-a',
            'user-1',
            expect.arrayContaining(['member']),
            expect.any(String)
        )
    })

    it('refuses a member of another project', async () => {
        const engine = container({ 'deployer.project_id': 'project-b' })
        const projectAccess = {
            assertProjectAccess: vi.fn(() =>
                Effect.fail(
                    new ProjectAccessDenied({
                        message: 'You do not have permission',
                        projectId: 'project-b',
                    })
                )
            ),
        }

        await expect(
            runWith(engine, projectAccess, {
                containerId: 'c1',
                actor: user,
                level: 'read',
            })
        ).rejects.toMatchObject({ _tag: 'RuntimeForbidden' })
    })

    it('refuses an unlabelled container to a non-operator', async () => {
        const engine = container({})
        const projectAccess = {
            assertProjectAccess: vi.fn(() => Effect.void),
        }

        await expect(
            runWith(engine, projectAccess, {
                containerId: 'c1',
                actor: user,
                level: 'write',
            })
        ).rejects.toMatchObject({ _tag: 'RuntimeForbidden' })

        expect(projectAccess.assertProjectAccess).not.toHaveBeenCalled()
    })

    it('leaves a container this node does not hold to the mesh path', async () => {
        const engine = {
            containers: {
                inspect: vi.fn(() =>
                    Effect.fail({
                        _tag: 'DockerNotFound',
                        resource: 'container',
                    })
                ),
            },
        }
        const projectAccess = {
            assertProjectAccess: vi.fn(() => Effect.void),
        }

        await runWith(engine as never, projectAccess, {
            containerId: 'remote',
            actor: user,
            level: 'read',
        })

        expect(projectAccess.assertProjectAccess).not.toHaveBeenCalled()
    })
})
