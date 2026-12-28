/**
 * FEAT-051 — what the database says must survive a cleanup.
 *
 * A running container protects its image and volumes by being in the engine
 * snapshot. A stopped container does not, so the newest successful deployment of
 * every service/environment, in-flight deployments and every managed database
 * are read here instead. Their images, volumes, container names and swarm
 * service-name prefixes become the keep-set the planner applies.
 */

import { desc, eq, notInArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    MANAGED_POSTGRES_IMAGE,
    MANAGED_POSTGRES_VOLUME_NAME,
    managedPostgresServiceName,
} from '@deployer/docker'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    MANAGED_DATABASE_OVERLAY,
    managedDatabaseServiceName,
} from '../../../../database/managed-database/managed-database.rules'

import type { CleanupProtectedResources } from './docker-cleanup.policy'

const TERMINAL_DEPLOYMENT_STATUSES = ['success', 'failed', 'cancelled'] as const

/** The digest-pinned image the release manifest's artifact recorded (same shape as image GC). */
function manifestArtifactImage(
    manifest: Record<string, unknown> | null
): string | null {
    const artifact = manifest?.artifact
    if (!isRecord(artifact)) return null
    const image = artifact.image
    return typeof image === 'string' && image.trim().length > 0
        ? image.trim()
        : null
}

export type DockerCleanupProtectedResourcesShape = {
    readonly collect: () => Effect.Effect<
        CleanupProtectedResources,
        StorageFailure,
        DatabasePort
    >
}

export class DockerCleanupProtectedResources extends Context.Service<
    DockerCleanupProtectedResources,
    DockerCleanupProtectedResourcesShape
>()('runtime/DockerCleanupProtectedResources') {
    static readonly live = class DockerCleanupProtectedResourcesImpl implements DockerCleanupProtectedResourcesShape {
        collect(): ReturnType<DockerCleanupProtectedResourcesShape['collect']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [latestSuccessful, active, databases] =
                            yield* Effect.all(
                                [
                                    db
                                        .selectDistinctOn(
                                            [
                                                deployments.serviceId,
                                                deployments.environment,
                                            ],
                                            {
                                                id: deployments.id,
                                                containerName:
                                                    deployments.containerName,
                                                containerImage:
                                                    deployments.containerImage,
                                                imageDigest:
                                                    deployments.imageDigest,
                                                releaseManifest:
                                                    deployments.releaseManifest,
                                            }
                                        )
                                        .from(deployments)
                                        .where(
                                            eq(deployments.status, 'success')
                                        )
                                        .orderBy(
                                            deployments.serviceId,
                                            deployments.environment,
                                            desc(deployments.createdAt)
                                        ),
                                    db
                                        .select({
                                            id: deployments.id,
                                            containerName:
                                                deployments.containerName,
                                            containerImage:
                                                deployments.containerImage,
                                            imageDigest:
                                                deployments.imageDigest,
                                            releaseManifest:
                                                deployments.releaseManifest,
                                        })
                                        .from(deployments)
                                        .where(
                                            notInArray(deployments.status, [
                                                ...TERMINAL_DEPLOYMENT_STATUSES,
                                            ])
                                        ),
                                    db
                                        .select({
                                            projectId:
                                                managedDatabases.projectId,
                                            name: managedDatabases.name,
                                            image: managedDatabases.image,
                                            volumeName:
                                                managedDatabases.volumeName,
                                        })
                                        .from(managedDatabases),
                                ],
                                { concurrency: 1 }
                            )

                        const imageReferences = new Set<string>()
                        const deploymentIds = new Set<string>()
                        const containerNames = new Set<string>()
                        const containerNamePrefixes = new Set<string>()
                        const volumeNames = new Set<string>()
                        const networkNames = new Set<string>()

                        const addImage = (value: string | null): void => {
                            const trimmed = value?.trim() ?? ''
                            if (trimmed.length > 0) imageReferences.add(trimmed)
                        }

                        for (const row of [...latestSuccessful, ...active]) {
                            addImage(row.containerImage)
                            addImage(row.imageDigest)
                            addImage(
                                manifestArtifactImage(row.releaseManifest ?? null)
                            )
                            deploymentIds.add(row.id)
                            const name = row.containerName?.trim() ?? ''
                            if (name.length > 0) containerNames.add(name)
                        }

                        for (const row of databases) {
                            addImage(row.image)
                            volumeNames.add(row.volumeName)
                            containerNamePrefixes.add(
                                managedDatabaseServiceName(row.projectId, row.name)
                            )
                        }

                        // The platform's own Postgres is provisioned from code, not a
                        // `managed_databases` row. Pin its image, volume and service name.
                        addImage(MANAGED_POSTGRES_IMAGE)
                        volumeNames.add(MANAGED_POSTGRES_VOLUME_NAME)
                        containerNamePrefixes.add(managedPostgresServiceName())
                        networkNames.add(MANAGED_DATABASE_OVERLAY)

                        return {
                            imageReferences: [...imageReferences],
                            deploymentIds: [...deploymentIds],
                            containerNames: [...containerNames],
                            containerNamePrefixes: [
                                ...containerNamePrefixes,
                            ],
                            volumeNames: [...volumeNames],
                            networkNames: [...networkNames],
                        }
                    })
                )
            })
        }
    }
}
