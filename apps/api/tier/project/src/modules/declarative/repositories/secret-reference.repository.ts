import { and, asc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    environmentVariables,
    environments,
} from '@deployer/schema/global/project/environment'
import { secretReferences } from '@deployer/schema/global/project/secret-reference'

import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

/**
 * `secret_references` — the NAME → sealed variable pointer.
 *
 * The table has no value column by design: a binding is a name and a pointer,
 * and the value stays on `environment_variables` (encrypted by its codec). A
 * list therefore joins the variable only to print its KEY, never its value.
 */

export type SecretReferenceRecord = {
    id: string
    projectId: string
    environmentId: string
    variableId: string
    name: string
    description: string | null
    createdAt: string
}

export type SecretReferenceView = SecretReferenceRecord & {
    environmentName: string | null
    key: string | null
}

export type SecretReferenceCreateInput = {
    projectId: string
    environmentId: string
    variableId: string
    name: string
    description: string | null
    createdBy: string | null
}

export class SecretReferenceRepositoryImpl {
    /** Every binding of a project, name-ordered, with the environment name and variable key. */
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
                        createdAt: secretReferences.createdAt,
                        environmentName: environments.name,
                        key: environmentVariables.key,
                    })
                    .from(secretReferences)
                    .leftJoin(
                        environments,
                        eq(environments.id, secretReferences.environmentId)
                    )
                    .leftJoin(
                        environmentVariables,
                        eq(environmentVariables.id, secretReferences.variableId)
                    )
                    .where(eq(secretReferences.projectId, projectId))
                    .orderBy(asc(secretReferences.name))
                return rows.map((row): SecretReferenceView => ({
                    id: row.id,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    variableId: row.variableId,
                    name: row.name,
                    description: row.description,
                    createdAt: row.createdAt.toISOString(),
                    environmentName: row.environmentName,
                    key: row.key,
                }))
            })
        })
    }

    /** The binding a `secret://<name>` resolves through; null when the name is unbound. */
    findByName(projectId: string, name: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({
                        id: secretReferences.id,
                        projectId: secretReferences.projectId,
                        environmentId: secretReferences.environmentId,
                        variableId: secretReferences.variableId,
                        name: secretReferences.name,
                        description: secretReferences.description,
                        createdAt: secretReferences.createdAt,
                    })
                    .from(secretReferences)
                    .where(
                        and(
                            eq(secretReferences.projectId, projectId),
                            eq(secretReferences.name, name)
                        )
                    )
                    .limit(1)
                return row === undefined
                    ? null
                    : {
                          ...row,
                          createdAt: row.createdAt.toISOString(),
                      }
            })
        })
    }

    /**
     * Insert the binding, or return null when the name already exists.
     *
     * `onConflictDoNothing` makes the race between the pre-check and the insert
     * a typed conflict at the service, not a unique-violation stack.
     */
    create(input: SecretReferenceCreateInput) {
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
                        createdAt: secretReferences.createdAt,
                    })
            )
            if (row === undefined) return null
            return { ...row, createdAt: row.createdAt.toISOString() }
        })
    }

    /** Delete the binding; the variable it pointed at is untouched. Returns false when absent. */
    delete(projectId: string, name: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const rows = yield* database.use((db) =>
                db
                    .delete(secretReferences)
                    .where(
                        and(
                            eq(secretReferences.projectId, projectId),
                            eq(secretReferences.name, name)
                        )
                    )
                    .returning({ id: secretReferences.id })
            )
            return rows.length > 0
        })
    }
}

/** The repository's public surface is exactly the implementation's methods. */
export type SecretReferenceRepositoryShape = SecretReferenceRepositoryImpl

/** Effect key = NestJS token. */
export class SecretReferenceRepository extends Context.Service<
    SecretReferenceRepository,
    SecretReferenceRepositoryShape
>()('project/SecretReferenceRepository') {
    static readonly live: SecretReferenceRepositoryShape =
        new SecretReferenceRepositoryImpl()
}
