/**
 * NodeStateModule — the API's registration of the node-state repositories.
 *
 * `NodeConfigRepository` and the cluster-node repositories were reachable only by importing the whole
 * `SetupModule` (a feature module that also wires the wizard controller), which closed a cycle:
 *
 *     MeshCoreModule → SetupModule → CoreInitializationModule → SwarmCoreModule
 *                                                              → MeshCoreModule
 *
 * The repositories have no such dependency: they read the LOCAL SQLite database (`node_config`,
 * `cluster_node`, `cluster_nodes`), a file next to the API that exists from the first millisecond of
 * boot, before setup and before the global Postgres. So they live in their own `@Global()` module that
 * anyone can import without pulling in the setup feature: swarm, mesh and setup all consume node state
 * and none of them has to know about each other.
 *
 * The providers ARE the Effect repositories from `@deployer/node-state`, provided under the package's
 * own tags; callers inject the tag and run the Effect they need.
 */
import { Effect } from 'effect'

import {
    createGlobalModule,
    effectHostProvider,
    serviceLifecycle,
} from '@deployer/nest-effect'
import {
    ClusterNodeInventoryRepository,
    ClusterNodeRepository,
    LocalDatabase,
    NodeConfigRepository,
    platformSecretRingOf,
    type ClusterNodeInventoryRepositoryShape,
    type ClusterNodeRepositoryShape,
    type LocalDatabaseError,
    type LocalDatabaseShape,
    type NodeConfigRepositoryShape,
} from '@deployer/node-state'

import { bindColumnKeySource } from '../../../config/drizzle/schema-codecs'
import {
    deriveColumnKeyRing,
    legacyRootFrom,
    type SealingRing,
} from '../../../config/drizzle/sealing'
import { EnvModule, EnvService } from '../../../config/env/env.module'
import { PlatformSecret, type PlatformSecretShape } from '../auth/orpc/secrets'
import { LocalDatabaseModule } from '../database/local/local-database.module'

import { agentNodeRecords } from './agent-node-records'
import {
    LegacyBackupRoot,
    legacyBackupRootAccepted,
    type LegacyBackupRootShape,
} from './legacy-backup-root'
import { LocalNodeConfig } from './local-node-config.service'
import {
    MemoryClusterNodeInventoryRepository,
    MemoryClusterNodeRepository,
} from './memory-cluster-repositories'
import {
    columnKeyRingOfProjection,
    NodeSecretsProjectionReader,
} from './node-secrets-projection'
import {
    NodeConfigSnapshot,
    type NodeConfigSnapshotShape,
} from './node-config.snapshot'
import { NodeStatePurposeSecrets } from './node-state-purpose-secrets'
import { nodeSecretsProjectionReaderProvider } from './projection-node-secrets.providers'
import { ProjectionFirstNodeConfigRecords } from './projection-first-node-config-records'
import { ProjectionNodeConfigRepository } from './projection-node-config.repository'
import { ProjectionPlatformSecret } from './projection-platform-secret'
import { PurposeSecrets, type PurposeSecretsShape } from './purpose-secrets'

const adminSocketConfigured = (): boolean => {
    const socket = process.env.NODE_AGENT_ADMIN_SOCKET
    return typeof socket === 'string' && socket.trim().length > 0
}

const localDatabaseEnabled = (env: EnvService): boolean =>
    env.get('NODE_LOCAL_DB_ENABLED') &&
    env.get('NODE_CONFIG_SOURCE') !== 'projection'

const repositories = [
    nodeSecretsProjectionReaderProvider,
    {
        provide: NodeConfigRepository,
        // - off: today's agent-first repository over the local SQLite file.
        // - prefer: projection file -> agent -> local SQLite; writes keep the agent/local path.
        // - projection: projection file authoritative; admin-backed writes only when the admin socket is mounted.
        useFactory: (
            db: LocalDatabaseShape,
            env: EnvService,
            projection: NodeSecretsProjectionReader
        ): NodeConfigRepositoryShape => {
            const source = env.get('NODE_CONFIG_SOURCE')
            if (source === 'projection') {
                const records = adminSocketConfigured()
                    ? agentNodeRecords({
                          door: 'admin',
                          omitPlatformSecret: true,
                      })
                    : undefined
                return new ProjectionNodeConfigRepository(
                    projection,
                    records === undefined ? undefined : { records }
                )
            }
            const agent = agentNodeRecords({ door: 'admin' })
            return source === 'prefer'
                ? new NodeConfigRepository.live(
                      db,
                      new ProjectionFirstNodeConfigRecords(projection, agent)
                  )
                : new NodeConfigRepository.live(db, agent)
        },
        inject: [LocalDatabase, EnvService, NodeSecretsProjectionReader],
    },
    {
        provide: LocalNodeConfig,
        useFactory: (
            db: LocalDatabaseShape,
            env: EnvService,
            projection: NodeSecretsProjectionReader
        ): NodeConfigRepositoryShape =>
            env.get('NODE_CONFIG_SOURCE') === 'projection'
                ? new ProjectionNodeConfigRepository(projection)
                : new NodeConfigRepository.live(db),
        inject: [LocalDatabase, EnvService, NodeSecretsProjectionReader],
    },
    // The platform secret is generated here on first use and stored in the same row, so every service of the node signs and
    // verifies with one value. Unconfigured (no row yet) is "no secret", which the system-actor middleware refuses.
    //
    // It is also the compatibility `claim` purpose: the platform root protects legacy off/prefer paths (upgraded installs
    // adopt `legacyRootFrom`), while projection v2 maps PlatformSecret to the `claim` key and column codecs use the
    // `column` purpose ring. Column keys are bound once at boot, then read synchronously from the projection cache/snapshot
    // (a drizzle codec cannot wait).
    {
        provide: PlatformSecret,
        useFactory: async (
            nodeConfig: NodeConfigRepositoryShape,
            snapshot: NodeConfigSnapshotShape,
            env: EnvService,
            projection: NodeSecretsProjectionReader
        ): Promise<PlatformSecretShape> => {
            if (env.get('NODE_CONFIG_SOURCE') === 'projection') {
                const result = await Effect.runPromise(
                    projection
                        .read()
                        .pipe(
                            Effect.catch((error: LocalDatabaseError) =>
                                Effect.fail(
                                    new Error(
                                        `Cannot start PlatformSecret: node secrets projection is unreadable (${error.reason})`
                                    )
                                )
                            )
                        )
                )
                if (result.kind === 'missing') {
                    throw new Error(
                        'Cannot start PlatformSecret: node secrets projection file is missing'
                    )
                }
                const bootColumnRing = columnKeyRingOfProjection(
                    result.projection
                )
                if (bootColumnRing === null) {
                    throw new Error(
                        'Cannot start PlatformSecret: node secrets projection has no platform secret'
                    )
                }
                bindColumnKeySource(() => {
                    const current = projection.currentProjection()
                    return current === null
                        ? null
                        : columnKeyRingOfProjection(current)
                })
                return new ProjectionPlatformSecret(projection)
            }

            let ensured: SealingRing | null = null
            const ring = (): Effect.Effect<SealingRing | null> =>
                nodeConfig
                    .ensurePlatformSecret(
                        legacyRootFrom({
                            DEPLOYER_ROOT_SECRET:
                                process.env.DEPLOYER_ROOT_SECRET,
                            AUTH_SECRET: process.env.AUTH_SECRET,
                        })
                    )
                    .pipe(
                        Effect.andThen(nodeConfig.platformSecretRing()),
                        Effect.tap((current) => {
                            ensured = current
                            return Effect.void
                        }),
                        Effect.catch(() => Effect.succeed(null))
                    )
            await Effect.runPromise(ring())
            // The snapshot is the fresher view (it follows a rotation or an adoption within its refresh); what was ensured at
            // boot covers the moment before its first load. In `prefer`, a found projection is authoritative and supplies its
            // own `column` purpose ring; once a projection has been seen, its disappearance or unreadability fails closed
            // rather than deriving from the compatibility `claim` value a stale v2 snapshot row carries. Only a projection
            // never seen falls through to the root ring.
            bindColumnKeySource(() => {
                if (env.get('NODE_CONFIG_SOURCE') === 'prefer') {
                    const current = projection.currentProjection()
                    if (current !== null) {
                        return columnKeyRingOfProjection(current)
                    }
                    if (projection.hasSeenProjection()) return null
                }
                const root = platformSecretRingOf(snapshot.current()) ?? ensured
                return root === null ? null : deriveColumnKeyRing(root)
            })
            return {
                get: () =>
                    Effect.map(ring(), (current) => current?.value ?? null),
                accepted: () =>
                    Effect.map(ring(), (current) =>
                        current === null
                            ? []
                            : [
                                  current.value,
                                  ...current.previous.map(
                                      (entry) => entry.value
                                  ),
                              ]
                    ),
            }
        },
        inject: [
            NodeConfigRepository,
            NodeConfigSnapshot,
            EnvService,
            NodeSecretsProjectionReader,
        ],
    },
    {
        provide: PurposeSecrets,
        useFactory: (
            nodeConfig: NodeConfigRepositoryShape,
            projection: NodeSecretsProjectionReader,
            env: EnvService
        ): PurposeSecretsShape =>
            new NodeStatePurposeSecrets(
                nodeConfig,
                projection,
                env.get('NODE_CONFIG_SOURCE')
            ),
        inject: [NodeConfigRepository, NodeSecretsProjectionReader, EnvService],
    },
    {
        provide: LegacyBackupRoot,
        useFactory: (): LegacyBackupRootShape => ({
            accepted: () =>
                adminSocketConfigured()
                    ? agentNodeRecords({ door: 'admin' })
                          .read()
                          .pipe(
                              Effect.catch(() => Effect.succeed(null)),
                              Effect.map(legacyBackupRootAccepted)
                          )
                    : Effect.succeed([]),
        }),
    },
    // The cluster repositories are a process-local cache of engine truth; without a LocalDatabase they
    // live in memory instead of failing every call against the disabled handle.
    {
        provide: ClusterNodeRepository,
        useFactory: (
            db: LocalDatabaseShape,
            env: EnvService
        ): ClusterNodeRepositoryShape =>
            localDatabaseEnabled(env)
                ? new ClusterNodeRepository.live(db)
                : new MemoryClusterNodeRepository(),
        inject: [LocalDatabase, EnvService],
    },
    {
        provide: ClusterNodeInventoryRepository,
        useFactory: (
            db: LocalDatabaseShape,
            env: EnvService
        ): ClusterNodeInventoryRepositoryShape =>
            localDatabaseEnabled(env)
                ? new ClusterNodeInventoryRepository.live(db)
                : new MemoryClusterNodeInventoryRepository(),
        inject: [LocalDatabase, EnvService],
    },
    // Synchronous cache of the config row for the seams that cannot do I/O (the pg pool's per-connect
    // URL resolver, the global-db supervisor's synchronous config callbacks).
    NodeConfigSnapshot.provider,
    serviceLifecycle(NodeConfigSnapshot),
    effectHostProvider(),
]

export const NodeStateModule = createGlobalModule({
    imports: [LocalDatabaseModule, EnvModule],
    providers: repositories,
    exports: [
        // A repository over the LOCAL handle, for a consumer that must read
        // node_config SYNCHRONOUSLY: the app-wide one is agent-first, so `find`
        // awaits the node agent and cannot be run with `Effect.runSync`. The
        // wizard reads from synchronous hooks, and onboarding runs before any
        // cluster exists, so the local row is the authoritative one there.
        LocalNodeConfig,
        NodeConfigRepository,
        NodeConfigSnapshot,
        NodeSecretsProjectionReader,
        PlatformSecret,
        PurposeSecrets,
        LegacyBackupRoot,
        ClusterNodeRepository,
        ClusterNodeInventoryRepository,
    ],
})
