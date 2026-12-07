import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

import { ProjectConflict } from '../domain/project.errors'
import { EnvironmentVariableStore } from '../repositories/environment-variable.repository'
import { ProjectStore } from '../repositories/project.repository'
import { VariableGroupStore } from '../repositories/variable-group.repository'

import { EnvironmentVariableServiceImpl } from './environment-variable.service'

import type {
    EnvironmentVariableRecord,
    EnvironmentVariableWrite,
} from '../repositories/environment-variable.repository'

type Fn = ReturnType<typeof vi.fn>
type Fakes<T> = { [K in keyof T]: Fn }

const project = { id: 'proj-1', ownerId: 'user-1', settings: null }

function row(
    overrides: Partial<EnvironmentVariableRecord> &
        Pick<EnvironmentVariableRecord, 'key'>
): EnvironmentVariableRecord {
    return {
        id: `row-${overrides.key}`,
        serviceId: null,
        value: '',
        isSecret: false,
        previewValue: null,
        isPreview: false,
        description: null,
        ...overrides,
    }
}

describe('EnvironmentVariableService preview scope (PROJ-034)', () => {
    let service: EnvironmentVariableServiceImpl
    let variables: Fakes<typeof EnvironmentVariableStore.live>
    let projects: Fakes<typeof ProjectStore.live>
    let groups: Fakes<typeof VariableGroupStore.live>

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | EnvironmentVariableStore
            | ProjectStore
            | VariableGroupStore
            | DatabasePort
            | ProjectDb
        >
    ) =>
        Effect.runPromise<A, E>(
            effect.pipe(
                Effect.provideService(
                    EnvironmentVariableStore,
                    variables as unknown as typeof EnvironmentVariableStore.live
                ),
                Effect.provideService(
                    ProjectStore,
                    projects as unknown as typeof ProjectStore.live
                ),
                Effect.provideService(
                    VariableGroupStore,
                    groups as unknown as typeof VariableGroupStore.live
                ),
                // Named only by the shapes' types; the stores are faked here.
                Effect.provideService(DatabasePort, { db: {} as never }),
                Effect.provideService(ProjectDb, {} as never)
            )
        )

    const written = (): EnvironmentVariableWrite[] =>
        variables.replaceForEnvironment.mock.calls[0]?.[1] ?? []

    beforeEach(() => {
        variables = {
            findByEnvironment: vi.fn(() => Effect.succeed([])),
            findById: vi.fn(() => Effect.succeed(null)),
            create: vi.fn(() => Effect.succeed(null)),
            update: vi.fn(() => Effect.succeed(null)),
            delete: vi.fn(() => Effect.void),
            replaceForEnvironment: vi.fn(() => Effect.succeed([])),
            findService: vi.fn(() => Effect.succeed(null)),
            findDependencyEdges: vi.fn(() => Effect.succeed([])),
        } as unknown as Fakes<typeof EnvironmentVariableStore.live>
        // The service reads the scope in its per-row write path; the fixture's
        // rows are the same set the read tests prime.
        variables.findByScope = variables.findByEnvironment
        projects = {
            findById: vi.fn(() => Effect.succeed(project)),
            findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
            findEnvironmentById: vi.fn(() =>
                Effect.succeed({ id: 'env-1', projectId: 'proj-1' })
            ),
            findEnvironmentsByProject: vi.fn(() => Effect.succeed([])),
            findServiceEnvironmentLinksByProject: vi.fn(() =>
                Effect.succeed([])
            ),
        } as unknown as Fakes<typeof ProjectStore.live>
        groups = {
            findAttachedForTarget: vi.fn(() => Effect.succeed([])),
        } as unknown as Fakes<typeof VariableGroupStore.live>
        service = new EnvironmentVariableServiceImpl()
    })

    it('keeps a stored preview override when the client sends null (a secret is never returned)', async () => {
        variables.findByEnvironment.mockReturnValue(
            Effect.succeed([
                row({
                    key: 'DATABASE_URL',
                    value: 'postgres://prod',
                    isSecret: true,
                    previewValue: 'postgres://preview',
                }),
            ])
        )

        await run(
            service.replace('proj-1', 'env-1', 'user-1', {
                variables: [
                    {
                        key: 'DATABASE_URL',
                        value: null,
                        isSecret: true,
                        previewValue: null,
                        isPreview: false,
                    },
                ],
            })
        )

        expect(written()).toEqual([
            expect.objectContaining({
                key: 'DATABASE_URL',
                value: 'postgres://prod',
                previewValue: 'postgres://preview',
            }),
        ])
    })

    it('removes the override on an empty preview value and stores a new one otherwise', async () => {
        await run(
            service.replace('proj-1', 'env-1', 'user-1', {
                variables: [
                    {
                        key: 'OLD',
                        value: 'x',
                        isSecret: false,
                        previewValue: '',
                        isPreview: false,
                    },
                    {
                        key: 'NEW',
                        value: 'y',
                        isSecret: false,
                        previewValue: 'y-preview',
                        isPreview: true,
                    },
                ],
            })
        )

        const [removed, created] = written()
        expect(removed?.previewValue).toBeNull()
        expect(created).toMatchObject({
            previewValue: 'y-preview',
            isPreview: true,
        })
    })

    it('never returns a secret preview value from the read model', async () => {
        variables.findByEnvironment.mockReturnValue(
            Effect.succeed([
                row({
                    key: 'DATABASE_URL',
                    value: 'postgres://prod',
                    isSecret: true,
                    previewValue: 'postgres://preview',
                }),
            ])
        )

        const result = await run(service.list('proj-1', 'env-1', 'user-1'))
        const entry = result.variables[0]
        expect(entry).toMatchObject({
            key: 'DATABASE_URL',
            value: null,
            previewValue: null,
            hasPreviewValue: true,
        })
        expect(JSON.stringify(result)).not.toContain('postgres://preview')
    })

    it('applies the preview override only to the preview environment', async () => {
        projects.findEnvironmentsByProject.mockReturnValue(
            Effect.succeed([
                {
                    id: 'env-stable',
                    name: 'production',
                    kind: 'stable',
                    isActive: true,
                },
                {
                    id: 'env-preview',
                    name: 'preview',
                    kind: 'preview',
                    isActive: true,
                },
            ])
        )
        variables.findService.mockReturnValue(
            Effect.succeed({
                id: 'svc-1',
                name: 'web',
                projectId: 'proj-1',
                port: null,
                customDomains: [],
                environmentVariables: null,
                secretEnvironmentVariables: null,
            })
        )
        const shared = row({
            id: 'row-db',
            key: 'DATABASE_URL',
            value: 'postgres://prod',
            previewValue: 'postgres://preview',
        })
        const previewOnly = row({
            id: 'row-flag',
            key: 'PREVIEW_FLAG',
            value: 'on',
            isPreview: true,
        })
        variables.findByEnvironment.mockImplementation(
            (environmentId: string) =>
                Effect.succeed(
                    environmentId === 'env-preview'
                        ? [shared, previewOnly]
                        : [shared]
                )
        )

        const result = await run(
            service.resolveForService('proj-1', 'svc-1', 'user-1', [])
        )
        const stable = result.environments.find(
            (env) => env.environmentId === 'env-stable'
        )
        const preview = result.environments.find(
            (env) => env.environmentId === 'env-preview'
        )

        expect(
            stable?.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({ source: 'environment', value: 'postgres://prod' })
        expect(
            stable?.entries.some((entry) => entry.key === 'PREVIEW_FLAG')
        ).toBe(false)

        expect(
            preview?.entries.find((entry) => entry.key === 'DATABASE_URL')
        ).toMatchObject({ source: 'preview', value: 'postgres://preview' })
        expect(
            preview?.entries.find((entry) => entry.key === 'PREVIEW_FLAG')
        ).toMatchObject({ source: 'preview', value: 'on' })
        expect(preview?.layers).toContain('preview')
        expect(stable?.layers).not.toContain('preview')
    })

    // ── one row at a time (the editor's unit of change) ───────────────────

    describe('per-row writes', () => {
        it('refuses a create whose key already exists in the environment', async () => {
            variables.findByEnvironment.mockReturnValue(
                Effect.succeed([row({ key: 'DATABASE_URL', value: 'x' })])
            )

            await expect(
                run(
                    service.create('proj-1', 'env-1', 'user-1', {
                        key: 'DATABASE_URL',
                        value: 'y',
                        isSecret: false,
                    })
                )
            ).rejects.toThrow(ProjectConflict)
            expect(variables.create).not.toHaveBeenCalled()
        })

        it("refuses a rename onto another row's key instead of last-wins", async () => {
            variables.findById.mockReturnValue(
                Effect.succeed(row({ key: 'OLD', value: 'x' }))
            )
            variables.findByEnvironment.mockReturnValue(
                Effect.succeed([
                    row({ key: 'OLD', value: 'x' }),
                    row({ key: 'TAKEN', value: 'y' }),
                ])
            )

            await expect(
                run(
                    service.update('proj-1', 'env-1', 'user-1', 'row-OLD', {
                        key: 'TAKEN',
                    })
                )
            ).rejects.toThrow(ProjectConflict)
            expect(variables.update).not.toHaveBeenCalled()
        })

        it('keeps the stored value when the patch omits `value`', async () => {
            const current = row({
                key: 'TOKEN',
                value: 'tok_live',
                isSecret: true,
            })
            variables.findById.mockReturnValue(Effect.succeed(current))
            variables.update.mockReturnValue(
                Effect.succeed({ ...current, key: 'TOKEN_NEW' })
            )

            const result = await run(
                service.update('proj-1', 'env-1', 'user-1', current.id, {
                    key: 'TOKEN_NEW',
                })
            )

            expect(variables.update).toHaveBeenCalledWith(
                'env-1',
                current.id,
                expect.objectContaining({ value: undefined })
            )
            expect(result).toMatchObject({
                id: current.id,
                key: 'TOKEN_NEW',
                value: null,
                isSecret: true,
            })
        })
    })
})
