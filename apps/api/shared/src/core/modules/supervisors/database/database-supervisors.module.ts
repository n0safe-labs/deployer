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

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createGlobalModule } from '@deployer/nest-effect'
import type { LocalDb } from '@deployer/node-state'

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

import { makeDatabaseServiceRegistration } from './database-service.supervisor'
import { makeGlobalDbRegistration } from './global-db.supervisor'
import { makeLocalDbRegistration } from './local-db.supervisor'

const DATABASE_SUPERVISORS = Symbol('DATABASE_SUPERVISORS')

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
        ],
        build: (
            engine: DockerEngineShape,
            snapshot: NodeConfigSnapshotShape,
            env: EnvService,
            managed: ManagedServicesShape,
            bus: SupervisorEventBusFacade,
            db: LocalDb
        ) => {
            const globalDb = makeGlobalDbRegistration({
                engine,
                snapshot,
                env,
                managed,
                bus,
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
