import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { organizationMember } from '@deployer/nest-schema/global/identity/index'
import { services } from '@deployer/nest-schema/global/project/deployment'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectAccessService,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import {
    DEFAULT_ORGANIZATION_ID,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { RuntimeDatabasePort } from '../../../../../core/database/runtime-db'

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

/**
 * The two reads the tenant gate makes: the service's organization, then the
 * actor's membership row. Tables are compared by identity, as Drizzle hands
 * them to `.from()`.
 */
const databaseOf = (input: {
    serviceOrganizationId?: string | null
    member?: boolean
}) => ({
    db: {
        select: () => ({
            from: (table: unknown) => ({
                where: () => ({
                    limit: () =>
                        Promise.resolve(
                            table === services
                                ? input.serviceOrganizationId === null ||
                                  input.serviceOrganizationId === undefined
                                    ? []
                                    : [
                                          {
                                              organizationId:
                                                  input.serviceOrganizationId,
                                          },
                                      ]
                                : table === organizationMember
                                  ? input.member === false
                                      ? []
                                      : [{ id: 'member-1' }]
                                  : []
                        ),
                }),
            }),
        }),
    },
})

const runWith = (
    engine: ReturnType<typeof container>,
    projectAccess: {
        assertProjectAccess: ReturnType<typeof vi.fn>
    },
    input: Parameters<
        InstanceType<typeof ContainerTenancy.live>['assertAccess']
    >[0],
    database = databaseOf({})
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
                Effect.provideService(ProjectAccessRepository, {} as never),
                Effect.provideService(
                    RuntimeDatabasePort,
                    database as never
                )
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

        // The labels are read before the bypass so the tenant gate can run
        // first; the platform shortcut only skips the PROJECT role check.
        expect(engine.containers.inspect).toHaveBeenCalledTimes(1)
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

    it('refuses a service of another organization as not found', async () => {
        const engine = container({
            'deployer.service_id': 'svc-other',
            'deployer.project_id': 'project-other',
        })
        const projectAccess = { assertProjectAccess: vi.fn(() => Effect.void) }

        await expect(
            runWith(
                engine,
                projectAccess,
                { containerId: 'c1', actor: user, level: 'read' },
                databaseOf({
                    serviceOrganizationId: 'org-other',
                    member: true,
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeNotFound' })

        expect(projectAccess.assertProjectAccess).not.toHaveBeenCalled()
    })

    it('refuses a non-member of the service organization even in the same org', async () => {
        const engine = container({
            'deployer.service_id': 'svc-1',
            'deployer.project_id': 'project-a',
        })
        const projectAccess = { assertProjectAccess: vi.fn(() => Effect.void) }

        await expect(
            runWith(
                engine,
                projectAccess,
                { containerId: 'c1', actor: user, level: 'read' },
                databaseOf({
                    serviceOrganizationId: DEFAULT_ORGANIZATION_ID,
                    member: false,
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeForbidden' })

        expect(projectAccess.assertProjectAccess).not.toHaveBeenCalled()
    })

    it('allows a member of the service organization in the active tenant', async () => {
        const engine = container({
            'deployer.service_id': 'svc-1',
            'deployer.project_id': 'project-a',
        })
        const projectAccess = { assertProjectAccess: vi.fn(() => Effect.void) }

        await runWith(
            engine,
            projectAccess,
            { containerId: 'c1', actor: user, level: 'read' },
            databaseOf({
                serviceOrganizationId: DEFAULT_ORGANIZATION_ID,
                member: true,
            })
        )

        expect(projectAccess.assertProjectAccess).toHaveBeenCalledWith(
            'project-a',
            'user-1',
            expect.arrayContaining(['member']),
            expect.any(String)
        )
    })

    it('does not let a platform operator read a container of another organization', async () => {
        const engine = container({
            'deployer.service_id': 'svc-other',
            'deployer.project_id': 'project-other',
        })
        const projectAccess = { assertProjectAccess: vi.fn(() => Effect.void) }

        await runWithTenant('org-active', () =>
            expect(
                runWith(
                    engine,
                    projectAccess,
                    {
                        containerId: 'c1',
                        actor: { id: 'op', role: 'operator' },
                        level: 'read',
                    },
                    databaseOf({
                        serviceOrganizationId: 'org-other',
                        member: true,
                    })
                )
            ).rejects.toMatchObject({ _tag: 'RuntimeNotFound' })
        )

        expect(projectAccess.assertProjectAccess).not.toHaveBeenCalled()
    })
})
