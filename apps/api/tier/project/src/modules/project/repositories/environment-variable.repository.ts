import { randomUUID } from 'node:crypto'

import { asc, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    services,
    serviceDependencies,
} from '@deployer/nest-schema/global/project/deployment'
import { environmentVariables } from '@deployer/nest-schema/global/project/environment'
import {
    readServiceDependencyTargetConfig,
    type ServiceDependencyTargetConfig,
} from '@deployer/project-contracts/modules/service/dependencies/shared'

import { ProjectDb } from '@project/core/database/project-db'

export type EnvironmentVariableRecord = {
    id: string
    key: string
    value: string
    isSecret: boolean
    /** PROJ-034: the preview override, decrypted by the schema codec. */
    previewValue: string | null
    /** PROJ-034: only preview environments receive the row. */
    isPreview: boolean
    description: string | null
}

export type EnvironmentVariableWrite = {
    key: string
    value: string
    isSecret: boolean
    /** PROJ-034: `null` = no override (the caller resolves a keep). */
    previewValue?: string | null
    /** PROJ-034: only preview environments receive the row. */
    isPreview?: boolean
    description?: string | null
}

export type EnvironmentDependencyEdge = {
    dependsOnServiceId: string
    isRequired: boolean
    targetConfig: ServiceDependencyTargetConfig
}

/** A service, narrowed to what the env resolver needs to build a dependency link. */
export type EnvServiceRecord = {
    id: string
    name: string
    projectId: string
    port: number | null
    customDomains: string[]
    environmentVariables: Record<string, string> | null
    /** Keys of `environmentVariables` that are write-only (PROJ-021). */
    secretEnvironmentVariables: string[] | null
    /** PROJ-025: `key → build|runtime|both`; absent = `runtime`. */
    environmentVariableScopes: Record<
        string,
        'build' | 'runtime' | 'both'
    > | null
}

/** Drizzle implementation of the per-environment variable store (PROJ-024). */
export class EnvironmentVariableStoreImpl {
    /** The environment layer, decrypted by the schema codec on read. */
    findByEnvironment(environmentId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        eq(environmentVariables.environmentId, environmentId)
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            return rows.map((row): EnvironmentVariableRecord => ({
                id: row.id,
                key: row.key,
                value: row.value,
                isSecret: row.isSecret,
                previewValue: row.previewValue,
                isPreview: row.isPreview,
                description: row.description,
            }))
        })
    }

    /**
     * Replace the environment layer. The values are encrypted by the schema
     * codec on write; this store never sees the plaintext format.
     */
    replaceForEnvironment(
        environmentId: string,
        variables: readonly EnvironmentVariableWrite[],
        actorId: string
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.transaction(
                Effect.gen(function* () {
                    const existing = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(environmentVariables)
                            .where(
                                eq(
                                    environmentVariables.environmentId,
                                    environmentId
                                )
                            )
                    )
                    const byKey = new Map(existing.map((row) => [row.key, row]))

                    for (const variable of variables) {
                        const current = byKey.get(variable.key)
                        if (current) {
                            yield* database.use((tx) =>
                                tx
                                    .update(environmentVariables)
                                    .set({
                                        value: variable.value,
                                        isSecret: variable.isSecret,
                                        previewValue:
                                            variable.previewValue ?? null,
                                        isPreview: variable.isPreview ?? false,
                                        description:
                                            variable.description ?? null,
                                        updatedAt: new Date(),
                                    })
                                    .where(
                                        eq(environmentVariables.id, current.id)
                                    )
                            )
                            byKey.delete(variable.key)
                            continue
                        }
                        yield* database.use((tx) =>
                            tx.insert(environmentVariables).values({
                                id: randomUUID(),
                                environmentId,
                                key: variable.key,
                                value: variable.value,
                                isSecret: variable.isSecret,
                                previewValue: variable.previewValue ?? null,
                                isPreview: variable.isPreview ?? false,
                                description: variable.description ?? null,
                                createdBy: actorId,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                        )
                    }

                    // A replace removes keys omitted from the payload.
                    const stale = [...byKey.values()].map((row) => row.id)
                    if (stale.length > 0) {
                        yield* database.use((tx) =>
                            tx
                                .delete(environmentVariables)
                                .where(inArray(environmentVariables.id, stale))
                        )
                    }

                    return yield* database.use((tx) =>
                        tx
                            .select()
                            .from(environmentVariables)
                            .where(
                                eq(
                                    environmentVariables.environmentId,
                                    environmentId
                                )
                            )
                            .orderBy(asc(environmentVariables.key))
                    )
                })
            )
            return rows.map((row): EnvironmentVariableRecord => ({
                id: row.id,
                key: row.key,
                value: row.value,
                isSecret: row.isSecret,
                previewValue: row.previewValue,
                isPreview: row.isPreview,
                description: row.description,
            }))
        })
    }

    /** One service, for the resolver's dependency links. */
    findService(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select({
                        id: services.id,
                        name: services.name,
                        projectId: services.projectId,
                        port: services.port,
                        customDomains: services.customDomains,
                        environmentVariables: services.environmentVariables,
                        secretEnvironmentVariables:
                            services.secretEnvironmentVariables,
                        environmentVariableScopes:
                            services.environmentVariableScopes,
                    })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
            )
            if (!row) return null
            return {
                ...row,
                customDomains: row.customDomains ?? [],
            } satisfies EnvServiceRecord
        })
    }

    /** The service's dependency edges, with the PROJ-164 per-edge policy. */
    findDependencyEdges(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select({
                        dependsOnServiceId:
                            serviceDependencies.dependsOnServiceId,
                        isRequired: serviceDependencies.isRequired,
                        targetConfig: serviceDependencies.targetConfig,
                    })
                    .from(serviceDependencies)
                    .where(eq(serviceDependencies.serviceId, serviceId))
            )
            return rows.map((row): EnvironmentDependencyEdge => ({
                dependsOnServiceId: row.dependsOnServiceId,
                isRequired: row.isRequired,
                targetConfig: readServiceDependencyTargetConfig(
                    row.targetConfig
                ),
            }))
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type EnvironmentVariableStoreShape = EnvironmentVariableStoreImpl

/** Effect key = NestJS token. */
export class EnvironmentVariableStore extends Context.Service<
    EnvironmentVariableStore,
    EnvironmentVariableStoreShape
>()('project/EnvironmentVariableStore') {
    static readonly live: EnvironmentVariableStoreShape =
        new EnvironmentVariableStoreImpl()
}
