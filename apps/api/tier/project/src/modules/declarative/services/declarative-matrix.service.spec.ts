import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { MatrixRowInput } from '@deployer/project-contracts/modules/declarative/index'

import { ProjectConflict } from '@/modules/project/domain/project/project.errors'
import { EnvironmentVariableStore } from '@/modules/project/repositories/environment-variable.repository'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { EnvironmentPaused } from '../domain/declarative.errors'
import { EnvironmentMatrixRepository } from '../repositories/environment-matrix.repository'
import { SecretReferenceRepository } from '../repositories/secret-reference.repository'

import { DeclarativeMatrixServiceImpl } from './declarative-matrix.service'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT_ID = '22222222-2222-4222-8222-222222222222'
const VARIABLE_ID = '33333333-3333-4333-8333-333333333333'
const ACTOR = { userId: 'user-1', role: 'admin' }

const environment = (isActive: boolean) => ({
    id: ENVIRONMENT_ID,
    projectId: PROJECT_ID,
    name: 'production',
    kind: 'stable' as const,
    isActive,
})

const rows: MatrixRowInput[] = [
    {
        key: 'APP_MODE',
        scope: 'runtime',
        required: true,
        valueType: 'string',
        allowedValues: [],
        secretRef: null,
        value: 'test-value',
        isSecret: false,
        description: null,
    },
    {
        key: 'API_KEY',
        scope: 'runtime',
        required: false,
        valueType: 'string',
        allowedValues: [],
        secretRef: 'secret://api-key',
        value: null,
        isSecret: true,
        description: null,
    },
    {
        key: 'INLINE_SECRET',
        scope: 'runtime',
        required: false,
        valueType: 'string',
        allowedValues: [],
        secretRef: null,
        // Fake in-memory stand-in for a sealed-store write; never printed.
        value: 'test-secret-value',
        isSecret: true,
        description: null,
    },
]

describe('DeclarativeMatrixService', () => {
    let service: DeclarativeMatrixServiceImpl
    let projects: { findEnvironmentsByProject: ReturnType<typeof vi.fn> }
    let matrix: { replaceEnvironmentRows: ReturnType<typeof vi.fn> }
    let variables: {
        findByEnvironment: ReturnType<typeof vi.fn>
        findByScope: ReturnType<typeof vi.fn>
        findById: ReturnType<typeof vi.fn>
        create: ReturnType<typeof vi.fn>
        update: ReturnType<typeof vi.fn>
    }

    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | ProjectStore
            | EnvironmentMatrixRepository
            | EnvironmentVariableStore
            | SecretReferenceRepository
            | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    ProjectStore,
                    projects as unknown as typeof ProjectStore.live
                ),
                Effect.provideService(
                    EnvironmentMatrixRepository,
                    matrix as unknown as typeof EnvironmentMatrixRepository.live
                ),
                Effect.provideService(
                    EnvironmentVariableStore,
                    variables as unknown as typeof EnvironmentVariableStore.live
                ),
                Effect.provideService(SecretReferenceRepository, {
                    listByProject: vi.fn(() =>
                        Effect.succeed([
                            {
                                id: '44444444-4444-4444-8444-444444444444',
                                projectId: PROJECT_ID,
                                environmentId: ENVIRONMENT_ID,
                                variableId: VARIABLE_ID,
                                name: 'api-key',
                                description: null,
                                createdAt: '2024-01-01T00:00:00.000Z',
                            },
                        ])
                    ),
                } as unknown as typeof SecretReferenceRepository.live),
                // Named only by the repositories' shapes; the stores are faked here.
                Effect.provideService(DatabasePort, {
                    db: {
                        transaction: (
                            cb: (
                                tx: never
                            ) => Effect.Effect<unknown, unknown, unknown>
                        ) => cb({} as never),
                    } as never,
                })
            )
        )

    beforeEach(() => {
        projects = {
            findEnvironmentsByProject: vi.fn(() =>
                Effect.succeed([environment(true)])
            ),
        }
        matrix = {
            listByProject: vi.fn(() => Effect.succeed([])),
            replaceEnvironmentRows: vi.fn(() => Effect.void),
        } as unknown as typeof matrix
        variables = {
            findByEnvironment: vi.fn(() => Effect.succeed([])),
            findByScope: vi.fn(() => Effect.succeed([])),
            findById: vi.fn(() =>
                Effect.succeed({
                    id: VARIABLE_ID,
                    key: 'API_KEY',
                    value: 'test-secret-value',
                    isSecret: true,
                })
            ),
            create: vi.fn((_environmentId: string, variable: { key: string }) =>
                Effect.succeed({ id: VARIABLE_ID, ...variable })
            ),
            update: vi.fn(() => Effect.succeed({ id: VARIABLE_ID })),
        }
        service = new DeclarativeMatrixServiceImpl()
    })

    it('previews without writes and never echoes a secret value', async () => {
        const preview = await run(
            service.preview(PROJECT_ID, {
                environmentId: ENVIRONMENT_ID,
                rows,
            })
        )

        expect(preview.changes).toHaveLength(3)
        expect(JSON.stringify(preview)).not.toContain('test-secret-value')
        expect(matrix.replaceEnvironmentRows).not.toHaveBeenCalled()
        expect(variables.create).not.toHaveBeenCalled()
    })

    it('refuses a stale expectedHash before writing anything', async () => {
        await expect(
            run(
                service.save(PROJECT_ID, ACTOR, {
                    environmentId: ENVIRONMENT_ID,
                    rows,
                    expectedHash: 'stale-hash',
                })
            )
        ).rejects.toBeInstanceOf(ProjectConflict)

        expect(matrix.replaceEnvironmentRows).not.toHaveBeenCalled()
        expect(variables.create).not.toHaveBeenCalled()
    })

    it('saves when expectedHash matches the preview, writing rows and sealed values only', async () => {
        const preview = await run(
            service.preview(PROJECT_ID, {
                environmentId: ENVIRONMENT_ID,
                rows,
            })
        )
        const saved = await run(
            service.save(PROJECT_ID, ACTOR, {
                environmentId: ENVIRONMENT_ID,
                rows,
                expectedHash: preview.hash,
            })
        )

        expect(saved.hash).toBe(preview.hash)
        expect(JSON.stringify(saved)).not.toContain('test-secret-value')
        expect(matrix.replaceEnvironmentRows).toHaveBeenCalledTimes(1)
        // Plaintext values go to the sealed store only (masked in the result).
        expect(variables.create).toHaveBeenCalledTimes(2)
        const writtenKeys = variables.create.mock.calls.map(
            (call) => (call[1] as { key: string }).key
        )
        expect(writtenKeys).toEqual(['APP_MODE', 'INLINE_SECRET'])
    })

    it('refuses to save into a paused environment with environment_paused', async () => {
        projects.findEnvironmentsByProject.mockReturnValue(
            Effect.succeed([environment(false)])
        )

        const preview = await run(
            service.preview(PROJECT_ID, {
                environmentId: ENVIRONMENT_ID,
                rows,
            })
        )
        const failure = await run(
            service.save(PROJECT_ID, ACTOR, {
                environmentId: ENVIRONMENT_ID,
                rows,
                expectedHash: preview.hash,
            })
        ).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(EnvironmentPaused)
        expect(
            (failure as InstanceType<typeof EnvironmentPaused>).publicData()
        ).toMatchObject({ code: 'environment_paused' })
        expect(matrix.replaceEnvironmentRows).not.toHaveBeenCalled()
    })
})
