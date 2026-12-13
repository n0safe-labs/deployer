import { and, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { environmentMatrixRows } from '@deployer/schema/global/project/environment-matrix'

import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

/**
 * `environment_matrix_rows` — the SHAPE of one key per environment.
 *
 * There is no value column: a plaintext value lives on
 * `environment_variables` (sealed by its codec) and a secret cell points at a
 * `secret_references` name. Writes here therefore never carry a value, which is
 * what keeps a metadata upsert from becoming a second secret store.
 */

export type EnvironmentMatrixRecord = {
    id: string
    projectId: string
    environmentId: string
    key: string
    scope: 'runtime' | 'build' | 'both'
    required: boolean
    valueType: 'string' | 'number' | 'boolean' | 'url'
    allowedValues: string[]
    secretRef: string | null
    description: string | null
}

export type EnvironmentMatrixWrite = {
    key: string
    scope: 'runtime' | 'build' | 'both'
    required: boolean
    valueType: 'string' | 'number' | 'boolean' | 'url'
    allowedValues: string[]
    secretRef: string | null
    description: string | null
}

const matrixColumns = {
    id: environmentMatrixRows.id,
    projectId: environmentMatrixRows.projectId,
    environmentId: environmentMatrixRows.environmentId,
    key: environmentMatrixRows.key,
    scope: environmentMatrixRows.scope,
    required: environmentMatrixRows.required,
    valueType: environmentMatrixRows.valueType,
    allowedValues: environmentMatrixRows.allowedValues,
    secretRef: environmentMatrixRows.secretRef,
    description: environmentMatrixRows.description,
} as const

export class EnvironmentMatrixRepositoryImpl {
    listByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select(matrixColumns)
                    .from(environmentMatrixRows)
                    .where(eq(environmentMatrixRows.projectId, projectId))
                return rows.map(toRecord)
            })
        })
    }

    listByEnvironment(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select(matrixColumns)
                    .from(environmentMatrixRows)
                    .where(
                        eq(environmentMatrixRows.environmentId, environmentId)
                    )
                return rows.map(toRecord)
            })
        })
    }

    /**
     * Upsert every desired row for one environment.
     *
     * The unique index on `(environment_id, key)` makes "write the declaration"
     * one statement per row, so two concurrent saves converge on the last
     * writer instead of inserting a duplicate key.
     */
    replaceEnvironmentRows(
        projectId: string,
        environmentId: string,
        rows: readonly EnvironmentMatrixWrite[],
        actorId: string | null
    ) {
        return Effect.gen(function* () {
            if (rows.length === 0) return
            const database = yield* ProjectDb
            for (const row of rows) {
                yield* database.use((db) =>
                    db
                        .insert(environmentMatrixRows)
                        .values({
                            projectId,
                            environmentId,
                            key: row.key,
                            scope: row.scope,
                            required: row.required,
                            valueType: row.valueType,
                            allowedValues: [...row.allowedValues],
                            secretRef: row.secretRef,
                            description: row.description,
                            ...(actorId === null ? {} : { createdBy: actorId }),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .onConflictDoUpdate({
                            target: [
                                environmentMatrixRows.environmentId,
                                environmentMatrixRows.key,
                            ],
                            set: {
                                scope: row.scope,
                                required: row.required,
                                valueType: row.valueType,
                                allowedValues: [...row.allowedValues],
                                secretRef: row.secretRef,
                                description: row.description,
                                updatedAt: new Date(),
                            },
                        })
                )
            }
        })
    }

    /** Remove the declarations a save no longer declares. A variable row is never touched. */
    deleteByKeys(environmentId: string, keys: readonly string[]) {
        return Effect.gen(function* () {
            if (keys.length === 0) return
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .delete(environmentMatrixRows)
                    .where(
                        and(
                            eq(
                                environmentMatrixRows.environmentId,
                                environmentId
                            ),
                            inArray(environmentMatrixRows.key, [...keys])
                        )
                    )
            )
        })
    }
}

function toRecord(row: {
    id: string
    projectId: string
    environmentId: string
    key: string
    scope: 'runtime' | 'build' | 'both'
    required: boolean
    valueType: 'string' | 'number' | 'boolean' | 'url'
    allowedValues: string[]
    secretRef: string | null
    description: string | null
}): EnvironmentMatrixRecord {
    return {
        id: row.id,
        projectId: row.projectId,
        environmentId: row.environmentId,
        key: row.key,
        scope: row.scope,
        required: row.required,
        valueType: row.valueType,
        allowedValues: row.allowedValues,
        secretRef: row.secretRef,
        description: row.description,
    }
}

/** The repository's public surface is exactly the implementation's methods. */
export type EnvironmentMatrixRepositoryShape = EnvironmentMatrixRepositoryImpl

/** Effect key = NestJS token. */
export class EnvironmentMatrixRepository extends Context.Service<
    EnvironmentMatrixRepository,
    EnvironmentMatrixRepositoryShape
>()('project/EnvironmentMatrixRepository') {
    static readonly live: EnvironmentMatrixRepositoryShape =
        new EnvironmentMatrixRepositoryImpl()
}
