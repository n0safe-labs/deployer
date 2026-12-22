import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectDb } from '@project/core/database/project-db'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '../../domain/project/project.errors'
import { ProjectStore } from '../../repositories/project.repository'
import {
    VariableGroupStore,
    type VariableGroupAggregate,
} from '../../repositories/variable-group.repository'

import { VariableGroupServiceImpl } from './variable-group.service'

import type { ProjectStoreShape } from '../../repositories/project.repository'
import type { VariableGroupStoreShape } from '../../repositories/variable-group.repository'

const project = {
    id: 'proj-1',
    name: 'Test Project',
    description: null,
    baseDomain: null,
    ownerId: 'user-1',
    settings: null,
    status: 'active',
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
}

function aggregate(
    overrides: Partial<VariableGroupAggregate['group']> = {},
    attachments: VariableGroupAggregate['attachments'] = []
): VariableGroupAggregate {
    return {
        group: {
            id: 'group-1',
            projectId: 'proj-1',
            name: 'Shared',
            description: null,
            createdBy: 'user-1',
            createdAt: new Date(0),
            updatedAt: new Date(0),
            ...overrides,
        },
        variables: [],
        attachments,
    }
}

describe('VariableGroupService', () => {
    let service: VariableGroupServiceImpl
    let projectStore: Record<string, ReturnType<typeof vi.fn>>
    let groupStore: Record<string, ReturnType<typeof vi.fn>>

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            ProjectStore | VariableGroupStore | ProjectDb | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ProjectStore,
                    projectStore as unknown as ProjectStoreShape
                ),
                Effect.provideService(
                    VariableGroupStore,
                    groupStore as unknown as VariableGroupStoreShape
                ),
                // The stores are faked; the requirement is only in the type.
                Effect.provideService(ProjectDb, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )

    /** Run and keep the domain error instead of throwing a fiber failure. */
    const runFailure = async <A, E>(
        effect: Effect.Effect<
            A,
            E,
            ProjectStore | VariableGroupStore | ProjectDb | DatabasePort
        >
    ) => {
        const exit = await run(Effect.exit(effect))
        return Exit.isFailure(exit)
            ? ({
                  _tag: 'Left' as const,
                  left: Cause.squash(exit.cause),
              } as const)
            : ({ _tag: 'Right' as const, right: exit.value } as const)
    }

    async function expectFailure<A, E>(
        effect: Effect.Effect<
            A,
            E,
            ProjectStore | VariableGroupStore | ProjectDb | DatabasePort
        >
    ): Promise<unknown> {
        const result = await runFailure(effect)
        if (result._tag !== 'Left') throw new Error('expected a failure')
        return result.left
    }

    beforeEach(() => {
        projectStore = {
            findById: vi.fn(() => Effect.succeed(project)),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
            findServiceProjectId: vi.fn(() => Effect.succeed('proj-1')),
            findEnvironmentById: vi.fn(() =>
                Effect.succeed({ id: 'env-1', projectId: 'proj-1' })
            ),
        }
        groupStore = {
            listVisible: vi.fn(() => Effect.succeed([])),
            findById: vi.fn(() => Effect.succeed(aggregate())),
            create: vi.fn(() => Effect.succeed(null)),
            update: vi.fn(() => Effect.succeed(null)),
            delete: vi.fn(() => Effect.succeed(null)),
            attach: vi.fn(() => Effect.succeed(null)),
            detach: vi.fn(() => Effect.succeed(false)),
        }
        service = new VariableGroupServiceImpl()
    })

    describe('deletion safety', () => {
        it('refuses to delete a group that is still attached', async () => {
            groupStore.findById = vi.fn(() =>
                Effect.succeed(
                    aggregate({}, [
                        {
                            id: 'a-1',
                            serviceId: 'svc-1',
                            environmentId: null,
                            priority: 0,
                        },
                        {
                            id: 'a-2',
                            serviceId: null,
                            environmentId: 'env-1',
                            priority: 0,
                        },
                    ])
                )
            )
            groupStore.delete = vi.fn(() =>
                Effect.succeed({
                    deleted: false as const,
                    attachments: [
                        {
                            id: 'a-1',
                            serviceId: 'svc-1',
                            environmentId: null,
                            priority: 0,
                        },
                    ],
                })
            )

            const result = await runFailure(
                service.delete('proj-1', 'user-1', 'group-1', {})
            )
            expect(result._tag).toBe('Left')
            const error = result._tag === 'Left' ? result.left : null
            expect(error).toBeInstanceOf(ProjectInvalid)
            expect((error as ProjectInvalid).publicMessage()).toContain(
                'detach it first'
            )
            expect(groupStore.delete).toHaveBeenCalledWith(
                'group-1',
                'proj-1',
                false
            )
        })

        it('deletes with detach=true and reports the affected targets', async () => {
            groupStore.delete = vi.fn(() =>
                Effect.succeed({
                    deleted: true as const,
                    detachedServiceIds: ['svc-1'],
                    detachedEnvironmentIds: ['env-1'],
                })
            )

            const result = await run(
                service.delete('proj-1', 'user-1', 'group-1', {
                    detach: true,
                })
            )

            expect(result.detachedServiceIds).toEqual(['svc-1'])
            expect(result.detachedEnvironmentIds).toEqual(['env-1'])
            expect(groupStore.delete).toHaveBeenCalledWith(
                'group-1',
                'proj-1',
                true
            )
        })

        it('deletes an unattached group', async () => {
            groupStore.delete = vi.fn(() =>
                Effect.succeed({
                    deleted: true as const,
                    detachedServiceIds: [],
                    detachedEnvironmentIds: [],
                })
            )
            const result = await run(
                service.delete('proj-1', 'user-1', 'group-1', {})
            )
            expect(result.success).toBe(true)
        })

        it('404s a foreign group instead of leaking its existence', async () => {
            groupStore.findById = vi.fn(() =>
                Effect.succeed(aggregate({ projectId: 'proj-other' }))
            )
            expect(
                await expectFailure(
                    service.delete('proj-1', 'user-1', 'group-1', {})
                )
            ).toBeInstanceOf(ResourceNotFound)
            expect(groupStore.delete).not.toHaveBeenCalled()
        })
    })

    describe('attach', () => {
        it('refuses a service from another project', async () => {
            projectStore.findServiceProjectId = vi.fn(() =>
                Effect.succeed('proj-other')
            )
            expect(
                await expectFailure(
                    service.attach('proj-1', 'user-1', 'group-1', {
                        serviceId: 'svc-foreign',
                        priority: 0,
                    })
                )
            ).toBeInstanceOf(ResourceNotFound)
            expect(groupStore.attach).not.toHaveBeenCalled()
        })

        it('refuses a duplicate attachment', async () => {
            groupStore.findById = vi.fn(() =>
                Effect.succeed(
                    aggregate({}, [
                        {
                            id: 'a-1',
                            serviceId: 'svc-1',
                            environmentId: null,
                            priority: 0,
                        },
                    ])
                )
            )
            expect(
                await expectFailure(
                    service.attach('proj-1', 'user-1', 'group-1', {
                        serviceId: 'svc-1',
                        priority: 0,
                    })
                )
            ).toBeInstanceOf(ProjectConflict)
        })

        it('attaches an environment of the same project', async () => {
            groupStore.attach = vi.fn(() =>
                Effect.succeed({
                    id: 'a-1',
                    serviceId: null,
                    environmentId: 'env-1',
                    priority: 5,
                })
            )
            const attachment = await run(
                service.attach('proj-1', 'user-1', 'group-1', {
                    environmentId: 'env-1',
                    priority: 5,
                })
            )
            expect(attachment.environmentId).toBe('env-1')
        })
    })

    describe('secret write policy', () => {
        it('keeps the stored value of a secret sent as null', async () => {
            groupStore.findById = vi.fn(() =>
                Effect.succeed({
                    ...aggregate(),
                    variables: [
                        {
                            id: 'v-1',
                            key: 'TOKEN',
                            value: 'stored-value',
                            isSecret: true,
                            description: null,
                        },
                    ],
                })
            )
            groupStore.update = vi.fn(() => Effect.succeed(aggregate()))
            await run(
                service.update('proj-1', 'user-1', 'group-1', {
                    variables: [{ key: 'TOKEN', value: null, isSecret: true }],
                })
            )
            expect(groupStore.update).toHaveBeenCalledWith(
                'group-1',
                'proj-1',
                expect.objectContaining({
                    variables: [
                        expect.objectContaining({
                            key: 'TOKEN',
                            value: 'stored-value',
                        }),
                    ],
                })
            )
        })

        it('refuses a new secret with no value', async () => {
            groupStore.findById = vi.fn(() => Effect.succeed(aggregate()))
            expect(
                await expectFailure(
                    service.update('proj-1', 'user-1', 'group-1', {
                        variables: [
                            { key: 'NEW_TOKEN', value: null, isSecret: true },
                        ],
                    })
                )
            ).toBeInstanceOf(ProjectInvalid)
            expect(groupStore.update).not.toHaveBeenCalled()
        })

        it('refuses duplicate keys', async () => {
            expect(
                await expectFailure(
                    service.create('proj-1', 'user-1', {
                        name: 'Dup',
                        variables: [
                            { key: 'A', value: '1', isSecret: false },
                            { key: 'A', value: '2', isSecret: false },
                        ],
                    })
                )
            ).toBeInstanceOf(ProjectInvalid)
        })

        it('refuses to edit a platform-global group', async () => {
            groupStore.findById = vi.fn(() =>
                Effect.succeed(aggregate({ projectId: null }))
            )
            expect(
                await expectFailure(
                    service.update('proj-1', 'user-1', 'group-1', {
                        name: 'renamed',
                    })
                )
            ).toBeInstanceOf(ProjectInvalid)
        })
    })
})
