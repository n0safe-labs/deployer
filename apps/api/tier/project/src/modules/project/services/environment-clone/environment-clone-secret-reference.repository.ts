import { asc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { secretReferences } from '@deployer/schema/global/project/secret-reference'

import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

/**
 * The clone path's own seam onto `secret_references`.
 *
 * A binding is a NAME → sealed-variable pointer with no value column: copying
 * a binding means inserting a row for the SAME name pointing at the NEW
 * copied variable — never copying a value out of another environment. The
 * reads follow the declarative repository's (`DatabasePort` + `attempt`);
 * the insert follows its `ProjectDb` + `onConflictDoNothing` shape, so a
 * lost race answers null here and becomes a skipped row at the service.
 */

export type CloneSecretReferenceRecord = {
    id: string
    projectId: string
    environmentId: string
    variableId: string
    name: string
    description: string | null
}

export type CloneSecretReferenceCreateInput = {
    projectId: string
    environmentId: string
    variableId: string
    name: string
    description: string | null
    createdBy: string | null
}

export class EnvironmentCloneSecretReferenceRepositoryImpl {
    /** Every binding of one environment, name-ordered. */
    listByEnvironment(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select({
                        id: secretReferences.id,
                        projectId: secretReferences.projectId,
                        environmentId: secretReferences.environmentId,
                        variableId: secretReferences.variableId,
                        name: secretReferences.name,
                        description: secretReferences.description,
                    })
                    .from(secretReferences)
                    .where(eq(secretReferences.environmentId, environmentId))
                    .orderBy(asc(secretReferences.name))
                return rows.map((row): CloneSecretReferenceRecord => ({
                    id: row.id,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    variableId: row.variableId,
                    name: row.name,
                    description: row.description,
                }))
            })
        })
    }

    /** Every binding of a project (the name-uniqueness scope), name-ordered. */
    listByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select({
                        id: secretReferences.id,
                        projectId: secretReferences.projectId,
                        environmentId: secretReferences.environmentId,
                        variableId: secretReferences.variableId,
                        name: secretReferences.name,
                        description: secretReferences.description,
                    })
                    .from(secretReferences)
                    .where(eq(secretReferences.projectId, projectId))
                    .orderBy(asc(secretReferences.name))
                return rows.map((row): CloneSecretReferenceRecord => ({
                    id: row.id,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    variableId: row.variableId,
                    name: row.name,
                    description: row.description,
                }))
            })
        })
    }

    /**
     * Insert the binding, or return null when the name already exists in the
     * project (`onConflictDoNothing` keeps the race local to this statement).
     */
    create(input: CloneSecretReferenceCreateInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .insert(secretReferences)
                    .values({
                        projectId: input.projectId,
                        environmentId: input.environmentId,
                        variableId: input.variableId,
                        name: input.name,
                        description: input.description,
                        ...(input.createdBy === null
                            ? {}
                            : { createdBy: input.createdBy }),
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .onConflictDoNothing({
                        target: [
                            secretReferences.projectId,
                            secretReferences.name,
                        ],
                    })
                    .returning({
                        id: secretReferences.id,
                        projectId: secretReferences.projectId,
                        environmentId: secretReferences.environmentId,
                        variableId: secretReferences.variableId,
                        name: secretReferences.name,
                        description: secretReferences.description,
                    })
            )
            return row ?? null
        })
    }
}

/** The repository's public surface is exactly the implementation's methods. */
export type EnvironmentCloneSecretReferenceRepositoryShape =
    EnvironmentCloneSecretReferenceRepositoryImpl

/** Effect key for the clone path's secret-reference seam. */
export class EnvironmentCloneSecretReferenceRepository extends Context.Service<
    EnvironmentCloneSecretReferenceRepository,
    EnvironmentCloneSecretReferenceRepositoryShape
>()('project/EnvironmentCloneSecretReferenceRepository') {
    static readonly live: EnvironmentCloneSecretReferenceRepositoryShape =
        new EnvironmentCloneSecretReferenceRepositoryImpl()
}
