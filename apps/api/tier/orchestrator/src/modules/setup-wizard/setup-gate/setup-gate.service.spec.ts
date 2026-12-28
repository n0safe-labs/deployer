import { Logger } from '@nestjs/common'
import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { NodeConfigRow } from '@deployer/node-state'
import { ManagedServices } from '@deployer/shared/core/modules/managed-services/managed-services.service'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'

import type { NodeConfigBackfillOutcome } from '@/modules/node-config-backfill/node-config-backfill.service'
import type { ClusterOrchestratorService } from '@/modules/setup-cluster/services/cluster-orchestrator.service'
import { SetupPhase } from '@/modules/setup-health/setup-phase/setup-phase.service'
import { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'
import { testEnvService } from '@/test-support/env'

import { SetupGateService } from './setup-gate.service'

afterEach(() => {
    vi.restoreAllMocks()
})

/**
 * The gate is the single point that decides whether the API may start, and it is
 * the one place the two apps share state — it WRITES the row the API READS. So
 * the assertions are about persisted DATA, not about the phase transition: a
 * correct-looking gate that forgot to write `databaseUrl` would start an API
 * with nothing to connect to.
 *
 * ── WHY `NodeConfigRepository` IS STUBBED AND THE GATE IS NOT ────────────────
 * The repository is a thin Drizzle wrapper over one table — its own spec covers
 * the SQL, and standing up a migrated SQLite file here would test Drizzle rather
 * than the gate's DECISIONS (which URL wins, what is persisted, whether a
 * restart overwrites). The stub records what the gate wrote, which is exactly
 * the contract the API depends on.
 */
function makeRepository(initial: Partial<NodeConfigRow> | null = null) {
    let store: NodeConfigRow | null =
        initial === null ? null : ({ ...initial } as NodeConfigRow)
    // Evaluated eagerly: the real repository returns an Effect, and a spec asserting on the store
    // should not depend on who runs it.
    const upsert = vi.fn(
        (data: Parameters<LocalNodeConfig['Service']['upsert']>[0]) => {
            store = { ...(store ?? ({} as NodeConfigRow)), ...data }
            return Effect.succeed(store)
        }
    )
    const api = {
        // The row type is the REAL `NodeConfigRow`, not a loose record: the port is a
        // `Pick` of the repository, so a stub returning the wrong shape is exactly the
        // mismatch the old `as unknown as` casts were hiding.
        find: () => Effect.succeed(store),
        upsert,
    } as unknown as LocalNodeConfig['Service']
    return Object.assign(api, {
        upsert,
        /** The persisted row, as the API would read it. */
        _row: () => store,
    })
}

describe('SetupGateService', () => {
    const defaults = {
        nodeId: '11111111-1111-4111-8111-111111111111',
        strategy: 'local',
        setupState: 'not_started',
        meshUrlsSnapshot: [],
    } as const

    /**
     * A gate whose repository starts empty (a fresh install).
     *
     * `env` defaults to `SETUP_MODE=prod` so the swarm assertions below describe
     * the profile that actually converges an engine. Plain `dev` is asserted
     * separately — it is the one profile that must NOT touch the engine.
     */
    function makeGate(
        env: Record<string, string> = { SETUP_MODE: 'prod' },
        backfill?: {
            readonly run: () => Effect.Effect<NodeConfigBackfillOutcome>
        }
    ) {
        const phases = new SetupPhase.live()
        const repo = makeRepository(null)
        // The cluster is stubbed: the gate's job is to ASK for convergence, and the
        // engine's own spec covers whether that succeeds. What this spec pins down is
        // the ORDER — that the swarm is started before the gate can open.
        const cluster = { start: vi.fn() }
        const envService = testEnvService(env)
        // Real, not stubbed: it validates the step ids against the contract's enum,
        // so a typo here is a failing test rather than a blank progress view.
        const orchestration = new OrchestrationStreamService.live(envService)
        const gate = new SetupGateService.live(
            phases,
            repo,
            envService,
            new ManagedServices.live(envService),
            cluster as unknown as ClusterOrchestratorService['Service'],
            orchestration,
            backfill
        )
        return { gate, phases, repo, cluster }
    }

    /** A gate whose repository already holds a row (a restart). */
    function makeRestartGate(row: Partial<NodeConfigRow>) {
        const phases = new SetupPhase.live()
        const repo = makeRepository({
            ...defaults,
            ...row,
        } as Partial<NodeConfigRow>)
        const cluster = { start: vi.fn() }
        const envService = testEnvService({ SETUP_MODE: 'prod' })
        const gate = new SetupGateService.live(
            phases,
            repo,
            envService,
            new ManagedServices.live(envService),
            cluster as unknown as ClusterOrchestratorService['Service'],
            new OrchestrationStreamService.live(envService)
        )
        return { gate, phases, repo, cluster }
    }

    describe('opening the gate', () => {
        it('starts the SWARM and does NOT open the gate itself', async () => {
            const { gate, phases, cluster } = makeGate()

            await gate.open(undefined)

            // The swarm must exist before the API can be scheduled onto it — a swarm
            // GLOBAL service cannot be created on an engine that is not a swarm. So
            // `open()` asks for convergence and the CLUSTER PIPELINE publishes
            // `launching` when the engine reports active.
            expect(cluster.start).toHaveBeenCalledTimes(1)
            expect(
                phases.isReady(),
                'the gate stays closed until the swarm is active'
            ).toBe(false)
            expect(phases.current().phase).toBe('clustering')
        })

        it('OPENS DIRECTLY in dev and never touches the engine', async () => {
            const { gate, phases, cluster } = makeGate({ SETUP_MODE: 'dev' })

            await gate.open(undefined)

            // Plain compose dev runs NO swarm: compose owns the API as an ordinary
            // container. Founding a cluster there would be an unrequested and
            // irreversible side effect (a node cannot un-init without destroying Raft
            // state) on an engine that profile never uses.
            expect(
                cluster.start,
                'dev must not converge a cluster'
            ).not.toHaveBeenCalled()
            // And the gate opens HERE, because there is no swarm step to wait for —
            // compose starts the API as soon as this app reports healthy.
            expect(phases.isReady()).toBe(true)
            expect(phases.current().phase).toBe('launching')
        })

        it('asks for a FOUNDING node when the wizard supplied no join target', async () => {
            const { gate, cluster } = makeGate()

            await gate.open({ strategy: 'local' })

            expect(cluster.start).toHaveBeenCalledWith({ kind: 'found' })
        })

        it('asks to JOIN only when BOTH a token and addresses were supplied', async () => {
            const { gate, cluster } = makeGate()

            await gate.open({
                strategy: 'remote',
                swarm: {
                    joinToken: 'SWMTKN-1-abc',
                    joinAddrs: ['10.0.0.1:2377'],
                },
            })

            expect(cluster.start).toHaveBeenCalledWith({
                kind: 'join',
                joinToken: 'SWMTKN-1-abc',
                remoteAddrs: ['10.0.0.1:2377'],
            })
        })

        it('falls back to FOUNDING when the join payload is incomplete', async () => {
            const { gate, cluster } = makeGate()

            // A token without addresses (or the reverse) cannot complete a join. Setup
            // founds the engine so the API has a swarm to be scheduled on, and the API
            // finishes the join from the fleet's grant — which is where the real
            // addresses come from anyway.
            await gate.open({
                strategy: 'remote',
                swarm: { joinToken: 'SWMTKN-1-abc' },
            })

            expect(cluster.start).toHaveBeenCalledWith({ kind: 'found' })
        })

        it('triggers the agent backfill after persisting choices', async () => {
            const run = vi.fn((): Effect.Effect<NodeConfigBackfillOutcome> =>
                Effect.succeed({ status: 'noop', fields: [] } as const)
            )
            const { gate } = makeGate({ SETUP_MODE: 'dev' }, { run })

            await gate.open({
                existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
            })

            expect(run).toHaveBeenCalledTimes(1)
        })

        it('persists an operator-supplied database URL before converging', async () => {
            const { gate, repo } = makeGate()

            await gate.open({
                existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
            })

            // The gate's promise is "the API will find what it needs": a gate that
            // opened without this row would start an API whose boot has no URL.
            expect(repo._row()?.databaseUrl).toBe(
                'postgresql://u:p@db:5432/deployer'
            )
            // An operator-supplied database is EXTERNALLY managed — recording this
            // stops the API's global-db supervisor from supervising a database it
            // does not own.
            expect(repo._row()?.databaseProvisioning).toBe('external')
        })

        it('falls back to a compose-provided database when the operator gave none', async () => {
            const { gate, repo } = makeGate({
                MANAGED_GLOBAL_DB_URL:
                    'postgresql://m:m@global-db:5432/deployer',
            })

            await gate.open(undefined)

            // The operator chose nothing, but the profile PROVIDED a database. Setup
            // is the only process that knows both, so it is the one that resolves it.
            expect(repo._row()?.databaseUrl).toBe(
                'postgresql://m:m@global-db:5432/deployer'
            )
        })

        it('records `local` provisioning when nothing was provided, so the API provisions', async () => {
            const { gate, repo } = makeGate()

            await gate.open(undefined)

            // `null` URL + `local` is the honest description of "provision one for
            // me" — the API then owns the database and supervises it.
            expect(repo._row()?.databaseUrl).toBeNull()
            expect(repo._row()?.databaseProvisioning).toBe('local')
        })

        it('records `setup_in_progress` — the choices are now an install', async () => {
            const { gate, repo } = makeGate()

            await gate.open({
                existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
            })

            // Marking it `setup_done` here would make the API skip migrations,
            // seed and admin creation; `not_started` would make a restart think
            // no run had begun. `setup_in_progress` is the honest middle.
            expect(repo._row()?.setupState).toBe('setup_in_progress')
        })

        it('persists the strategy and the full swarm participation', async () => {
            const { gate, repo } = makeGate()

            await gate.open({
                strategy: 'remote',
                swarm: {
                    policy: 'manager',
                    advertiseAddr: '10.0.0.5',
                    joinToken: 'SWMTKN-1-abc',
                    joinAddrs: ['10.0.0.1:2377'],
                },
            })

            // A restart reads this row instead of an empty payload; without it
            // the node would found a new swarm on the next boot.
            expect(repo._row()?.strategy).toBe('remote')
            expect(repo._row()?.swarmConfig).toEqual({
                mode: 'join',
                policy: 'manager',
                advertiseAddr: '10.0.0.5',
                joinToken: 'SWMTKN-1-abc',
                joinAddrs: ['10.0.0.1:2377'],
            })
        })

        it('persists the dashboard choice so a restart can still answer it', async () => {
            const { gate, repo } = makeGate()

            await gate.open({
                strategy: 'local',
                managedWeb: 'api-only',
            })

            expect(gate.managedWebEnabled()).toBe(false)
            expect(repo._row()?.postSetupFlags?.['setup.managedWeb']).toBe(
                'api-only'
            )
        })

        it('treats a blank or non-string URL as absent rather than persisting garbage', async () => {
            const { gate, repo } = makeGate()

            await gate.open({ existingDatabaseUrl: '   ' })

            // A malformed URL would surface as a driver error far from the mistake.
            expect(repo._row()?.databaseUrl).toBeNull()
        })

        it('is idempotent: a second open neither re-persists nor re-converges', async () => {
            const { gate, repo, cluster } = makeGate()
            await gate.open({
                existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
            })

            // Simulate the cluster pipeline reporting success, which is what opens the
            // gate in production.
            // eslint-disable-next-line @typescript-eslint/dot-notation -- private field: bracket access is the deliberate test seam
            gate['phases'].record('launching', 'cluster active')
            await gate.open({
                existingDatabaseUrl: 'postgresql://OTHER@db:5432/deployer',
            })

            expect(repo._row()?.databaseUrl).toBe(
                'postgresql://u:p@db:5432/deployer'
            )
            expect(cluster.start).toHaveBeenCalledTimes(1)
        })
    })

    describe('logging order and backfill failures', () => {
        it.each([
            { mode: 'dev', phase: 'launching' },
            { mode: 'prod', phase: 'clustering' },
        ] as const)(
            'logs trigger accepted before phase notification in $mode',
            async ({ mode, phase }) => {
                const timeline: string[] = []
                vi.spyOn(Logger.prototype, 'log').mockImplementation(
                    (message: unknown) => {
                        timeline.push(String(message))
                    }
                )
                const { gate, phases } = makeGate({ SETUP_MODE: mode })
                phases.onEnter(phase).subscribe(() => {
                    timeline.push(`subscriber:${phase}`)
                })

                await gate.open({
                    existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
                })

                const triggerIndex = timeline.findIndex((line) =>
                    line.startsWith('🚀 Setup trigger accepted')
                )
                const transitionIndex = timeline.findIndex(
                    (line) =>
                        line.startsWith('Setup phase ') &&
                        line.includes(`→ ${phase}`)
                )
                const subscriberIndex = timeline.indexOf(`subscriber:${phase}`)
                expect(triggerIndex).toBeGreaterThanOrEqual(0)
                expect(transitionIndex).toBeGreaterThan(triggerIndex)
                expect(subscriberIndex).toBeGreaterThan(transitionIndex)
            }
        )

        it('logs a bounded warning when the backfill rejects, without failing open', async () => {
            const warnings: string[] = []
            vi.spyOn(Logger.prototype, 'warn').mockImplementation(
                (message: unknown) => {
                    warnings.push(String(message))
                }
            )
            const run = vi.fn((): Effect.Effect<NodeConfigBackfillOutcome> =>
                Effect.die(
                    new Error(
                        'agent unreachable at postgresql://deployer:supersecret@postgres:5432/deployer'
                    )
                )
            )
            const { gate, phases } = makeGate({ SETUP_MODE: 'dev' }, { run })

            await expect(
                gate.open({
                    existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
                })
            ).resolves.toBeUndefined()
            await new Promise((resolve) => setTimeout(resolve, 0))

            expect(phases.isReady()).toBe(true)
            expect(run).toHaveBeenCalledTimes(1)
            expect(warnings).toHaveLength(1)
            const warning = warnings[0] ?? ''
            expect(warning).toContain(
                'Node config backfill failed after persisting choices:'
            )
            expect(warning).toContain('boot backfill will retry')
            expect(warning).not.toContain('supersecret')
            expect(warning).not.toContain('postgresql://deployer')
        })

        it('logs applied backfill at info with field names only', async () => {
            const logs: string[] = []
            vi.spyOn(Logger.prototype, 'log').mockImplementation(
                (message: unknown) => {
                    logs.push(String(message))
                }
            )
            const run = vi.fn((): Effect.Effect<NodeConfigBackfillOutcome> =>
                Effect.succeed({
                    status: 'applied',
                    fields: ['platformSecret'],
                } as const)
            )
            const { gate } = makeGate({ SETUP_MODE: 'dev' }, { run })

            await gate.open({
                existingDatabaseUrl: 'postgresql://u:p@db:5432/deployer',
            })
            await new Promise((resolve) => setTimeout(resolve, 0))

            expect(logs).toContain(
                'Node config backfill applied (fields: platformSecret)'
            )
        })
    })

    describe('the restart path', () => {
        it('converges the swarm from the PERSISTED row, without the wizard', () => {
            const { gate, phases, cluster } = makeRestartGate({
                setupState: 'setup_done',
                databaseUrl: 'postgresql://u:p@db:5432/deployer',
                databaseProvisioning: 'local',
            })

            gate.start()

            // Same flow as a fresh install minus the collecting step. The gate is NOT
            // open yet: the cluster pipeline opens it once the engine is active, which
            // is what stops compose scheduling the API onto a swarm that does not
            // exist.
            expect(cluster.start).toHaveBeenCalledWith({ kind: 'found' })
            expect(phases.isReady()).toBe(false)
            expect(phases.current().phase).toBe('clustering')
        })

        it('does NOT re-persist on a restart, so the completed row survives', () => {
            const { gate, repo } = makeRestartGate({
                nodeId: '22222222-2222-4222-8222-222222222222',
                setupState: 'setup_done',
                databaseUrl: 'postgresql://u:p@db:5432/deployer',
                // `swarmConfig` is a JSON column on the row; the stub only has to carry it
                // through, and `NodeConfigRow` types it as the serialized shape.
                swarmConfig: {
                    mode: 'create',
                } as unknown as NodeConfigRow['swarmConfig'],
            })

            gate.start()

            // Overwriting from an EMPTY payload (a restart passes none) would erase
            // the database URL and the swarm participation the API is about to read.
            expect(repo._row()?.databaseUrl).toBe(
                'postgresql://u:p@db:5432/deployer'
            )
            expect(repo._row()?.nodeId).toBe(
                '22222222-2222-4222-8222-222222222222'
            )
            expect(repo.upsert).not.toHaveBeenCalled()
        })

        it('keeps the gate CLOSED and converges NOTHING when a previous run did not finish', () => {
            const { gate, phases, cluster } = makeRestartGate({
                setupState: 'not_started',
                databaseUrl: 'postgresql://u:p@db:5432/deployer',
                databaseProvisioning: 'external',
            })

            gate.start()

            // A `databaseUrl` alone is an UNPROVISIONED candidate. Skipping the wizard
            // on that basis would leave an empty schema with no surface to fix it — and
            // converging here would auto-found a cluster before the operator has chosen
            // how to join, which is exactly what this ordering exists to prevent.
            expect(cluster.start).not.toHaveBeenCalled()
            expect(phases.isReady()).toBe(false)
            expect(phases.current().phase).toBe('collecting')
        })

        it('keeps the gate closed and converges nothing when there is no config row', () => {
            const phases = new SetupPhase.live()
            const repo = makeRepository(null)
            const cluster = { start: vi.fn() }
            const envService = testEnvService({ SETUP_MODE: 'prod' })
            const gate = new SetupGateService.live(
                phases,
                repo,
                envService,
                new ManagedServices.live(envService),
                cluster as unknown as ClusterOrchestratorService['Service'],
                new OrchestrationStreamService.live(envService)
            )

            gate.start()

            expect(cluster.start).not.toHaveBeenCalled()
            expect(phases.isReady()).toBe(false)
        })
    })

    describe('dismissing post-setup hints', () => {
        it('merges the dismissed flag into the existing row and persists the full row', async () => {
            const { gate, repo } = makeRestartGate({
                setupState: 'setup_done',
                databaseUrl: 'postgresql://u:p@db:5432/deployer',
                postSetupFlags: { 'setup.managedWeb': 'api-only' },
            })

            await gate.dismissPostSetupHint('scanning')

            expect(repo.upsert).toHaveBeenCalledTimes(1)
            expect(repo._row()?.postSetupFlags).toEqual({
                'setup.managedWeb': 'api-only',
                scanning: 'dismissed',
            })
            expect(repo._row()?.databaseUrl).toBe(
                'postgresql://u:p@db:5432/deployer'
            )
        })

        it('rejects when there is no config row to dismiss a hint on', async () => {
            const { gate, repo } = makeGate({ SETUP_MODE: 'dev' })

            await expect(
                gate.dismissPostSetupHint('scanning')
            ).rejects.toMatchObject({ _tag: 'NodeConfigNotFound' })
            expect(repo.upsert).not.toHaveBeenCalled()
        })
    })
})
