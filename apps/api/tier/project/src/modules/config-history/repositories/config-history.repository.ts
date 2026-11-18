import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    configRevisions,
} from '@deployer/nest-schema/global/project/config-revision'
import {
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { environments } from '@deployer/nest-schema/global/project/environment'

import { DatabasePort } from '@project/core/database/database.port'

import { redactedPaths, restoreWithRedaction } from '../domain/config-snapshot'
import {
    snapshotEnvironment,
    snapshotProject,
    snapshotService,
} from '../domain/config-snapshots'

export type ConfigResourceType = 'project' | 'service' | 'environment'

/** The insert shape of each table, for the restore casts. */
type ServiceInsert = typeof services.$inferInsert
type ProjectInsert = typeof projects.$inferInsert
type EnvironmentInsert = typeof environments.$inferInsert

export type ConfigRevisionAppend = {
    resourceType: ConfigResourceType
    resourceId: string
    /** Redacted canonical config — see `config-snapshot.ts`. */
    snapshot: Record<string, unknown>
    snapshotHash: string
    /** The resource's previous revision, when there is one. */
    parentRevisionId: string | null
    operation: 'apply' | 'rollback'
    /** For a rollback: the revision id that was re-applied. */
    rollbackOf: string | null
    actorId: string
}

export type ConfigRestoreOutcome = {
    /** Paths whose stored value is redacted: left at their current value. */
    skipped: string[]
}

/** The value to write for one column: history when readable, live when redacted. */
function restored<T>(value: unknown, current: T): T {
    return restoreWithRedaction(value, current) as T
}

/**
 * The dashboard half of the config ledger (PROJ-029).
 *
 * It reads the live row to build a snapshot (so a snapshot can never disagree
 * with what was written) and writes a snapshot back on rollback. Both are
 * Drizzle-only: the "which secret is which" policy and the diff are pure
 * functions in `domain/`.
 */
class ConfigRevisionStoreImpl {
    /** The current config snapshot of a resource, or null when it is gone. */
    capture(resourceType: ConfigResourceType, resourceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            if (resourceType === 'project') {
                const [row] = yield* Effect.promise(() =>
                    db
                        .select()
                        .from(projects)
                        .where(eq(projects.id, resourceId))
                        .limit(1)
                )
                return row ? snapshotProject(row) : null
            }
            if (resourceType === 'service') {
                const [row] = yield* Effect.promise(() =>
                    db
                        .select()
                        .from(services)
                        .where(eq(services.id, resourceId))
                        .limit(1)
                )
                return row ? snapshotService(row) : null
            }
            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(environments)
                    .where(eq(environments.id, resourceId))
                    .limit(1)
            )
            return row ? snapshotEnvironment(row) : null
        })
    }

    append(input: ConfigRevisionAppend) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .insert(configRevisions)
                    .values({
                        source: 'dashboard',
                        resourceType: input.resourceType,
                        resourceId: input.resourceId,
                        snapshot: input.snapshot,
                        snapshotHash: input.snapshotHash,
                        parentRevisionId: input.parentRevisionId,
                        operation: input.operation,
                        rollbackOf: input.rollbackOf,
                        appliedBy: input.actorId,
                    })
                    .returning()
            )
            if (!row) {
                throw new Error('config revision insert returned no row')
            }
            return row
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(configRevisions)
                    .where(eq(configRevisions.id, id))
                    .limit(1)
            )
            return row ?? null
        })
    }

    /** The newest revision of one resource — the chain head. */
    latestFor(resourceType: ConfigResourceType, resourceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(configRevisions)
                    .where(
                        and(
                            eq(configRevisions.resourceType, resourceType),
                            eq(configRevisions.resourceId, resourceId)
                        )
                    )
                    .orderBy(desc(configRevisions.appliedAt))
                    .limit(1)
            )
            return row ?? null
        })
    }

    /** The revisions of one resource, newest first (PROJ-029 read surface). */
    listFor(
        resourceType: ConfigResourceType,
        resourceId: string,
        limit: number
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* Effect.promise(() =>
                db
                    .select()
                    .from(configRevisions)
                    .where(
                        and(
                            eq(configRevisions.resourceType, resourceType),
                            eq(configRevisions.resourceId, resourceId)
                        )
                    )
                    .orderBy(desc(configRevisions.appliedAt))
                    .limit(limit)
            )
        })
    }

    /**
     * Write a snapshot back over the live row. A redacted leaf is left at its
     * current value (returned as `skipped`); everything else is restored as-of
     * that revision, including removals.
     */
    restore(
        resourceType: ConfigResourceType,
        resourceId: string,
        snapshot: Record<string, unknown>
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const skipped = redactedPaths(snapshot)

            if (resourceType === 'project') {
                const [row] = yield* Effect.promise(() =>
                    db
                        .select()
                        .from(projects)
                        .where(eq(projects.id, resourceId))
                        .limit(1)
                )
                if (!row) return null
                yield* Effect.promise(() =>
                    db
                        .update(projects)
                        .set({
                            name: restored(snapshot.name, row.name),
                            description: restored(
                                snapshot.description,
                                row.description
                            ),
                            baseDomain: restored(
                                snapshot.baseDomain,
                                row.baseDomain
                            ),
                            network: restored(
                                snapshot.network,
                                row.network
                            ) as ProjectInsert['network'],
                            settings: restored(
                                snapshot.settings,
                                row.settings
                            ) as ProjectInsert['settings'],
                            updatedAt: new Date(),
                        })
                        .where(eq(projects.id, resourceId))
                )
                return { skipped } satisfies ConfigRestoreOutcome
            }

            if (resourceType === 'service') {
                const [row] = yield* Effect.promise(() =>
                    db
                        .select()
                        .from(services)
                        .where(eq(services.id, resourceId))
                        .limit(1)
                )
                if (!row) return null
                yield* Effect.promise(() =>
                    db
                        .update(services)
                        .set({
                            name: restored(snapshot.name, row.name),
                            description: restored(
                                snapshot.description,
                                row.description
                            ),
                            providerId: restored(
                                snapshot.providerId,
                                row.providerId
                            ) as ServiceInsert['providerId'],
                            providerConfig: restored(
                                snapshot.providerConfig,
                                row.providerConfig
                            ) as ServiceInsert['providerConfig'],
                            builderId: restored(
                                snapshot.builderId,
                                row.builderId
                            ) as ServiceInsert['builderId'],
                            builderConfig: restored(
                                snapshot.builderConfig,
                                row.builderConfig
                            ) as ServiceInsert['builderConfig'],
                            port: restored(snapshot.port, row.port),
                            environmentVariables: restored(
                                snapshot.environmentVariables,
                                row.environmentVariables
                            ) as ServiceInsert['environmentVariables'],
                            secretEnvironmentVariables: restored(
                                snapshot.secretEnvironmentVariables,
                                row.secretEnvironmentVariables
                            ) as ServiceInsert['secretEnvironmentVariables'],
                            resourceLimits: restored(
                                snapshot.resourceLimits,
                                row.resourceLimits
                            ) as ServiceInsert['resourceLimits'],
                            healthCheckPath: restored(
                                snapshot.healthCheckPath,
                                row.healthCheckPath
                            ),
                            healthCheckInterval: restored(
                                snapshot.healthCheckInterval,
                                row.healthCheckInterval
                            ),
                            healthCheckTimeout: restored(
                                snapshot.healthCheckTimeout,
                                row.healthCheckTimeout
                            ),
                            healthCheckRetries: restored(
                                snapshot.healthCheckRetries,
                                row.healthCheckRetries
                            ),
                            customDomains: restored(
                                snapshot.customDomains,
                                row.customDomains
                            ) as ServiceInsert['customDomains'],
                            network: restored(
                                snapshot.network,
                                row.network
                            ) as ServiceInsert['network'],
                            preview: restored(
                                snapshot.preview,
                                row.preview
                            ) as ServiceInsert['preview'],
                            updatedAt: new Date(),
                        })
                        .where(eq(services.id, resourceId))
                )
                return { skipped } satisfies ConfigRestoreOutcome
            }

            const [row] = yield* Effect.promise(() =>
                db
                    .select()
                    .from(environments)
                    .where(eq(environments.id, resourceId))
                    .limit(1)
            )
            if (!row) return null
            yield* Effect.promise(() =>
                db
                    .update(environments)
                    .set({
                        name: restored(snapshot.name, row.name),
                        kind: restored(
                            snapshot.kind,
                            row.kind
                        ) as EnvironmentInsert['kind'],
                        description: restored(
                            snapshot.description,
                            row.description
                        ),
                        isActive: restored(snapshot.isActive, row.isActive),
                        rules: restored(
                            snapshot.rules,
                            row.rules
                        ) as EnvironmentInsert['rules'],
                        trigger: restored(
                            snapshot.trigger,
                            row.trigger
                        ) as EnvironmentInsert['trigger'],
                        domainConfig: restored(
                            snapshot.domainConfig,
                            row.domainConfig
                        ) as EnvironmentInsert['domainConfig'],
                        networkConfig: restored(
                            snapshot.networkConfig,
                            row.networkConfig
                        ) as EnvironmentInsert['networkConfig'],
                        deploymentConfig: restored(
                            snapshot.deploymentConfig,
                            row.deploymentConfig
                        ) as EnvironmentInsert['deploymentConfig'],
                        resourceLimits: restored(
                            snapshot.resourceLimits,
                            row.resourceLimits
                        ) as EnvironmentInsert['resourceLimits'],
                        previewSettings: restored(
                            snapshot.previewSettings,
                            row.previewSettings
                        ) as EnvironmentInsert['previewSettings'],
                        updatedAt: new Date(),
                    })
                    .where(eq(environments.id, resourceId))
            )
            return { skipped } satisfies ConfigRestoreOutcome
        })
    }
}

export type ConfigRevisionStoreShape = ConfigRevisionStoreImpl

/** Effect key = NestJS token. */
export class ConfigRevisionStore extends Context.Service<
    ConfigRevisionStore,
    ConfigRevisionStoreShape
>()('project/ConfigRevisionStore') {
    static readonly live: ConfigRevisionStoreShape =
        new ConfigRevisionStoreImpl()
}
