import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    NodeConfigRepositoryShape,
    NodeConfigRow,
} from '@deployer/node-state'
import type { DeployedReleaseRow } from '@deployer/schema/local'

import type { NodeConfigBackfillOutcome } from '../node-config-backfill/node-config-backfill.service'
import {
    ServiceReleaseError,
    type ServiceDatabaseProvisionerShape,
} from '../service-release/service-database'

import {
    SetupCompletionService,
    SetupStateNotPersisted,
} from './setup-completion.service'

import type {
    SaveDeployedReleaseInput,
    UpgradeRepository,
} from '../upgrade/upgrade.repository'

const row = {
    id: 'row-id',
    nodeId: 'node-1',
    strategy: 'local',
    setupState: 'not_started',
    databaseUrl: null,
    databaseProvisioning: 'local',
    meshUrlsSnapshot: [],
} as unknown as NodeConfigRow

const existingRelease = {
    key: 'current',
    releaseVersion: '1.0.0',
    servicesJson: [
        {
            name: 'health',
            version: '1.0.0',
            image: 'registry.example/health:1.0.0',
        },
    ],
    updatedAt: '2026-01-01T00:00:00.000Z',
}

type MakeOptions = {
    readonly existingRelease?: DeployedReleaseRow | null
    readonly saveFails?: boolean
    readonly selected?: readonly 'health'[]
    readonly bootstrapFailure?: ServiceReleaseError
    readonly backfill?: {
        readonly run: () => Effect.Effect<NodeConfigBackfillOutcome>
    }
    readonly upsertFails?: boolean
    readonly onUpsert?: () => void
}

function make(stored: NodeConfigRow | null, options: MakeOptions = {}) {
    const upsert = vi.fn((data: unknown) => {
        options.onUpsert?.()
        if (options.upsertFails === true)
            return Effect.fail(new Error('local write failed'))
        return Effect.succeed({ ...row, ...(data as object) })
    })
    const saved: SaveDeployedReleaseInput[] = []
    const calls = { bootstrap: 0 }
    const nodeRepository = {
        find: () => Effect.succeed(stored),
        upsert,
    } as unknown as NodeConfigRepositoryShape
    const repository = {
        deployedRelease: () => Effect.succeed(options.existingRelease ?? null),
        saveDeployedRelease: (value: SaveDeployedReleaseInput) => {
            saved.push(value)
            return Effect.succeed(
                options.saveFails === true
                    ? null
                    : {
                          ...existingRelease,
                          releaseVersion: value.releaseVersion,
                          servicesJson: [...value.services],
                      }
            )
        },
    } as unknown as UpgradeRepository['Service']
    const provisioner = {
        selected: () => Effect.succeed(options.selected ?? []),
        adminDatabaseUrl: () => Effect.succeed(null),
        ensure: () => Effect.void,
        migrate: () => Effect.void,
        bootstrap: (): ReturnType<
            ServiceDatabaseProvisionerShape['bootstrap']
        > => {
            calls.bootstrap += 1
            if (options.bootstrapFailure !== undefined)
                return Effect.fail(options.bootstrapFailure)
            return Effect.succeed({
                skipped: options.selected === undefined,
                services: options.selected ?? [],
            })
        },
    } satisfies ServiceDatabaseProvisionerShape
    return {
        service: new SetupCompletionService.live(
            nodeRepository,
            repository,
            provisioner,
            options.backfill
        ),
        upsert,
        saved,
        calls,
    }
}

/** Restores every touched variable in a `finally`, so a failure cannot leak it. */
const withEnv = async (
    vars: Readonly<Record<string, string | undefined>>,
    run: () => Promise<void>
): Promise<void> => {
    const previous = new Map<string, string | undefined>()
    for (const key of Object.keys(vars)) previous.set(key, process.env[key])
    try {
        for (const [key, value] of Object.entries(vars)) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
        await run()
    } finally {
        for (const [key, value] of previous) {
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
    }
}

const withReleaseEnv = (run: () => Promise<void>): Promise<void> =>
    withEnv(
        {
            DEPLOYER_RELEASE_VERSION: '1.2.3',
            DEPLOYER_VERSION: undefined,
            DEPLOYER_SVC_HEALTH_IMAGE: 'registry.example/health:1.2.3',
        },
        run
    )

const run = Effect.runPromise

describe('SetupCompletionService', () => {
    it('writes setup_done over the persisted row, preserving the choices', async () => {
        const { service, upsert } = make(row)

        await run(service.markDone('2026-12-03T10:00:00.000Z'))

        expect(upsert).toHaveBeenCalledWith({
            nodeId: 'node-1',
            strategy: 'local',
            setupState: 'setup_done',
            databaseUrl: null,
            databaseProvisioning: 'local',
            meshUrlsSnapshot: [],
            configuredAt: '2026-12-03T10:00:00.000Z',
        })
    })

    it('triggers node config backfill after the completion row is written', async () => {
        const order: string[] = []
        const backfillRun = vi.fn(
            (): Effect.Effect<NodeConfigBackfillOutcome> => {
                order.push('backfill')
                return Effect.succeed({ status: 'noop', fields: [] } as const)
            }
        )
        const { service } = make(row, {
            onUpsert: () => order.push('upsert'),
            backfill: { run: backfillRun },
        })

        await run(service.markDone())

        expect(order).toEqual(['upsert', 'backfill'])
        expect(backfillRun).toHaveBeenCalledTimes(1)
    })

    it('does not trigger backfill when there is no row or the local write fails', async () => {
        const backfillRun = vi.fn(
            (): Effect.Effect<NodeConfigBackfillOutcome> =>
                Effect.succeed({ status: 'noop', fields: [] } as const)
        )
        const noRow = make(null, { backfill: { run: backfillRun } })
        await run(noRow.service.markDone()).catch(() => undefined)
        expect(backfillRun).not.toHaveBeenCalled()

        const failedWrite = make(row, {
            upsertFails: true,
            backfill: { run: backfillRun },
        })
        const error: unknown = await run(failedWrite.service.markDone()).catch(
            (failure: unknown) => failure
        )
        expect(error).toBeInstanceOf(SetupStateNotPersisted)
        expect(backfillRun).not.toHaveBeenCalled()
    })

    it('still resolves when the best-effort backfill fails', async () => {
        const backfillRun = vi.fn(
            (): Effect.Effect<NodeConfigBackfillOutcome> =>
                Effect.die(new Error('agent unavailable'))
        )
        const { service } = make(row, { backfill: { run: backfillRun } })

        await expect(run(service.markDone())).resolves.toBeUndefined()
        expect(backfillRun).toHaveBeenCalledTimes(1)
    })

    it('does not overwrite an earlier configuredAt', async () => {
        const { service, upsert } = make({
            ...row,
            configuredAt: '2026-01-01T00:00:00.000Z',
        })

        await run(service.markDone('2026-12-03T10:00:00.000Z'))

        expect(upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                configuredAt: '2026-01-01T00:00:00.000Z',
            })
        )
    })

    it('refuses to mark a node with no wizard choices as configured', async () => {
        const { service, upsert } = make(null)

        const error: unknown = await run(service.markDone()).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(SetupStateNotPersisted)
        expect(upsert).not.toHaveBeenCalled()
    })

    it('records the initial deployed release after setup_done', async () => {
        await withReleaseEnv(async () => {
            const { service, saved } = make(row)

            await run(service.markDone())

            expect(saved).toHaveLength(1)
            expect(saved[0]?.releaseVersion).toBe('1.2.3')
            expect(saved[0]?.services).toContainEqual({
                name: 'health',
                version: '1.2.3',
                image: 'registry.example/health:1.2.3',
            })
        })
    })

    it('never overwrites an existing deployed release', async () => {
        await withReleaseEnv(async () => {
            const { service, saved } = make(row, {
                existingRelease,
            })

            await run(service.markDone())

            expect(saved).toHaveLength(0)
        })
    })

    it('skips the seed when the environment names no release', async () => {
        await withEnv(
            {
                DEPLOYER_RELEASE_VERSION: undefined,
                DEPLOYER_VERSION: undefined,
                DEPLOYER_SVC_HEALTH_IMAGE: 'registry.example/health:1.2.3',
            },
            async () => {
                const { service, saved } = make(row)

                await run(service.markDone())

                expect(saved).toHaveLength(0)
            }
        )
    })

    it('still resolves markDone when the seed write fails', async () => {
        await withReleaseEnv(async () => {
            const { service, upsert, saved } = make(row, {
                saveFails: true,
            })

            await expect(run(service.markDone())).resolves.toBeUndefined()
            expect(upsert).toHaveBeenCalled()
            expect(saved).toHaveLength(1)
        })
    })

    it('converges split service databases once on a fresh install', async () => {
        const { service, calls } = make(row, { selected: ['health'] })

        await expect(run(service.markDone())).resolves.toBeUndefined()
        expect(calls.bootstrap).toBe(1)
    })

    it('resolves when bootstrap skips a shared database install', async () => {
        const { service, calls } = make(row)

        await expect(run(service.markDone())).resolves.toBeUndefined()
        expect(calls.bootstrap).toBe(1)
    })

    it('fails markDone when split service database convergence fails', async () => {
        const { service, upsert } = make(row, {
            selected: ['health'],
            bootstrapFailure: new ServiceReleaseError({
                code: 'UPGRADE_SERVICE_DB_SETUP_FAILED',
                service: 'health',
                reason: 'role creation failed (SQLSTATE 42501)',
            }),
        })

        const error: unknown = await run(service.markDone()).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(SetupStateNotPersisted)
        if (error instanceof SetupStateNotPersisted)
            expect(error.reason).toMatch(
                /UPGRADE_SERVICE_DB_SETUP_FAILED for health.*42501/
            )
        expect(upsert).toHaveBeenCalled()
    })
})
