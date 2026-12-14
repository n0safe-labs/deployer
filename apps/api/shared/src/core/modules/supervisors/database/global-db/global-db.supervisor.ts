import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import { MANAGED_POSTGRES_IMAGE } from '@deployer/docker'
import type { DockerEngineShape } from '@deployer/docker'
import type { PostgresArchiveConfig } from '@deployer/docker/provisioning/postgres'
import {
    GLOBAL_DB_SUPERVISOR_ID,
    makeGlobalDbSupervisor,
} from '@deployer/platform-supervisors'

import { EnvService } from '../../../../../config/env/env.module'
import {
    buildSupervisor,
    type SupervisorEventBusFacade,
    type SupervisorRegistration,
} from '../../../supervision/index'

import type { ManagedServicesShape } from '../../../managed-services'
import type { NodeConfigSnapshotShape } from '../../../node-state/node-config.snapshot'

export { GLOBAL_DB_SUPERVISOR_ID }

export type GlobalDbSupervisorDeps = {
    readonly engine: DockerEngineShape
    /** Synchronous cache of `node_config`: the spec's config callbacks cannot await a repository. */
    readonly snapshot: Pick<NodeConfigSnapshotShape, 'current' | 'refresh'>
    readonly env: EnvService
    readonly managed: ManagedServicesShape
    readonly bus: SupervisorEventBusFacade
    /** Ready, active swarm nodes, refreshed by the supervisor host (config callbacks are synchronous). */
    readonly availableNodes: () => number
}

/**
 * The global Postgres supervisor. What it does (schedule the managed Postgres as a swarm service,
 * observe it or an external database) is `@deployer/platform-supervisors`; this supplies the engine,
 * the environment and the node config. The composition root decides WHETHER it registers.
 *
 * Registration is made once at module init: only when the database is not compose-managed, a database
 * URL exists in the node config, and it is locally managed (`databaseProvisioning: "local"`).
 * External databases keep the startup guard / probe path and are never supervised, so they never appear
 * in health reports.
 */
export function makeGlobalDbRegistration({
    engine,
    snapshot,
    env,
    managed,
    bus,
    availableNodes,
}: GlobalDbSupervisorDeps): SupervisorRegistration {
    const logger = new Logger('GlobalDbSupervisor')
    const globalDb = makeGlobalDbSupervisor({
        engine,
        logger,
        config: {
            prefix: () => env.get('DEPLOYER_PREFIX'),
            identity: () => ({
                // OWNED by this supervisor: the container carries these
                // credentials and only this process dials it. An operator who
                // supplies a database uses MANAGED_GLOBAL_DB_* instead.
                databaseName: 'deployer',
                username: 'deployer',
                password: 'deployer',
                image: MANAGED_POSTGRES_IMAGE,
            }),
            composeManaged: () => managed.isDeployment('globalDb'),
            runtimeOverride: () => process.env.SUPERVISOR_RUNTIME,
            provisioning: () => snapshot.current()?.databaseProvisioning,
            // The persisted DSN; empty when nothing was written yet, which consumers gate on.
            databaseUrl: () => snapshot.current()?.databaseUrl ?? '',
            ha: () => ({
                requested: env.get('DEPLOYER_TIER_HA'),
                // One standby is the HA floor; the plan refuses when the swarm has no second node.
                replicaCount: 1,
                availableNodes: availableNodes(),
                archive: postgresArchiveFromEnv(),
            }),
        },
    })
    return {
        supervisor: buildSupervisor(globalDb.spec, bus, 'GlobalDbSupervisor'),
        activate: snapshot.refresh().pipe(
            Effect.map((row) => {
                // A real DATABASE URL has been written to the node config (setup wizard or dev bootstrap completed).
                if (!row?.databaseUrl?.trim()) {
                    logger.log(
                        'Global-db dependencies not ready (no database URL) — skipping registration (retry from dev console after setup)'
                    )
                    return null
                }
                if (row.databaseProvisioning === 'local') {
                    logger.log(
                        'Locally-managed database detected — Postgres supervisor active'
                    )
                    return {}
                }
                logger.log(
                    'Externally-managed database — Postgres supervisor disabled (not registered)'
                )
                return null
            })
        ),
    }
}

/** PITR is opt-in: without archiveCommand there is no destination, and the plan refuses it. */
function postgresArchiveFromEnv(): PostgresArchiveConfig | undefined {
    const archiveCommand =
        process.env.DEPLOYER_POSTGRES_ARCHIVE_COMMAND?.trim() ?? ''
    if (archiveCommand === '') return undefined
    return {
        archiveCommand,
        restoreCommand: process.env.DEPLOYER_POSTGRES_RESTORE_COMMAND,
    }
}
