/**
 * PROJ-164 — provision the database an isolated/ephemeral preview dependency owns.
 *
 * The plan decides the strategy (`seed: none | schema | latest-backup`); this service
 * performs it against the dependency's OWN managed Postgres:
 *
 *  - `none`   creates an empty database (`TEMPLATE template0`);
 *  - `schema` creates it, then copies the source's structure (`pg_dump --schema-only`);
 *  - `latest-backup` creates it, then restores the newest completed backup artifact.
 *
 * Only a dependency this run OWNS is ever provisioned: `shared`, `staging` and `external`
 * are linked and never touched, so a preview can never write to the database its real
 * environment runs on. A failure drops the database THIS call created and never a name
 * it did not create.
 *
 * Commands run inside the source database's container, where the engine's own credentials
 * already live (the same seam the backup service uses): the API image has no Postgres
 * client, and the container is also where the source data is.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { previewDatabaseName } from '@deployer/shared/core/modules/deployment/preview/db-branching/db-branching'
import {
    isPreviewDatabaseName,
    previewDatabaseCreateCommand,
    previewDatabaseDropCommand,
    previewDatabaseRestoreCommand,
    previewDatabaseSchemaCopyCommand,
    previewDatabaseSeedStrategy,
    shouldProvisionPreviewDatabase,
} from '@deployer/shared/core/modules/deployment/preview/preview-database/preview-database'

import {
    RuntimeDb,
    RuntimeDatabasePort,
} from '../../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { DatabaseBackupDestinationNotConfigured } from '../../../database/backup/backup-destination.error'
import { openBackup } from '../../../database/backup/backup.rules'
import {
    databaseConnectionString,
    managedDatabaseServiceName,
} from '../../../database/managed-database/managed-database.rules'
import { ManagedDatabaseStore } from '../../../database/repositories/managed-database.repository'
import { requireDatabaseBackupRoot } from '../../../database/services/database-backup.service'
import { ManagedDatabaseService } from '../../../database/services/managed-database/managed-database.service'

import {
    isOwnedPreviewMode,
    type PreviewRunDependency,
} from './preview-run.plan'

/** A database this run created; exactly what teardown/rollback may drop. */
export type PreviewDatabaseResource = {
    readonly databaseName: string
    /** The ledger's `resourceId` for a database dependency: the database it created. */
    readonly resourceId: string
    readonly containerId: string
}

export type PreviewDatabaseProvisioned = {
    readonly resource: PreviewDatabaseResource
    /** The env values the dependents receive (`{ DATABASE_URL: '…' }`). */
    readonly link: Record<string, string>
}

/** Everything a provision/release needs from the app context. */
export type PreviewDatabaseRequirements =
    | DockerEngine
    | ManagedDatabaseService
    | ManagedDatabaseStore
    | PlatformSecret
    | RuntimeDatabasePort
    | RuntimeDb

export type PreviewDatabaseServiceShape = {
    /** Null when the dependency is not an owned database: nothing is created. */
    readonly provision: (input: {
        readonly runId: string
        readonly projectId: string
        readonly dependency: PreviewRunDependency
    }) => Effect.Effect<
        PreviewDatabaseProvisioned | null,
        RuntimeInvalid,
        PreviewDatabaseRequirements
    >
    /** Drops the given databases, best-effort and in reverse creation order. */
    readonly release: (
        resources: readonly PreviewDatabaseResource[]
    ) => Effect.Effect<void, never, PreviewDatabaseRequirements>
}

function backupRoot(): string {
    return requireDatabaseBackupRoot()
}

const describe = (cause: unknown): string =>
    cause instanceof Error ? cause.message : String(cause)

export class PreviewDatabaseService extends Context.Service<
    PreviewDatabaseService,
    PreviewDatabaseServiceShape
>()('runtime/PreviewDatabaseService') {
    static readonly live = class PreviewDatabaseServiceImpl implements PreviewDatabaseServiceShape {
        provision(
            input: Parameters<PreviewDatabaseServiceShape['provision']>[0]
        ): ReturnType<PreviewDatabaseServiceShape['provision']> {
            return Effect.gen({ self: this }, function* () {
                const { dependency } = input
                if (
                    !shouldProvisionPreviewDatabase({
                        owned: isOwnedPreviewMode(dependency.mode),
                        kind: dependency.kind,
                        seed: dependency.seed,
                    })
                ) {
                    return null
                }
                if (!dependency.serviceId) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Preview dependency '${dependency.key}' is a database this run owns but names no serviceId to provision it from`,
                        })
                    )
                }

                const store = yield* ManagedDatabaseStore
                const databases = yield* ManagedDatabaseService
                const docker = yield* DockerEngine
                const secretService = yield* PlatformSecret

                const project = yield* store.list({
                    filter: {
                        projectId: { operator: 'eq', value: input.projectId },
                    },
                    limit: 200,
                    offset: 0,
                })
                const source = project.data.find(
                    (row) => row.serviceId === dependency.serviceId
                )
                if (!source) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Preview dependency '${dependency.key}' has no managed database to branch from; provision its database first`,
                        })
                    )
                }
                if (source.engine !== 'postgres') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Preview database branching supports Postgres; dependency '${dependency.key}' is '${source.engine}'`,
                        })
                    )
                }

                const databaseName =
                    dependency.resourceId ??
                    previewDatabaseName(input.runId, dependency.serviceId)
                if (!isPreviewDatabaseName(databaseName)) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `Preview resource '${databaseName}' is not a safe Postgres database name; it would be handed to a shell`,
                        })
                    )
                }
                const strategy = previewDatabaseSeedStrategy(dependency.seed)

                const { containerId } = yield* databases.findRunningContainer(
                    source.id
                )

                const runCommand = (
                    label: string,
                    cmd: readonly string[],
                    stdin?: string
                ) =>
                    docker.exec.run(containerId, [...cmd], stdin).pipe(
                        Effect.mapError(
                            (cause) =>
                                new RuntimeInvalid({
                                    reason: `${label} for preview database '${databaseName}' failed: ${describe(cause)}`,
                                })
                        )
                    )

                const resource: PreviewDatabaseResource = {
                    databaseName,
                    resourceId: databaseName,
                    containerId,
                }

                const create = previewDatabaseCreateCommand(databaseName)
                yield* runCommand(
                    'Creating the preview database',
                    create.cmd,
                    create.input
                )

                // Past the CREATE, a failure owns a database: drop it, then fail.
                return yield* Effect.gen({ self: this }, function* () {
                    if (strategy === 'schema') {
                        yield* runCommand(
                            'Copying the source schema',
                            previewDatabaseSchemaCopyCommand(databaseName)
                        )
                    } else if (strategy === 'latest-backup') {
                        const artifacts = yield* store.succeededArtifacts(
                            source.id
                        )
                        const artifact = artifacts.find(
                            (entry) => entry.storageKey !== null
                        )
                        const storageKey = artifact?.storageKey ?? null
                        if (!artifact || storageKey === null) {
                            return yield* Effect.fail(
                                new RuntimeInvalid({
                                    reason: `Preview dependency '${dependency.key}' has no completed backup artifact to restore`,
                                })
                            )
                        }
                        const secret = yield* secretService.get()
                        if (secret === null) {
                            return yield* Effect.fail(
                                new RuntimeInvalid({
                                    reason: 'The platform secret is unavailable; a preview backup cannot be decrypted',
                                })
                            )
                        }
                        const plaintext = yield* Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const sealed = await readFile(
                                    join(backupRoot(), storageKey),
                                    { signal }
                                )
                                signal.throwIfAborted()
                                return openBackup(sealed, secret)
                            },
                            catch: (cause) =>
                                cause instanceof
                                DatabaseBackupDestinationNotConfigured
                                    ? cause
                                    : new RuntimeInvalid({
                                          reason: `Backup '${artifact.id}' could not be opened: ${describe(cause)}`,
                                      }),
                        })
                        yield* runCommand(
                            'Restoring the latest backup',
                            previewDatabaseRestoreCommand(databaseName),
                            plaintext.toString('base64')
                        )
                    }

                    const credentials = yield* store.findCredentials(source.id)
                    if (credentials === null) {
                        return yield* Effect.fail(
                            new RuntimeInvalid({
                                reason: `Preview dependency '${dependency.key}' has no readable credentials`,
                            })
                        )
                    }
                    const url = databaseConnectionString({
                        engine: 'postgres',
                        host: managedDatabaseServiceName(
                            source.projectId,
                            source.name
                        ),
                        port: source.port,
                        databaseName,
                        username: source.username,
                        password: credentials.password,
                    })

                    return { resource, link: { DATABASE_URL: url } }
                }).pipe(
                    Effect.catch((error) =>
                        this.release([resource]).pipe(
                            Effect.andThen(Effect.fail(error))
                        )
                    )
                )
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof RuntimeInvalid
                        ? cause
                        : new RuntimeInvalid({
                              reason: `A preview database could not be provisioned: ${describe(cause)}`,
                          })
                )
            )
        }

        release(
            resources: readonly PreviewDatabaseResource[]
        ): ReturnType<PreviewDatabaseServiceShape['release']> {
            return Effect.gen({ self: this }, function* () {
                if (resources.length === 0) return
                const docker = yield* DockerEngine
                for (const resource of [...resources].reverse()) {
                    const drop = previewDatabaseDropCommand(
                        resource.databaseName
                    )
                    yield* docker.exec
                        .run(resource.containerId, [...drop.cmd], drop.input)
                        .pipe(
                            Effect.catch((cause) =>
                                Effect.logWarning(
                                    `Preview database '${resource.databaseName}' was not dropped: ${describe(cause)}`
                                )
                            )
                        )
                }
            })
        }
    }
}
