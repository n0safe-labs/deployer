import { randomUUID } from 'node:crypto'

import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { services } from '@deployer/schema/global/project/deployment'
import {
    environments,
    environmentVariables,
    secretScanFindings,
} from '@deployer/schema/global/project/environment'
import type { SecretFinding } from '@deployer/shared/core/modules/secrets/scan'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectDb } from '@project/core/database/project-db'

/**
 * The store behind E07 feature 3 (`.env` dry-run import + bulk delete).
 *
 * Values are sealed by the `encryptedText` codec on the
 * `environment_variables.value` column, exactly as in the environment-variable
 * store: this repository reads decrypted rows only inside the server process
 * and never returns a stored plaintext to a caller — the service layer
 * compares and reports states, not values.
 *
 * Writes (apply / bulk delete) run in ONE `ProjectDb.transaction` each, so a
 * refused or interrupted batch leaves no partial rows behind.
 */

export type EnvImportVariableRow = {
    id: string
    environmentId: string
    /** `null` = the shared environment layer; a service id = that service's row. */
    serviceId: string | null
    key: string
    value: string
    isSecret: boolean
    isDynamic: boolean
    template: string | null
    references: {
        type: 'project' | 'service' | 'environment' | 'database'
        id: string
        property: string
        path?: string
    }[]
}

export type EnvImportWrite = {
    key: string
    value: string
    isSecret: boolean
    /** The existing SERVICE-scoped row to update, or null to insert a new one. */
    existingServiceRowId: string | null
}

export type EnvImportAppliedRow = {
    id: string
    key: string
    serviceId: string | null
}

type Row = typeof environmentVariables.$inferSelect

function toRow(row: Row): EnvImportVariableRow {
    return {
        id: row.id,
        environmentId: row.environmentId,
        serviceId: row.serviceId ?? null,
        key: row.key,
        value: row.value,
        isSecret: row.isSecret,
        isDynamic: row.isDynamic,
        template: row.template,
        references: row.references ?? [],
    }
}

const orgScope = () =>
    eq(environmentVariables.organizationId, currentOrganizationId())

export class EnvImportRepositoryImpl {
    findService(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select({
                        id: services.id,
                        name: services.name,
                        projectId: services.projectId,
                    })
                    .from(services)
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
            )
            return row ?? null
        })
    }

    findEnvironmentProjectId(environmentId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .select({ projectId: environments.projectId })
                    .from(environments)
                    .where(eq(environments.id, environmentId))
                    .limit(1)
            )
            return row?.projectId ?? null
        })
    }

    /**
     * The two layers this service reads: shared environment rows first, then
     * this service's own rows, so a last-wins-by-key map gives the effective
     * (resolver) value. Plaintext stays inside the server.
     */
    findLayerRows(environmentId: string, serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const envRows = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            orgScope(),
                            isNull(environmentVariables.serviceId)
                        )
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            const serviceRows = yield* database.use((db) =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            ),
                            orgScope(),
                            eq(environmentVariables.serviceId, serviceId)
                        )
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            return [...envRows.map(toRow), ...serviceRows.map(toRow)]
        })
    }

    /** Every row of the environment (id/key/scope only matters are the referrer maps). */
    findEnvironmentRows(environmentId: string) {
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
                            orgScope()
                        )
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            return rows.map(toRow)
        })
    }

    findRowsByIds(environmentId: string, ids: readonly string[]) {
        return Effect.gen(function* () {
            if (ids.length === 0) return []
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
                            orgScope(),
                            inArray(environmentVariables.id, [...ids])
                        )
                    )
            )
            return rows.map(toRow)
        })
    }

    findServicesByIds(ids: readonly string[]) {
        return Effect.gen(function* () {
            const unique = [...new Set(ids)]
            if (unique.length === 0) return []
            const database = yield* ProjectDb
            return yield* database.use((db) =>
                db
                    .select({ id: services.id, name: services.name })
                    .from(services)
                    .where(inArray(services.id, unique))
            )
        })
    }

    /**
     * Referrer candidates for the bulk-delete scan.
     *
     * DB-side prefilter, deliberately over-inclusive (the service layer then
     * matches precisely): every dynamic row of the environment (its template
     * may reference a target even when its persisted `references` are stale)
     * PLUS rows whose `references` jsonb CONTAINS an entry matching a target
     * id, a target's service id, or a target key. The containment probes are
     * what migration 0229's GIN index on `environment_variables.references`
     * serves; without it every probe below is a seq scan of the table.
     */
    findReferrerCandidates(
        environmentId: string,
        targets: readonly {
            id: string
            key: string
            serviceId: string | null
        }[]
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const probes = targets.flatMap((target) => [
                { id: target.id },
                ...(target.serviceId !== null
                    ? [{ id: target.serviceId }]
                    : []),
                { property: target.key },
            ])
            const containment = probes.map(
                (probe) =>
                    sql`${environmentVariables.references} @> ${JSON.stringify([probe])}::jsonb`
            )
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
                            orgScope(),
                            or(
                                eq(environmentVariables.isDynamic, true),
                                ...containment
                            )
                        )
                    )
                    .orderBy(asc(environmentVariables.key))
            )
            return rows.map(toRow)
        })
    }

    /**
     * Apply confirmed import writes in ONE transaction. An existing
     * service row is updated in place (converted to a fixed literal: any
     * template, resolution outcome and persisted references are cleared so a
     * stale dynamic reading can never be served as the new value); every
     * other confirmed key inserts a new service-scoped row. The shared
     * environment layer is never written by an import.
     */
    applyImport(
        environmentId: string,
        serviceId: string,
        actorId: string,
        writes: readonly EnvImportWrite[]
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const applied = yield* database.transaction(
                Effect.gen(function* () {
                    const out: EnvImportAppliedRow[] = []
                    for (const write of writes) {
                        const existingId = write.existingServiceRowId
                        if (existingId !== null) {
                            yield* database.use((tx) =>
                                tx
                                    .update(environmentVariables)
                                    .set({
                                        value: write.value,
                                        isSecret: write.isSecret,
                                        isDynamic: false,
                                        template: null,
                                        resolutionStatus: 'resolved',
                                        resolvedValue: null,
                                        resolutionError: null,
                                        lastResolved: null,
                                        references: [],
                                        updatedAt: new Date(),
                                    })
                                    .where(
                                        and(
                                            eq(
                                                environmentVariables.id,
                                                existingId
                                            ),
                                            eq(
                                                environmentVariables.environmentId,
                                                environmentId
                                            ),
                                            eq(
                                                environmentVariables.serviceId,
                                                serviceId
                                            ),
                                            orgScope()
                                        )
                                    )
                            )
                            out.push({
                                id: existingId,
                                key: write.key,
                                serviceId,
                            })
                            continue
                        }
                        const id = randomUUID()
                        yield* database.use((tx) =>
                            tx.insert(environmentVariables).values({
                                id,
                                organizationId: currentOrganizationId(),
                                environmentId,
                                serviceId,
                                key: write.key,
                                value: write.value,
                                isSecret: write.isSecret,
                                isDynamic: false,
                                template: null,
                                resolutionStatus: 'resolved',
                                references: [],
                                createdBy: actorId,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                        )
                        out.push({ id, key: write.key, serviceId })
                    }
                    return out
                })
            )
            return applied
        })
    }

    /** Delete the given rows of this environment in ONE transaction. */
    deleteVariables(environmentId: string, ids: readonly string[]) {
        return Effect.gen(function* () {
            if (ids.length === 0) return
            const database = yield* ProjectDb
            yield* database.transaction(
                Effect.gen(function* () {
                    yield* database.use((tx) =>
                        tx
                            .delete(environmentVariables)
                            .where(
                                and(
                                    eq(
                                        environmentVariables.environmentId,
                                        environmentId
                                    ),
                                    orgScope(),
                                    inArray(environmentVariables.id, [...ids])
                                )
                            )
                    )
                })
            )
        })
    }

    /** Record scan findings; matched text never reaches the findings table. */
    recordScanFindings(
        environmentId: string,
        variable: { id: string | null; key: string; serviceId: string | null },
        findings: readonly SecretFinding[],
        policy: 'recorded' | 'redacted',
        source: 'env-write'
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
}

export type EnvImportRepositoryShape = EnvImportRepositoryImpl

/** Effect key = NestJS token. */
export class EnvImportRepository extends Context.Service<
    EnvImportRepository,
    EnvImportRepositoryShape
>()('project/EnvImportRepository') {
    static readonly live: EnvImportRepositoryShape =
        new EnvImportRepositoryImpl()
}
