import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerNotFound, type DockerEngineShape } from '@deployer/docker'

import { parsePostgresUrl } from './connection'
import { probeExternalDatabase } from './external-probe'
import {
    makeGlobalDbSupervisor,
    type GlobalDbConfig,
    type GlobalDbHaConfig,
} from './global-db-supervisor'

type Fakes = {
    swarmActive?: boolean
    existing?: boolean
    tasks?: { Status: { State: string } }[]
    volume?: { Mountpoint: string; UsageData?: { Size: number } } | null
    nodes?: number
    /** Extra swarm services to pre-register (replica names for an HA probe). */
    extraServices?: string[]
    /** False makes every `-replica-` service report no task: HA requested but not converged. */
    replicaRunning?: boolean
}

function setup(config: Partial<GlobalDbConfig> = {}, fakes: Fakes = {}) {
    const services = new Map<
        string,
        {
            ID: string
            CreatedAt: string
            UpdatedAt: string
            Spec: { Name: string }
        }
    >()
    const name = 'deployer-postgres'
    if (fakes.existing === true)
        services.set(name, {
            ID: 'svc',
            CreatedAt: 'c',
            UpdatedAt: 'u',
            Spec: { Name: name },
        })
    for (const extra of fakes.extraServices ?? [])
        services.set(extra, {
            ID: extra,
            CreatedAt: 'c',
            UpdatedAt: 'u',
            Spec: { Name: extra },
        })
    const reconciled: {
        name: string
        args?: string[]
        networks: unknown
    }[] = []
    const removedContainers: string[] = []

    const engine = {
        swarmCluster: {
            isActive: () => Effect.succeed(fakes.swarmActive ?? true),
        },
        containers: {
            removeIfExists: (id: string) =>
                Effect.sync(() => {
                    removedContainers.push(id)
                }),
        },
        networks: { ensureOverlay: () => Effect.void },
        volumes: {
            inspect: () =>
                fakes.volume === null || fakes.volume === undefined
                    ? Effect.fail(new DockerNotFound({ resource: 'volume' }))
                    : Effect.succeed(fakes.volume),
        },
        swarmServices: {
            reconcile: (spec: {
                name: string
                args?: string[]
                networks: unknown
            }) =>
                Effect.sync(() => {
                    reconciled.push(spec)
                    services.set(spec.name, {
                        ID: 'svc',
                        CreatedAt: 'c',
                        UpdatedAt: 'u',
                        Spec: { Name: spec.name },
                    })
                }),
            inspect: (id: string) => {
                const found = services.get(id)
                return found === undefined
                    ? Effect.fail(new DockerNotFound({ resource: id }))
                    : Effect.succeed(found)
            },
            listTasks: (idOrName: string) =>
                Effect.succeed(
                    (fakes.replicaRunning === false &&
                    idOrName.includes('-replica-')
                        ? []
                        : (fakes.tasks ?? [])) as never
                ),
            list: () =>
                Effect.succeed(
                    [...services.values()].map((service) => ({
                        Spec: { Name: service.Spec.Name },
                    })) as never
                ),
        },
        swarmNodes: {
            list: () =>
                Effect.succeed(
                    Array.from({ length: fakes.nodes ?? 1 }, (_, index) => ({
                        ID: `node-${String(index)}`,
                        Spec: { Availability: 'active' },
                        Status: { State: 'ready' },
                    })) as never
                ),
        },
    } as unknown as DockerEngineShape

    const logger = { log: vi.fn() }
    const fullConfig: GlobalDbConfig = {
        prefix: () => '',
        identity: () => ({
            databaseName: 'deployer',
            username: 'u',
            password: 'p',
            image: 'postgres:16-alpine',
        }),
        composeManaged: () => false,
        runtimeOverride: () => undefined,
        provisioning: () => 'local',
        databaseUrl: () => 'postgres://u:p@global-db:5432/deployer',
        ...config,
    }
    return {
        db: makeGlobalDbSupervisor({ engine, config: fullConfig, logger }),
        reconciled,
        removedContainers,
        logger,
    }
}

const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect)

describe('global-db — convergence', () => {
    it('schedules Postgres as a swarm service on the overlay, after removing the container-era copy', async () => {
        const { db, reconciled, removedContainers } = setup()
        await run(db.spec.converge)
        expect(removedContainers).toEqual(['deployer-postgres-dev'])
        expect(reconciled[0]?.name).toBe('deployer-postgres')
        expect(reconciled[0]?.networks).toEqual([
            expect.objectContaining({
                target: 'deployer-platform-overlay',
                aliases: expect.arrayContaining(['global-db']),
            }),
        ])
    })

    it('never touches an externally-managed database', async () => {
        const { db, reconciled, removedContainers } = setup({
            provisioning: () => 'external',
        })
        await run(db.spec.converge)
        expect(reconciled).toHaveLength(0)
        expect(removedContainers).toHaveLength(0)
    })

    it('is link-only when the deployment owns Postgres', async () => {
        const { db, reconciled, logger } = setup({ composeManaged: () => true })
        await run(db.spec.converge)
        expect(reconciled).toHaveLength(0)
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('link-only')
        )
    })

    it('fails with a typed error instead of running a second container copy when there is no swarm', async () => {
        const { db, removedContainers } = setup({}, { swarmActive: false })
        await expect(run(db.spec.converge)).rejects.toMatchObject({
            _tag: 'SupervisedResourceUnavailable',
        })
        expect(removedContainers).toHaveLength(0)
    })

    it('is deferred until a swarm exists', async () => {
        const { db } = setup({}, { swarmActive: false })
        expect(await run(db.spec.blocker ?? Effect.succeed(null))).toContain(
            'deferred until an active swarm'
        )
    })
})

describe('global-db — managed probe', () => {
    it('is healthy with a running task, reporting service, volume usage and port', async () => {
        const { db } = setup(
            {},
            {
                existing: true,
                tasks: [{ Status: { State: 'running' } }],
                volume: { Mountpoint: '/data', UsageData: { Size: 4096 } },
            }
        )
        const probe = await run(db.spec.probe)
        expect(probe.healthy).toBe(true)
        expect(probe.payload).toMatchObject({
            mode: 'managed',
            volume: {
                name: 'deployer_postgres_data',
                mountpoint: '/data',
                sizeBytes: 4096,
            },
        })
        expect(probe.detail).toContain('tasks=1')
    })

    it('distinguishes an idle service from a missing one', async () => {
        expect(
            (await run(setup({}, { existing: true, tasks: [] }).db.spec.probe))
                .detail
        ).toContain('exists but has no running task')
        const missing = await run(setup().db.spec.probe)
        expect(missing).toMatchObject({
            healthy: false,
            detail: 'managed Postgres swarm service missing',
        })
        expect(missing.payload).toMatchObject({ service: null, volume: null })
    })
})

describe('global-db — HA', () => {
    const ha =
        (overrides: Partial<GlobalDbHaConfig> = {}): (() => GlobalDbHaConfig) =>
        () => ({
            requested: true,
            replicaCount: 2,
            availableNodes: 3,
            ...overrides,
        })
    const replicaNames = [
        'deployer-postgres-replica-1',
        'deployer-postgres-replica-2',
    ]

    it('keeps the single primary and logs the refusal when no extra node exists', async () => {
        const { db, reconciled, logger } = setup({
            ha: ha({ availableNodes: 1 }),
        })

        await run(db.spec.converge)

        expect(reconciled.map((spec) => spec.name)).toEqual([
            'deployer-postgres',
        ])
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('HA refused')
        )
    })

    it('converges the primary plus one service per replica when the plan is ok', async () => {
        const { db, reconciled } = setup(
            { ha: ha() },
            {
                nodes: 3,
                tasks: [{ Status: { State: 'running' } }],
            }
        )

        await run(db.spec.converge)

        expect(reconciled.map((spec) => spec.name)).toEqual([
            'deployer-postgres',
            ...replicaNames,
        ])
    })

    it('keeps PITR archiving on the single primary when the replica topology is refused', async () => {
        const archive = {
            archiveCommand: 'test ! -f /archive/%f && cp %p /archive/%f',
        }
        const { db, reconciled, logger } = setup(
            { ha: ha({ availableNodes: 1, archive }) },
            { existing: true, tasks: [{ Status: { State: 'running' } }] }
        )

        await run(db.spec.converge)

        // The refused replica plan creates no replica service...
        expect(reconciled.map((spec) => spec.name)).toEqual([
            'deployer-postgres',
        ])
        // ...but the primary still carries the archive: PITR does not depend on a second node.
        expect(reconciled[0]?.args).toEqual(
            expect.arrayContaining([
                'archive_mode=on',
                `archive_command=${archive.archiveCommand}`,
            ])
        )
        expect(logger.log).toHaveBeenCalledWith(
            expect.stringContaining('HA refused')
        )

        const probe = await run(db.spec.probe)
        expect(probe.payload).toMatchObject({
            ha: {
                requested: true,
                state: 'refused',
                reason: expect.stringContaining('nodes'),
            },
        })
    })

    it('reports replicas-converged only when every replica has a running task', async () => {
        const { db } = setup(
            { ha: ha() },
            {
                existing: true,
                tasks: [{ Status: { State: 'running' } }],
                nodes: 3,
                extraServices: replicaNames,
            }
        )

        const probe = await run(db.spec.probe)

        expect(probe.healthy).toBe(true)
        expect(probe.payload).toMatchObject({
            ha: {
                requested: true,
                state: 'replicas-converged',
                reason: null,
                replicas: [
                    {
                        name: 'deployer-postgres-replica-1',
                        runningTasks: 1,
                    },
                    {
                        name: 'deployer-postgres-replica-2',
                        runningTasks: 1,
                    },
                ],
            },
        })
    })

    it('never reports HA healthy while only the primary task runs', async () => {
        const { db } = setup(
            { ha: ha() },
            {
                existing: true,
                tasks: [{ Status: { State: 'running' } }],
                nodes: 3,
                extraServices: replicaNames,
                replicaRunning: false,
            }
        )

        const probe = await run(db.spec.probe)

        expect(probe.healthy).toBe(false)
        expect(probe.payload).toMatchObject({
            ha: { requested: true, state: 'single' },
        })
        expect(probe.detail).toContain('not converged')
    })

    it('reports a refused plan and stays unhealthy rather than claiming HA', async () => {
        const { db } = setup(
            { ha: ha({ availableNodes: 1 }) },
            { existing: true, tasks: [{ Status: { State: 'running' } }] }
        )

        const probe = await run(db.spec.probe)

        expect(probe.healthy).toBe(false)
        expect(probe.payload).toMatchObject({
            ha: {
                requested: true,
                state: 'refused',
                reason: expect.stringContaining('nodes'),
            },
        })
    })

    it('keeps the single primary path and payload unchanged when HA is not requested', async () => {
        const { db } = setup(
            {},
            { existing: true, tasks: [{ Status: { State: 'running' } }] }
        )

        const probe = await run(db.spec.probe)

        expect(probe.healthy).toBe(true)
        expect(probe.payload).toMatchObject({
            ha: {
                requested: false,
                state: 'single',
                reason: null,
                replicas: [],
            },
        })
    })
})

describe('global-db — external probe', () => {
    it('reports an unreachable or absent database as unhealthy rather than failing', async () => {
        const none = await run(
            setup({ provisioning: () => 'external', databaseUrl: () => '' }).db
                .spec.probe
        )
        expect(none).toMatchObject({
            healthy: false,
            payload: { mode: 'external', select1: { ok: false } },
        })
        const closed = await run(
            probeExternalDatabase('postgres://u:p@127.0.0.1:1/deployer')
        )
        expect(closed).toMatchObject({
            select1: { ok: false },
            database: 'deployer',
        })
    })
})

describe('process info and DSN parsing', () => {
    it('shows the service and the connection', async () => {
        const { db } = setup(
            {},
            { existing: true, tasks: [{ Status: { State: 'running' } }] }
        )
        const info = (await run(db.spec.processInfo)) as {
            process: { live: { exists: boolean } }
            connection: { host: string; port: number; urlSafe: string }
        }
        expect(info.process.live.exists).toBe(true)
        expect(info.connection).toMatchObject({
            host: 'global-db',
            port: 5432,
            urlSafe: 'postgres://u:***@global-db:5432/deployer',
        })
    })

    it('parses defaults and reports garbage as unknown', () => {
        expect(parsePostgresUrl('postgres://h/')).toMatchObject({
            host: 'h',
            port: null,
            database: 'postgres',
            user: 'unknown',
        })
        expect(parsePostgresUrl('')).toMatchObject({
            url: '',
            urlSafe: '',
            host: 'unknown',
        })
        expect(parsePostgresUrl('not a url')).toMatchObject({
            host: 'unknown',
            urlSafe: 'not a url',
        })
    })
})
