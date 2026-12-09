import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    buildPostgresReplicaSpec,
    buildPostgresSpec,
    makePostgresProvisioner,
    PostgresProvisionFailed,
    resolvePostgresHaPlan,
} from './postgres'

const identity = {
    databaseName: 'deployer',
    username: 'deployer',
    password: 'deployer',
    image: 'postgres:16-alpine',
}

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

describe('buildPostgresSpec', () => {
    /**
     * REGRESSION GUARD: the data directory is exclusive, so a replacement task can never run alongside
     * the old one. `start-first` would start the new task before the old one released the data
     * directory and leave the service at 0/1 forever (database unreachable, API cannot boot).
     */
    it('uses stop-first, because its data directory is exclusive', () => {
        expect(buildPostgresSpec({ identity }).updateConfig.order).toBe(
            'stop-first'
        )
    })

    /**
     * SECURITY GUARD: no host-published port. A publish bound 0.0.0.0:5432 on the node put the
     * platform's state store on every interface; consumers reach it on the platform overlay instead.
     */
    it('publishes no port and leaves the overlay to the caller', () => {
        const spec = buildPostgresSpec({ identity })

        expect(spec.endpointPorts).toEqual([])
        expect(spec.networks).toEqual([])
    })

    it('adds no replication or archive settings without `ha`', () => {
        const spec = buildPostgresSpec({ identity })
        expect(spec.args).toEqual([])
        expect(spec.command).toEqual([])
        expect(spec.env).toEqual([
            'POSTGRES_DB=deployer',
            'POSTGRES_USER=deployer',
            'POSTGRES_PASSWORD=deployer',
        ])
    })

    it('prepares the primary for streaming replicas when `ha` is present', () => {
        const spec = buildPostgresSpec({
            identity,
            ha: { replicaCount: 2 },
        })

        expect(spec.args).toEqual(
            expect.arrayContaining([
                'wal_level=replica',
                'hot_standby=on',
                'max_wal_senders=10',
                'max_replication_slots=10',
            ])
        )
        expect(spec.args).not.toContain('archive_mode=on')
    })

    it('enables continuous archiving only when an archive destination is configured', () => {
        const archive = {
            archiveCommand: 'test ! -f /archive/%f && cp %p /archive/%f',
        }
        const spec = buildPostgresSpec({
            identity,
            ha: { replicaCount: 1, archive },
        })

        expect(spec.args).toEqual(
            expect.arrayContaining([
                'archive_mode=on',
                `archive_command=${archive.archiveCommand}`,
            ])
        )
    })
})

describe('resolvePostgresHaPlan', () => {
    const archive = { archiveCommand: 'cp %p /archive/%f' }

    it('refuses HA when the swarm has no node beyond the primary', () => {
        const plan = resolvePostgresHaPlan({
            requested: true,
            replicaCount: 2,
            availableNodes: 1,
        })
        expect(plan).toMatchObject({
            ok: false,
            reason: expect.stringContaining('nodes'),
        })
        expect(plan.ok).toBe(false)
        if (!plan.ok) expect(plan.reason).toContain('3 nodes')
    })

    it('refuses PITR without an archive destination', () => {
        const plan = resolvePostgresHaPlan({
            requested: false,
            replicaCount: 0,
            availableNodes: 3,
            archive: { archiveCommand: '   ' },
        })
        expect(plan).toMatchObject({
            ok: false,
            reason: expect.stringContaining('archive'),
        })
    })

    it('accepts a request only when the topology can exist', () => {
        expect(
            resolvePostgresHaPlan({
                requested: true,
                replicaCount: 2,
                availableNodes: 3,
                archive,
            })
        ).toEqual({ ok: true, replicaCount: 2, archive })
        // HA not requested is allowed even with no extra node; it returns 0 replicas.
        expect(
            resolvePostgresHaPlan({
                requested: false,
                replicaCount: 2,
                availableNodes: 1,
            })
        ).toEqual({ ok: true, replicaCount: 0, archive: null })
    })

    it('refuses an HA request with no replicas', () => {
        expect(
            resolvePostgresHaPlan({
                requested: true,
                replicaCount: 0,
                availableNodes: 3,
            })
        ).toMatchObject({
            ok: false,
            reason: expect.stringContaining('replica'),
        })
    })
})

describe('buildPostgresReplicaSpec', () => {
    const primaryDsn =
        'postgres://deployer:secret@deployer-postgres:5432/deployer'

    it('names the replica, gives it its own volume and clones the primary once', () => {
        const spec = buildPostgresReplicaSpec({
            identity,
            replicaIndex: 2,
            primaryDsn,
        })

        expect(spec.name).toBe('deployer-postgres-replica-2')
        expect(spec.mounts).toEqual([
            expect.objectContaining({
                source: 'deployer_postgres_replica_2_data',
                target: '/var/lib/postgresql/data',
            }),
        ])
        expect(spec.env).toEqual([
            'PGDATA=/var/lib/postgresql/data',
            `POSTGRES_PRIMARY_CONNINFO=${primaryDsn}`,
        ])
        expect(spec.command).toEqual(['/bin/sh', '-c'])
        const script = spec.args[0] ?? ''
        expect(script).toContain('pg_basebackup -D "$PGDATA"')
        expect(script).toContain('-R')
        expect(script).toContain('exec postgres -c hot_standby=on')
        // A restart must reuse the clone, not clone again.
        expect(script).toContain('PGDATA/PG_VERSION')
    })

    it('stays dnsrr, stop-first and reachable under its OWN name only', () => {
        const spec = buildPostgresReplicaSpec({
            identity,
            replicaIndex: 1,
            primaryDsn,
        })

        expect(spec.endpointMode).toBe('dnsrr')
        expect(spec.updateConfig.order).toBe('stop-first')
        expect(spec.networks[0]?.aliases).toEqual([
            'deployer-postgres-replica-1',
        ])
        expect(spec.networks[0]?.aliases).not.toContain('global-db')
    })

    it('passes a PITR restore command to the standby, quoted for the shell', () => {
        const spec = buildPostgresReplicaSpec({
            identity,
            replicaIndex: 1,
            primaryDsn,
            archive: {
                archiveCommand: 'cp %p /archive/%f',
                restoreCommand: 'cp /archive/%f %p',
            },
        })
        expect(spec.args[0]).toContain("restore_command='cp /archive/%f %p'")
    })

    it('pins replicas to the requested region', () => {
        const spec = buildPostgresReplicaSpec({
            identity,
            replicaIndex: 1,
            primaryDsn,
            placementRegion: 'eu',
        })
        expect(spec.placementConstraints).toEqual([
            'node.labels.deployer.region == eu',
        ])
    })
})

describe('PostgresProvisioner.ensure', () => {
    function provisioner(
        tasks: { Status: { State: string; Err?: string } }[],
        options: { nodes?: number; services?: string[] } = {}
    ) {
        const reconcile = vi.fn((_spec: { name: string }) => Effect.void)
        const ensureOverlay = vi.fn(() => Effect.void)
        const remove = vi.fn(() => Effect.void)
        const nodes = Array.from(
            { length: options.nodes ?? 1 },
            (_, index) => ({
                ID: `node-${String(index)}`,
                Spec: { Availability: 'active' },
                Status: { State: 'ready' },
            })
        )
        return {
            reconcile,
            ensureOverlay,
            remove,
            provisioner: makePostgresProvisioner({
                swarmServices: {
                    reconcile,
                    listTasks: () => Effect.succeed(tasks as never),
                    remove,
                    list: () =>
                        Effect.succeed(
                            (options.services ?? []).map((name) => ({
                                Spec: { Name: name },
                            })) as never
                        ),
                },
                networks: { ensureOverlay },
                swarmNodes: {
                    list: () => Effect.succeed(nodes as never),
                },
            }),
        }
    }

    it('creates the overlay, reconciles the service on it, and returns once a task runs', async () => {
        const {
            provisioner: p,
            reconcile,
            ensureOverlay,
        } = provisioner([{ Status: { State: 'running' } }])

        const spec = await run(p.ensure({ identity }))

        expect(ensureOverlay).toHaveBeenCalledWith(
            expect.objectContaining({ driver: 'overlay' })
        )
        expect(reconcile).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'deployer-postgres' }),
            1
        )
        expect(spec.networks[0]?.aliases).toContain('global-db')
    })

    it('fails when the scheduler rejects the service', async () => {
        const { provisioner: p } = provisioner([
            { Status: { State: 'rejected', Err: 'no suitable node' } },
        ])

        await expect(run(p.ensure({ identity }))).rejects.toThrow(
            /rejected by the scheduler: no suitable node/
        )
    })

    it('fails when no task ever runs', async () => {
        const { provisioner: p } = provisioner([])

        await expect(
            run(p.ensure({ identity, waitAttempts: 2, waitIntervalMs: 1 }))
        ).rejects.toBeInstanceOf(PostgresProvisionFailed)
    })

    it('removes the service scoped by the prefix', async () => {
        const { provisioner: p, remove } = provisioner([])

        await run(p.remove('eu'))

        expect(remove).toHaveBeenCalledWith('deployer-postgres-eu')
    })

    it('refuses HA with no node beyond the primary, before touching any service', async () => {
        const {
            provisioner: p,
            reconcile,
            ensureOverlay,
        } = provisioner([{ Status: { State: 'running' } }], { nodes: 1 })

        await expect(
            run(p.ensure({ identity, ha: { replicaCount: 2 } }))
        ).rejects.toThrow(/needs 3 nodes/)
        expect(reconcile).not.toHaveBeenCalled()
        expect(ensureOverlay).not.toHaveBeenCalled()
    })

    it('refuses PITR without an archive destination', async () => {
        const { provisioner: p, reconcile } = provisioner(
            [{ Status: { State: 'running' } }],
            { nodes: 3 }
        )

        await expect(
            run(
                p.ensure({
                    identity,
                    ha: {
                        replicaCount: 1,
                        archive: { archiveCommand: '' },
                    },
                })
            )
        ).rejects.toThrow(/archive destination/)
        expect(reconcile).not.toHaveBeenCalled()
    })

    it('reconciles the primary and one service per replica when the plan is ok', async () => {
        const { provisioner: p, reconcile } = provisioner(
            [{ Status: { State: 'running' } }],
            { nodes: 3 }
        )

        const spec = await run(
            p.ensure({
                identity,
                ha: { replicaCount: 2 },
                waitIntervalMs: 1,
            })
        )

        expect(spec.name).toBe('deployer-postgres')
        expect(reconcile.mock.calls.map((call) => call[0].name)).toEqual([
            'deployer-postgres',
            'deployer-postgres-replica-1',
            'deployer-postgres-replica-2',
        ])
    })

    it('removes replica services above the planned count when HA scales down', async () => {
        const { provisioner: p, remove } = provisioner(
            [{ Status: { State: 'running' } }],
            {
                nodes: 2,
                services: [
                    'deployer-postgres',
                    'deployer-postgres-replica-1',
                    'deployer-postgres-replica-3',
                ],
            }
        )

        await run(
            p.ensure({
                identity,
                ha: { replicaCount: 1 },
                waitIntervalMs: 1,
            })
        )

        expect(remove).toHaveBeenCalledWith('deployer-postgres-replica-3')
        expect(remove).not.toHaveBeenCalledWith('deployer-postgres-replica-1')
        expect(remove).not.toHaveBeenCalledWith('deployer-postgres')
    })

    it('removes replica services with the primary', async () => {
        const { provisioner: p, remove } = provisioner([], {
            services: ['deployer-postgres-replica-1'],
        })

        await run(p.remove())

        expect(remove).toHaveBeenCalledWith('deployer-postgres-replica-1')
        expect(remove).toHaveBeenCalledWith('deployer-postgres')
    })
})
