/**
 * SupervisorsDatabaseModule — registers the DATABASE supervisors.
 *
 * All supervisor definitions live under `supervisors/` (folder layout):
 *   - database/global-db.supervisor.ts        → global Postgres
 *   - database/local-db.supervisor.ts         → local SQLite
 *   - database/database-service.supervisor.ts → scaled Postgres instances
 *
 * This module owns their DI registration. It is imported by the app alongside the framework
 * `SupervisorsModule` and the platform counterpart. The framework module stays leaf so unit harnesses
 * importing it alone never pull Docker/Env machinery.
 */

import { Effect, Schedule } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    createGlobalModule,
    EffectHost,
    type EffectHostShape,
} from '@deployer/nest-effect'
import type { LocalDb } from '@deployer/node-state'
import { RECONCILE_SWEEP_INTERVAL_MS } from '@deployer/supervision'

import { EnvModule, EnvService } from '../../../../config/env/env.module'
import { LOCAL_DATABASE_CONNECTION } from '../../database/database-connection'
import { CoreDockerModule } from '../../docker/docker.module'
import {
    ManagedServices,
    ManagedServicesModule,
    deactivatedSupervisor,
    selectManagedSupervisor,
    type ManagedServicesShape,
} from '../../managed-services'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from '../../node-state/node-config.snapshot'
import {
    supervisorProviders,
    SupervisorEventBus,
    type SupervisorEventBusFacade,
} from '../../supervision/index'

import { makeDatabaseServiceRegistration } from './database-service/database-service.supervisor'
import { makeGlobalDbRegistration } from './global-db/global-db.supervisor'
import { makeLocalDbRegistration } from './local-db/local-db.supervisor'

const DATABASE_SUPERVISORS = Symbol('DATABASE_SUPERVISORS')

/** A synchronous view of the ready, active swarm nodes: the global-db HA plan is a sync callback. */
type AvailableNodesCache = {
    readonly count: () => number
}

/**
 * Count the nodes a Postgres replica can be placed on, refreshed on the drift cadence.
 *
 * The supervisor's `ha()` callback is synchronous and cannot await `engine.swarmNodes.list()`, so the
 * count is cached here and refreshed in the background; the first read is primed before the first
 * convergence so an HA plan is not refused for one sweep after every boot.
 */
function makeAvailableNodesCache(
    engine: DockerEngineShape,
    host: EffectHostShape
): AvailableNodesCache {
    let ready = 0
    const refresh = Effect.gen(function* () {
        const nodes = yield* engine.swarmNodes.list()
        ready = nodes.filter(
            (node) =>
                node.Spec.Availability === 'active' &&
                node.Status.State === 'ready'
        ).length
    }).pipe(Effect.catch(() => Effect.void))

    void host.run(refresh).catch(() => undefined)
    host.fork(
        'database/available-nodes',
        Effect.gen(function* () {
            yield* refresh
            yield* Effect.repeat(
                refresh,
                Schedule.spaced(RECONCILE_SWEEP_INTERVAL_MS)
            )
        })
    )
    return { count: () => ready }
}

export const SupervisorsDatabaseModule = createGlobalModule({
    imports: [CoreDockerModule, EnvModule, ManagedServicesModule],
    providers: supervisorProviders({
        token: DATABASE_SUPERVISORS,
        inject: [
            DockerEngine,
            NodeConfigSnapshot,
            EnvService,
            ManagedServices,
            SupervisorEventBus,
            LOCAL_DATABASE_CONNECTION,
            EffectHost,
        ],
        build: (
            engine: DockerEngineShape,
            snapshot: NodeConfigSnapshotShape,
            env: EnvService,
            managed: ManagedServicesShape,
            bus: SupervisorEventBusFacade,
            db: LocalDb,
            host: EffectHostShape
        ) => {
            const availableNodes = makeAvailableNodesCache(engine, host)
            const globalDb = makeGlobalDbRegistration({
                engine,
                snapshot,
                env,
                managed,
                bus,
                availableNodes: availableNodes.count,
            })
            const localDb = makeLocalDbRegistration({ db, bus })
            const database = makeDatabaseServiceRegistration({
                engine,
                env,
                managed,
                bus,
            })

            return [
                selectManagedSupervisor(managed, 'globalDb', {
                    deployment: deactivatedSupervisor(globalDb),
                    platform: globalDb,
                }),
                selectManagedSupervisor(managed, 'localDb', {
                    deployment: deactivatedSupervisor(localDb),
                    platform: localDb,
                }),
                selectManagedSupervisor(managed, 'database', {
                    deployment: deactivatedSupervisor(database),
                    platform: database,
                }),
            ]
        },
    }),
})
