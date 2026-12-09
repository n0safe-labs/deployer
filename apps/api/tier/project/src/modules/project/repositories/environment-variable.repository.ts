import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    services,
    serviceDependencies,
} from '@deployer/nest-schema/global/project/deployment'
import {
    environmentVariables,
    secretScanFindings,
} from '@deployer/nest-schema/global/project/environment'
import {
    readServiceDependencyTargetConfig,
    type ServiceDependencyTargetConfig,
} from '@deployer/project-contracts/modules/service/dependencies/shared'
import type { SecretFinding } from '@deployer/shared/core/modules/secrets/scan'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectDb } from '@project/core/database/project-db'

import type { DynamicVariableReference } from '../domain/dynamic-variable-template'

export type EnvironmentVariableRecord = {
    id: string
    /** `null` = the environment layer; a service id = that service's override. */
    serviceId: string | null
    key: string
    value: string
    isSecret: boolean
    /** PROJ-034: the preview override, decrypted by the schema codec. */
    previewValue: string | null
    /** PROJ-034: only preview environments receive the row. */
    isPreview: boolean
    description: string | null
    /** The row's value is a `${{ … }}` template, resolved server-side. */
    isDynamic: boolean
    /** The template; `null` for a fixed value. */
    template: string | null
    /** The outcome of the last resolution attempt. */
    resolutionStatus: 'pending' | 'resolved' | 'failed'
    resolutionError: string | null
    /** When the row last resolved successfully; `null` if never (or a failure). */
    lastResolved: Date | null
    /** The expanded value, decrypted by the schema codec. Never leaves the server. */
    resolvedValue: string | null
    /** The dependency list, in first-appearance order. */
    references: DynamicVariableReference[]
    /** The active secret generation. */
    secretVersion: number
    /** The retained generation, decrypted by the codec; `null` when none overlaps. */
    previousValue: string | null
    previousVersion: number | null
    /** When the active generation replaced the previous one. */
    rotatedAt: Date | null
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
    /** Dynamic variables: the stored `value` is ignored once a template resolves. */
    isDynamic?: boolean
    /** The `${{ … }}` template; absent/`null` = a fixed value. */
    template?: string | null
}

/** The fields a per-row PATCH may set; absent = keep the stored value. */
export type EnvironmentVariablePatch = {
    key?: string
    value?: string
    isSecret?: boolean
    /** `null` clears it; absent keeps it. */
    description?: string | null
    isDynamic?: boolean
    /** `null` clears it; absent keeps it. */
    template?: string | null
}

/** A selected `environment_variables` row → the store's plain record. */
function toRecord(
    row: typeof environmentVariables.$inferSelect
): EnvironmentVariableRecord {
    return {
        id: row.id,
        serviceId: row.serviceId ?? null,
        key: row.key,
        value: row.value,
        isSecret: row.isSecret,
        previewValue: row.previewValue,
        isPreview: row.isPreview,
        description: row.description,
        isDynamic: row.isDynamic,
        template: row.template,
        // The column default is `'resolved'`; a legacy row selected before the
        // default backfilled still reads as resolved rather than pending.
        resolutionStatus: row.resolutionStatus ?? 'resolved',
        resolutionError: row.resolutionError,
        lastResolved: row.lastResolved,
        resolvedValue: row.resolvedValue,
        references: row.references ?? [],
        secretVersion: row.secretVersion,
        previousValue: row.previousValue,
        previousVersion: row.previousVersion,
        rotatedAt: row.rotatedAt,
    }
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
    /**
     * Rows of an environment, decrypted by the schema codec on read.
     *
     * With no `serviceId`, every row is returned (the BFF needs the service
     * column to scope its own screens). `null` selects only the environment
     * layer; a service id selects the environment layer plus that service's
     * overrides — the exact set the resolver merges for that workload.
     */
    findByEnvironment(environmentId: string, serviceId?: string | null) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            ),
                            ...(serviceId === undefined
                                ? []
                                : serviceId === null
                                  ? [isNull(environmentVariables.serviceId)]
                                  : [
                                        inArray(
                                            environmentVariables.serviceId,
                                            [serviceId]
                                        ),
                                    ])
                        )
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            return rows.map(toRecord)
        })
    }

    /** Rows for exactly one scope: the environment layer or one service. */
    findByScope(environmentId: string, serviceId: string | null) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            ),
                            serviceId === null
                                ? isNull(environmentVariables.serviceId)
                                : eq(environmentVariables.serviceId, serviceId)
                        )
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            return rows.map(toRecord)
        })
    }

    /** One row of THIS environment: a guessed id cannot cross environments. */
    findById(environmentId: string, variableId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            return row ? toRecord(row) : null
        })
    }

    /** Insert one row. The value is encrypted by the schema codec on write. */
    create(
        environmentId: string,
        variable: EnvironmentVariableWrite,
        actorId: string,
        serviceId: string | null = null
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const isDynamic = variable.isDynamic ?? false
            const [row] = yield* database.use((db) =>
                db
                    .insert(environmentVariables)
                    .values({
                        id: randomUUID(),
                        organizationId: currentOrganizationId(),
                        environmentId,
                        serviceId,
                        key: variable.key,
                        value: variable.value,
                        isSecret: variable.isSecret,
                        previewValue: variable.previewValue ?? null,
                        isPreview: variable.isPreview ?? false,
                        description: variable.description ?? null,
                        isDynamic,
                        template: variable.template ?? null,
                        // A fresh dynamic row has never been resolved; a fixed
                        // row takes the column default (`'resolved'`).
                        ...(isDynamic
                            ? {
                                  resolutionStatus: 'pending',
                                  resolvedValue: null,
                                  resolutionError: null,
                                  lastResolved: null,
                              }
                            : {}),
                        createdBy: actorId,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
            )
            return row ? toRecord(row) : null
        })
    }

    /**
     * Patch one row. An absent field keeps the stored value — the only way for a
     * client to edit a secret it never received.
     */
    update(
        environmentId: string,
        variableId: string,
        patch: EnvironmentVariablePatch
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [current] = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            if (!current) return null

            const updates: Partial<typeof environmentVariables.$inferInsert> = {
                updatedAt: new Date(),
            }
            if (patch.key !== undefined) updates.key = patch.key
            if (patch.value !== undefined) updates.value = patch.value
            if (patch.isSecret !== undefined) updates.isSecret = patch.isSecret
            if (patch.description !== undefined)
                updates.description = patch.description
            if (patch.isDynamic !== undefined)
                updates.isDynamic = patch.isDynamic
            if (patch.template !== undefined) updates.template = patch.template

            // Switching a row between fixed and dynamic (or changing its
            // template) invalidates the stored outcome: a resolved value of the
            // OLD template must not be served as this row's value.
            const isDynamic = patch.isDynamic ?? current.isDynamic
            const template =
                patch.template !== undefined ? patch.template : current.template
            if (
                isDynamic !== current.isDynamic ||
                template !== current.template
            ) {
                updates.resolutionStatus = 'pending'
                updates.resolvedValue = null
                updates.resolutionError = null
                updates.lastResolved = null
            }

            const [row] = yield* database.use((db) =>
                db
                    .update(environmentVariables)
                    .set(updates)
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .returning()
            )
            return row ? toRecord(row) : null
        })
    }

    /**
     * Move the active value into the previous generation and store `value` as
     * the new one. `keepPrevious: false` replaces a still-pending overlap.
     */
    rotate(
        environmentId: string,
        variableId: string,
        input: {
            value: string
            keepPrevious: boolean
            rotatedAt: Date
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [current] = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
            )
            if (!current) return null

            const version = current.secretVersion
            const [row] = yield* database.use((db) =>
                db
                    .update(environmentVariables)
                    .set({
                        value: input.value,
                        previousValue: input.keepPrevious
                            ? current.value
                            : null,
                        previousVersion: input.keepPrevious ? version : null,
                        secretVersion: version + 1,
                        rotatedAt: input.rotatedAt,
                        updatedAt: input.rotatedAt,
                    })
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .returning()
            )
            return row ? toRecord(row) : null
        })
    }

    /**
     * Retire a pending previous generation after a successful deployment of the
     * row's scope. The active value is untouched.
     */
    clearPreviousGeneration(environmentId: string, variableId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .update(environmentVariables)
                    .set({
                        previousValue: null,
                        previousVersion: null,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .returning()
            )
            return row ? toRecord(row) : null
        })
    }

    /**
     * Record what the scanner found. The matched text never reaches this table:
     * only the provider, confidence, preview and fingerprint do.
     */
    recordScanFindings(
        environmentId: string,
        variable: {
            id: string | null
            key: string
            serviceId: string | null
        },
        findings: readonly SecretFinding[],
        policy: 'blocked' | 'redacted' | 'recorded',
        source: 'env-write' | 'env-rotate'
    ) {
        return Effect.gen(function* () {
            if (findings.length === 0) return
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db.insert(secretScanFindings).values(
                    findings.map((finding) => ({
                        id: randomUUID(),
                        environmentId,
                        serviceId: variable.serviceId,
                        variableId: variable.id,
                        key: variable.key,
                        provider: finding.provider,
                        confidence: finding.confidence,
                        preview: finding.preview,
                        fingerprint: finding.fingerprint,
                        policy,
                        source,
                        detectedAt: new Date(),
                    }))
                )
            )
        })
    }

    /** Remove one row, scoped to its environment. */
    delete(environmentId: string, variableId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .delete(environmentVariables)
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
            )
        })
    }

    /**
     * Persist the outcome of a resolution.
     *
     * `resolvedValue` is sealed by the schema codec, exactly like `value`: a
     * resolved dynamic row is usually the credential the template expanded to.
     * `lastResolved` is the success timestamp only — a failure clears it, so the
     * editor can say "never resolved" without reading the error.
     */
    updateResolution(
        environmentId: string,
        variableId: string,
        resolution: {
            status: 'pending' | 'resolved' | 'failed'
            value: string | null
            error: string | null
            references: DynamicVariableReference[]
        }
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const now = new Date()
            const [row] = yield* database.use((db) =>
                db
                    .update(environmentVariables)
                    .set({
                        resolutionStatus: resolution.status,
                        resolvedValue: resolution.value,
                        resolutionError: resolution.error,
                        references: resolution.references,
                        lastResolved:
                            resolution.status === 'resolved' ? now : null,
                        updatedAt: now,
                    })
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            eq(
                                environmentVariables.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .returning()
            )
            return row ? toRecord(row) : null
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
                                and(
                                    eq(
                                        environmentVariables.environmentId,
                                        environmentId
                                    ),
                                    eq(
                                        environmentVariables.organizationId,
                                        currentOrganizationId()
                                    ),
                                    // A bulk replace is the ENVIRONMENT editor's
                                    // operation; service-scoped rows are not its
                                    // to delete.
                                    isNull(environmentVariables.serviceId)
                                )
                            )
                    )
                    const byKey = new Map(existing.map((row) => [row.key, row]))

                    for (const variable of variables) {
                        const current = byKey.get(variable.key)
                        const isDynamic = variable.isDynamic ?? false
                        const template = variable.template ?? null
                        // A changed template (or a switch to/from dynamic) makes
                        // the stored outcome stale, exactly as in `update`.
                        const staleResolution =
                            current !== undefined &&
                            (current.isDynamic !== isDynamic ||
                                current.template !== template)
                        const resolutionReset = {
                            resolutionStatus: 'pending' as const,
                            resolvedValue: null,
                            resolutionError: null,
                            lastResolved: null,
                        }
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
                                        isDynamic,
                                        template,
                                        ...(staleResolution
                                            ? resolutionReset
                                            : {}),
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
                            tx
                            .insert(environmentVariables)
                            .values({
                                id: randomUUID(),
                                organizationId: currentOrganizationId(),
                                environmentId,
                                serviceId: null,
                                key: variable.key,
                                value: variable.value,
                                isSecret: variable.isSecret,
                                previewValue: variable.previewValue ?? null,
                                isPreview: variable.isPreview ?? false,
                                description: variable.description ?? null,
                                isDynamic,
                                template,
                                ...(isDynamic ? resolutionReset : {}),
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
                                and(
                                    eq(
                                        environmentVariables.environmentId,
                                        environmentId
                                    ),
                                    eq(
                                        environmentVariables.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .orderBy(asc(environmentVariables.key))
                    )
                })
            )
            return rows.map(toRecord)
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
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(
                                services.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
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
