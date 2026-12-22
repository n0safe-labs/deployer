import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { InMemoryDeploymentRunRepository } from '../../repositories/in-memory-deployment-run.repository'

import { DeploymentReleaseSetService } from './deployment-release-set.service'

import type { DeploymentRunRepositoryRequirements } from '../../repositories/deployment-run.repository'
import type { DeploymentServiceShape } from '../deployment/deployment.service'

const OWNER = 'user-1'
const PROJECT = 'project-1'

/** `runUnwrapped` on the app runtime; every effect here is already self-contained. */
const host = {
    runUnwrapped: (effect: Effect.Effect<unknown, unknown, unknown>) =>
        Effect.runPromise(effect as Effect.Effect<unknown>),
} as unknown as EffectHostShape

type Dependency = {
    dependsOnServiceId: string
    dependsOnServiceName: string
    dependsOnPort: number | null
    isRequired: boolean
    dependsOnProjectId: string
    targetConfig: unknown
}

const dependency = (
    dependsOnServiceId: string,
    overrides: Partial<Dependency> = {}
): Dependency => ({
    dependsOnServiceId,
    dependsOnServiceName: `name-${dependsOnServiceId}`,
    dependsOnPort: null,
    isRequired: true,
    dependsOnProjectId: PROJECT,
    targetConfig: null,
    ...overrides,
})

/** The in-memory ledger reuses the real shape, whose methods name the database tags they yield. */
const runLedger = <A, E>(
    effect: Effect.Effect<A, E, DeploymentRunRepositoryRequirements>
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
    )

/** The shaped answer of `DeploymentService.deployCascade`, with deterministic ids. */
const cascadeResult = (serviceId: string, waves: readonly string[][]) => ({
    runId: `cascade-run-${serviceId}`,
    waves: waves.map((serviceIds, index) => ({
        index,
        deployments: serviceIds.map((id) => ({
            serviceId: id,
            deploymentId: `deployment-${id}`,
        })),
    })),
})

function setup(options?: {
    readonly projects?: Record<string, string>
    readonly dependencies?: Record<string, Dependency[]>
    readonly deployCascade?: ReturnType<typeof vi.fn>
    readonly activityClient?: {
        readonly record: ReturnType<typeof vi.fn>
    }
}) {
    const repository = {
        getServiceProjectId: vi.fn((serviceId: string) =>
            Promise.resolve(options?.projects?.[serviceId] ?? PROJECT)
        ),
        getServiceDependencies: vi.fn((serviceId: string) =>
            Promise.resolve(options?.dependencies?.[serviceId] ?? [])
        ),
        findServiceName: vi.fn((serviceId: string) =>
            Promise.resolve(`name-${serviceId}`)
        ),
    }
    const runs = new InMemoryDeploymentRunRepository()
    const deployments = {
        deployCascade:
            options?.deployCascade ??
            vi.fn((input: { serviceId: string }) =>
                Effect.succeed(
                    cascadeResult(input.serviceId, [[input.serviceId]])
                )
            ),
        assertServiceWriteAccess: vi.fn(() => Effect.void),
        assertReadAccess: vi.fn(() => Effect.void),
        getDeploymentById: vi.fn(),
    }
    const service = new DeploymentReleaseSetService.live(
        deployments as unknown as DeploymentServiceShape,
        repository as never,
        runs,
        host,
        options?.activityClient as never
    )
    return { service, deployments, repository, runs }
}

describe('DeploymentReleaseSetService', () => {
    it('creates one wrapper run and reports the dependency-first waves', async () => {
        const deployCascade = vi.fn((_input: { serviceId: string }) =>
            Effect.succeed(cascadeResult('web', [['db'], ['api'], ['web']]))
        )
        const { service, runs, repository } = setup({
            dependencies: {
                web: [dependency('api')],
                api: [dependency('db')],
            },
            deployCascade,
        })

        const result = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )

        expect(
            result.waves.map((wave) => wave.members.map((m) => m.serviceId))
        ).toEqual([['db'], ['api'], ['web']])
        expect(
            result.waves
                .flatMap((wave) => wave.members)
                .filter((member) => member.requested)
                .map((member) => member.serviceId)
        ).toEqual(['web'])
        expect(
            result.waves
                .flatMap((wave) => wave.members)
                .map((member) => member.deploymentId)
        ).toEqual(['deployment-db', 'deployment-api', 'deployment-web'])
        expect(result.status).toBe('queued')
        expect(result.projectId).toBe(PROJECT)

        // One root (web), one cascade, one wrapper run.
        expect(deployCascade).toHaveBeenCalledTimes(1)
        expect(deployCascade.mock.calls[0]?.[0]).toMatchObject({
            serviceId: 'web',
            environment: 'production',
        })
        const run = await runLedger(runs.findRun(result.releaseSetId))
        expect(run?.kind).toBe('cascade')
        expect(run?.plan.releaseSet).toBe(true)
        expect(run?.rootServiceId).toBe('web')
        expect(repository.findServiceName).toHaveBeenCalledWith('db')
    })

    it('triggers one cascade per root and reports a shared dependency once', async () => {
        const deployCascade = vi.fn((input: { serviceId: string }) =>
            Effect.succeed(
                input.serviceId === 'web'
                    ? cascadeResult('web', [['db'], ['api'], ['web']])
                    : cascadeResult('admin', [['db'], ['api'], ['admin']])
            )
        )
        const { service } = setup({
            dependencies: {
                web: [dependency('api')],
                admin: [dependency('api')],
                api: [dependency('db')],
            },
            deployCascade,
        })

        const result = await Effect.runPromise(
            service.create(
                { serviceIds: ['web', 'admin'], environment: 'production' },
                OWNER,
                null
            )
        )

        expect(deployCascade).toHaveBeenCalledTimes(2)
        expect(
            result.waves.map((wave) => wave.members.map((m) => m.serviceId))
        ).toEqual([['db'], ['api'], ['admin', 'web']])
        // First cascade wins for the shared dependency.
        expect(
            result.waves
                .flatMap((wave) => wave.members)
                .find((member) => member.serviceId === 'api')?.deploymentId
        ).toBe('deployment-api')
    })

    it('refuses services from different projects', async () => {
        const { service } = setup({
            projects: { web: 'project-1', worker: 'project-2' },
        })

        await expect(
            Effect.runPromise(
                service.create(
                    {
                        serviceIds: ['web', 'worker'],
                        environment: 'production',
                    },
                    OWNER,
                    null
                )
            )
        ).rejects.toThrow(/one project/)
    })

    it('refuses a dependency that lives in another project', async () => {
        const { service } = setup({
            dependencies: {
                web: [
                    dependency('api', {
                        dependsOnProjectId: 'project-2',
                    }),
                ],
            },
        })

        await expect(
            Effect.runPromise(
                service.create(
                    { serviceIds: ['web'], environment: 'production' },
                    OWNER,
                    null
                )
            )
        ).rejects.toThrow(RuntimeInvalid)
    })

    it('answers a repeated idempotency key with the same set and one deployment', async () => {
        const deployCascade = vi.fn((input: { serviceId: string }) =>
            Effect.succeed(cascadeResult(input.serviceId, [[input.serviceId]]))
        )
        const { service, runs } = setup({ deployCascade })
        const input = {
            serviceIds: ['web'],
            environment: 'production',
            idempotencyKey: 'release-set-key-1',
        }

        const first = await Effect.runPromise(
            service.create(input, OWNER, null)
        )
        const second = await Effect.runPromise(
            service.create(input, OWNER, null)
        )

        expect(second.releaseSetId).toBe(first.releaseSetId)
        expect(deployCascade).toHaveBeenCalledTimes(1)
        expect(
            (
                await runLedger(
                    runs.listReleaseSetRuns({ limit: 100, offset: 0 })
                )
            ).length
        ).toBe(1)

        await expect(
            Effect.runPromise(
                service.create({ ...input, serviceIds: ['api'] }, OWNER, null)
            )
        ).rejects.toThrow(RuntimeInvalid)
    })

    it('computes partial when some members released and others failed', async () => {
        const { service, deployments, runs } = setup({
            dependencies: {
                web: [dependency('api')],
            },
            deployCascade: vi.fn((_input: { serviceId: string }) =>
                Effect.succeed(cascadeResult('web', [['api'], ['web']]))
            ),
        })
        const created = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )
        deployments.getDeploymentById.mockImplementation((id: string) =>
            Effect.succeed({
                id,
                status: id === 'deployment-api' ? 'success' : 'failed',
                errorMessage: id === 'deployment-api' ? null : 'boom',
            })
        )

        const read = await Effect.runPromise(
            service.get(created.releaseSetId, OWNER, null)
        )

        expect(read.status).toBe('partial')
        expect(read.finishedAt).not.toBeNull()
        expect(
            read.services.find((member) => member.serviceId === 'web')?.error
        ).toBe('boom')
        const run = await runLedger(runs.findRun(created.releaseSetId))
        expect(run?.status).toBe('failed')
        expect(run?.error).toContain('partially')
    })

    it('lists only the release sets in the requested environment, newest first', async () => {
        const { service } = setup({
            deployCascade: vi.fn((input: { serviceId: string }) =>
                Effect.succeed(
                    cascadeResult(input.serviceId, [[input.serviceId]])
                )
            ),
        })
        const production = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )
        await Effect.runPromise(
            service.create(
                { serviceIds: ['worker'], environment: 'staging' },
                OWNER,
                null
            )
        )

        const listed = await Effect.runPromise(
            service.list(
                { environment: 'production', limit: 20, offset: 0 },
                OWNER,
                null
            )
        )

        expect(listed.items).toHaveLength(1)
        expect(listed.items[0]?.releaseSetId).toBe(production.releaseSetId)
        expect(listed.items[0]?.serviceCount).toBe(1)
        expect(listed.items[0]?.environment).toBe('production')
    })

    it('lists a finished set as succeeded even when nobody opened it first', async () => {
        const { service, deployments, runs } = setup()
        const created = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )
        // No `get` before the list: the wrapper row is still 'running'.
        deployments.getDeploymentById.mockImplementation((id: string) =>
            Effect.succeed({
                id,
                status: 'success',
                errorMessage: null,
            })
        )

        const listed = await Effect.runPromise(
            service.list(
                { environment: 'production', limit: 20, offset: 0 },
                OWNER,
                null
            )
        )

        expect(listed.items[0]?.status).toBe('succeeded')
        expect(listed.items[0]?.finishedAt).not.toBeNull()
        const run = await runLedger(runs.findRun(created.releaseSetId))
        expect(run?.status).toBe('succeeded')
        expect(run?.error).toBeNull()
    })

    it('records release_created exactly once for a created set, as the system', async () => {
        const record = vi.fn((_input: Record<string, unknown>) => Effect.void)
        const { service } = setup({ activityClient: { record } })

        const result = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )

        expect(record).toHaveBeenCalledTimes(1)
        expect(record.mock.calls[0]?.[0]).toEqual({
            projectId: PROJECT,
            actorKind: 'system',
            kind: 'release_created',
            resourceKind: 'release',
            resourceId: result.releaseSetId,
            resourceLabel: 'Release set in production',
            href: `/releases/sets/${result.releaseSetId}`,
            detail: 'Release set created in production for 1 requested service(s)',
            metadata: {
                releaseSetId: result.releaseSetId,
                environment: 'production',
                serviceIds: ['web'],
                serviceCount: 1,
            },
        })
        expect(record.mock.calls[0]?.[0]).not.toHaveProperty('actorId')
    })

    it('does not record release_created again on an idempotent replay', async () => {
        const record = vi.fn((_input: Record<string, unknown>) => Effect.void)
        const { service } = setup({ activityClient: { record } })
        const input = {
            serviceIds: ['web'],
            environment: 'production',
            idempotencyKey: 'release-set-key-activity',
        }

        const first = await Effect.runPromise(
            service.create(input, OWNER, null)
        )
        const second = await Effect.runPromise(
            service.create(input, OWNER, null)
        )

        expect(second.releaseSetId).toBe(first.releaseSetId)
        expect(record).toHaveBeenCalledTimes(1)
    })

    it('records nothing when the trigger fails, and the failure still reaches the caller', async () => {
        const record = vi.fn(() => Effect.void)
        const { service } = setup({
            activityClient: { record },
            deployCascade: vi.fn(() =>
                Effect.fail(new Error('cascade refused'))
            ),
        })

        await expect(
            Effect.runPromise(
                service.create(
                    { serviceIds: ['web'], environment: 'production' },
                    OWNER,
                    null
                )
            )
        ).rejects.toThrow(/cascade refused/)
        expect(record).not.toHaveBeenCalled()
    })

    it('creates the set even when recording release_created fails', async () => {
        const record = vi.fn(() => {
            throw new Error('activity door is down')
        })
        const { service } = setup({ activityClient: { record } })

        const result = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )

        expect(result.releaseSetId).toBeTruthy()
        expect(record).toHaveBeenCalledTimes(1)
    })

    it('keeps a set listed as running when its member read fails', async () => {
        const { service, deployments, runs } = setup()
        const created = await Effect.runPromise(
            service.create(
                { serviceIds: ['web'], environment: 'production' },
                OWNER,
                null
            )
        )
        deployments.getDeploymentById.mockImplementation(() =>
            Effect.fail(new Error('member read failed'))
        )

        const listed = await Effect.runPromise(
            service.list(
                { environment: 'production', limit: 20, offset: 0 },
                OWNER,
                null
            )
        )

        expect(listed.items[0]?.status).toBe('running')
        expect(listed.items[0]?.finishedAt).toBeNull()
        const run = await runLedger(runs.findRun(created.releaseSetId))
        expect(run?.status).toBe('running')
    })
})
