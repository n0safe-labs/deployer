import { randomUUID } from 'node:crypto'

import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { TemplateListInput } from '@deployer/project-contracts/modules/template/index'
import type { TemplateInstallInput } from '@deployer/project-contracts/modules/template/index'
import type {
    DeploymentTemplate,
    TemplateCreateInput,
    TemplateInstallation,
    TemplateUpdateInput,
} from '@deployer/contracts-entities'
import { templateConfigSchema } from '@deployer/contracts-entities'
import type { DbError } from '@deployer/effect-infra'
import {
    deploymentTemplates,
    templateCatalogueState,
    templateInstallations,
} from '@deployer/nest-schema/global/project/template'
import { listBuilder } from '@deployer/shared/core/utils/drizzle-filter.utils'

import {
    ProjectConflict,
    ResourceNotFound,
} from '@/modules/project/domain/project.errors'
import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

type TemplateRow = typeof deploymentTemplates.$inferSelect
type InstallationRow = typeof templateInstallations.$inferSelect

export type TemplateStoreShape = TemplateStoreImpl

/** Row → entity. `config` is validated here: a stored blob that stopped matching its contract is a bug, not data. */
export function toDeploymentTemplate(row: TemplateRow): DeploymentTemplate {
    return {
        id: row.id,
        key: row.key,
        name: row.name,
        description: row.description,
        kind: row.kind,
        scope: row.scope,
        version: row.version,
        status: row.status,
        isSystem: row.isSystem,
        metadata: row.metadata ?? null,
        config: templateConfigSchema.parse(row.config),
        createdBy: row.createdBy ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export function toTemplateInstallation(
    row: InstallationRow
): TemplateInstallation {
    return {
        id: row.id,
        templateId: row.templateId,
        templateKey: row.templateKey,
        templateVersion: row.templateVersion,
        projectId: row.projectId,
        environmentId: row.environmentId ?? null,
        serviceId: row.serviceId ?? null,
        deploymentId: row.deploymentId ?? null,
        name: row.name,
        status: row.status as TemplateInstallation['status'],
        metadata: row.metadata ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export class TemplateStoreImpl {
    list(input: TemplateListInput = {} as TemplateListInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const result = await listBuilder(input.filter)
                    .filter({
                        id: deploymentTemplates.id,
                        kind: deploymentTemplates.kind,
                        scope: deploymentTemplates.scope,
                        status: deploymentTemplates.status,
                        isSystem: deploymentTemplates.isSystem,
                        key: deploymentTemplates.key,
                        name: deploymentTemplates.name,
                        version: deploymentTemplates.version,
                        createdAt: deploymentTemplates.createdAt,
                        updatedAt: deploymentTemplates.updatedAt,
                    })
                    .order(
                        input.sortBy,
                        input.sortDirection,
                        {
                            createdAt: deploymentTemplates.createdAt,
                            updatedAt: deploymentTemplates.updatedAt,
                            name: deploymentTemplates.name,
                            key: deploymentTemplates.key,
                            version: deploymentTemplates.version,
                        },
                        deploymentTemplates.updatedAt
                    )
                    .pagination({
                        limit: input.limit,
                        offset: input.offset,
                    })
                    .execute(db, deploymentTemplates)

                return {
                    data: result.data.map(toDeploymentTemplate),
                    meta: result.meta,
                }
            })
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(eq(deploymentTemplates.id, id))
                    .limit(1)
                return row === undefined ? null : toDeploymentTemplate(row)
            })
        })
    }

    findByKey(key: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(eq(deploymentTemplates.key, key))
                    .orderBy(desc(deploymentTemplates.updatedAt))
                    .limit(1)
                return row === undefined ? null : toDeploymentTemplate(row)
            })
        })
    }

    create(
        input: TemplateCreateInput,
        createdBy: string | null,
        isSystem = false
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .insert(deploymentTemplates)
                    .values({
                        id: randomUUID(),
                        key: input.key,
                        name: input.name,
                        description: input.description ?? null,
                        kind: input.kind,
                        scope: input.scope,
                        version: input.version,
                        status: input.status,
                        isSystem: input.isSystem || isSystem,
                        metadata: (input.metadata ??
                            null) as (typeof deploymentTemplates.$inferInsert)['metadata'],
                        config: input.config as Record<string, unknown>,
                        createdBy,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
                return row === undefined ? null : toDeploymentTemplate(row)
            }).pipe(
                Effect.flatMap((created) =>
                    created === null
                        ? Effect.fail(
                              new ProjectConflict({
                                  reason: `Template "${input.key}" could not be created`,
                              })
                          )
                        : Effect.succeed(created)
                )
            )
        })
    }

    update(id: string, input: TemplateUpdateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const updates: Partial<
                    typeof deploymentTemplates.$inferInsert
                > = { updatedAt: new Date() }
                if (input.key !== undefined) updates.key = input.key
                if (input.name !== undefined) updates.name = input.name
                if (input.description !== undefined)
                    updates.description = input.description
                if (input.scope !== undefined) updates.scope = input.scope
                if (input.version !== undefined) updates.version = input.version
                if (input.status !== undefined) updates.status = input.status
                if (input.metadata !== undefined)
                    updates.metadata = input.metadata
                if (input.config !== undefined) updates.config = input.config

                const [row] = await db
                    .update(deploymentTemplates)
                    .set(updates)
                    .where(eq(deploymentTemplates.id, id))
                    .returning()
                return row === undefined ? null : toDeploymentTemplate(row)
            })
        })
    }

    /** System templates are never deletable through the API; the guard lives in the service. */
    delete(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .delete(deploymentTemplates)
                    .where(eq(deploymentTemplates.id, id))
                    .returning()
                return row !== undefined
            })
        })
    }

    /** Insert the catalogue once. A key/version that already exists is left alone. */
    seedCatalogue(
        templates: readonly TemplateCreateInput[],
        metadataByKey: Readonly<Record<string, Record<string, unknown>>>,
        revision: number
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (templates.length === 0) return 0
                const inserted = await db
                    .insert(deploymentTemplates)
                    .values(
                        templates.map((template) => ({
                            id: randomUUID(),
                            key: template.key,
                            name: template.name,
                            description: template.description ?? null,
                            kind: template.kind,
                            scope: template.scope,
                            version: template.version,
                            status: template.status,
                            isSystem: true,
                            metadata: metadataByKey[template.key] ?? null,
                            config: template.config,
                            createdBy: null,
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        }))
                    )
                    .onConflictDoNothing({
                        target: [
                            deploymentTemplates.key,
                            deploymentTemplates.version,
                        ],
                    })
                    .returning({ id: deploymentTemplates.id })

                await db
                    .insert(templateCatalogueState)
                    .values({
                        key: 'catalogue',
                        revision,
                        updatedAt: new Date(),
                    })
                    .onConflictDoUpdate({
                        target: templateCatalogueState.key,
                        set: { revision, updatedAt: new Date() },
                    })
                return inserted.length
            })
        })
    }

    /**
     * Find the template versions the catalogue wants by key, so a seeder can
     * skip the insert entirely once they exist.
     */
    findCatalogueKeys(keys: readonly string[], version: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (keys.length === 0) return new Set<string>()
                const rows = await db
                    .select({ key: deploymentTemplates.key })
                    .from(deploymentTemplates)
                    .where(
                        and(
                            inArray(deploymentTemplates.key, [...keys]),
                            eq(deploymentTemplates.version, version),
                            eq(deploymentTemplates.isSystem, true)
                        )
                    )
                return new Set(rows.map((row) => row.key))
            })
        })
    }

    createInstallation(input: {
        template: DeploymentTemplate
        install: TemplateInstallInput
        projectId: string
        environmentId: string | null
        serviceId: string | null
        createdBy: string
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use(async (db) => {
                const inserted = await db
                    .insert(templateInstallations)
                    .values({
                        id: randomUUID(),
                        templateId: input.template.id,
                        templateKey: input.template.key,
                        templateVersion: input.template.version,
                        projectId: input.projectId,
                        environmentId: input.environmentId,
                        serviceId: input.serviceId,
                        name: input.install.name ?? input.template.key,
                        status: 'installed',
                        createdBy: input.createdBy,
                        metadata: {
                            environment: input.install.environment,
                            templateKind: input.template.kind,
                            ...(input.install.idempotencyKey === undefined
                                ? {}
                                : {
                                      idempotencyKey:
                                          input.install.idempotencyKey,
                                  }),
                        },
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
                return inserted
            })
            if (row === undefined) {
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'The template installation could not be recorded',
                    })
                )
            }
            return toTemplateInstallation(row)
        })
    }

    findInstallationById(installationId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(templateInstallations)
                    .where(eq(templateInstallations.id, installationId))
                    .limit(1)
                return row === undefined ? null : toTemplateInstallation(row)
            })
        })
    }

    /**
     * The install attempt a caller already started, looked up by its key.
     *
     * The key lives in the installation metadata on purpose: it is provenance of
     * one attempt, not a second identity column. An unindexed JSON read is fine
     * here because the key is only consulted at the start of an install.
     */
    findInstallationByIdempotencyKey(key: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(templateInstallations)
                    .where(
                        sql`${templateInstallations.metadata} ->> 'idempotencyKey' = ${key}`
                    )
                    .orderBy(desc(templateInstallations.createdAt))
                    .limit(1)
                return row === undefined ? null : toTemplateInstallation(row)
            })
        })
    }

    /**
     * Keep a failed installation visible when the runtime cleanup could not be
     * confirmed. Only safe facts go in: a stage, a database id and a sentence.
     */
    markInstallationFailed(
        installationId: string,
        failure: {
            readonly stage: 'managed-database-delete'
            readonly databaseId: string | null
            readonly message: string
        }
    ): Effect.Effect<
        TemplateInstallation,
        DbError | ResourceNotFound,
        DatabasePort | ProjectDb
    > {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use(async (db) => {
                const [existing] = await db
                    .select()
                    .from(templateInstallations)
                    .where(eq(templateInstallations.id, installationId))
                    .limit(1)
                if (existing === undefined) return []
                const updated = await db
                    .update(templateInstallations)
                    .set({
                        status: 'failed',
                        metadata: {
                            ...(existing.metadata ?? {}),
                            installFailure: failure,
                        },
                        updatedAt: new Date(),
                    })
                    .where(eq(templateInstallations.id, installationId))
                    .returning()
                return updated
            })
            if (row === undefined) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TemplateInstallation',
                        id: installationId,
                    })
                )
            }
            return toTemplateInstallation(row)
        })
    }

    /**
     * Write a migration's result in ONE transaction: the template row and the
     * installation provenance rows move together. A version that is no longer
     * the expected one is a conflict, so two callers cannot apply the same step
     * twice or overwrite a concurrent edit.
     */
    applyVersionMigration(input: {
        templateId: string
        expectedVersion: string
        nextVersion: string
        config: Record<string, unknown>
        installationId?: string
        transformIds: readonly string[]
    }) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* ProjectDb
            const now = new Date()
            return yield* database.transaction(
                Effect.gen(function* () {
                    const outcome = yield* database.use(async (db) => {
                        const installationRows =
                            input.installationId === undefined
                                ? await db
                                      .select()
                                      .from(templateInstallations)
                                      .where(
                                          and(
                                              eq(
                                                  templateInstallations.templateId,
                                                  input.templateId
                                              ),
                                              eq(
                                                  templateInstallations.templateVersion,
                                                  input.expectedVersion
                                              )
                                          )
                                      )
                                : await db
                                      .select()
                                      .from(templateInstallations)
                                      .where(
                                          and(
                                              eq(
                                                  templateInstallations.id,
                                                  input.installationId
                                              ),
                                              eq(
                                                  templateInstallations.templateId,
                                                  input.templateId
                                              )
                                          )
                                      )
                                      .limit(1)

                        if (
                            input.installationId !== undefined &&
                            installationRows.length === 0
                        ) {
                            return {
                                kind: 'installation-missing' as const,
                            }
                        }
                        const wrongVersion = installationRows.find(
                            (row) =>
                                row.templateVersion !== input.expectedVersion
                        )
                        if (wrongVersion !== undefined) {
                            return {
                                kind: 'installation-version' as const,
                                version: wrongVersion.templateVersion,
                            }
                        }

                        const [row] = await db
                            .update(deploymentTemplates)
                            .set({
                                version: input.nextVersion,
                                config: input.config,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(
                                        deploymentTemplates.id,
                                        input.templateId
                                    ),
                                    eq(
                                        deploymentTemplates.version,
                                        input.expectedVersion
                                    )
                                )
                            )
                            .returning()
                        if (row === undefined) {
                            return { kind: 'template-version' as const }
                        }

                        for (const installation of installationRows) {
                            await db
                                .update(templateInstallations)
                                .set({
                                    templateVersion: input.nextVersion,
                                    metadata: {
                                        ...(installation.metadata ?? {}),
                                        migration: {
                                            fromVersion: input.expectedVersion,
                                            toVersion: input.nextVersion,
                                            transformIds: [
                                                ...input.transformIds,
                                            ],
                                            appliedAt: now.toISOString(),
                                        },
                                    },
                                    updatedAt: now,
                                })
                                .where(
                                    eq(
                                        templateInstallations.id,
                                        installation.id
                                    )
                                )
                        }

                        return {
                            kind: 'ok' as const,
                            template: toDeploymentTemplate(row),
                            installationsUpdated: installationRows.length,
                        }
                    })

                    if (outcome.kind === 'installation-missing') {
                        return yield* Effect.fail(
                            new ResourceNotFound({
                                entity: 'TemplateInstallation',
                                id: input.installationId ?? input.templateId,
                            })
                        )
                    }
                    if (outcome.kind === 'installation-version') {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The installation is at ${outcome.version}, not the migration source ${input.expectedVersion}`,
                            })
                        )
                    }
                    if (outcome.kind === 'template-version') {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `Template ${input.templateId} is no longer at ${input.expectedVersion}; reload it and preview the migration again`,
                            })
                        )
                    }
                    return {
                        template: outcome.template,
                        installationsUpdated: outcome.installationsUpdated,
                    }
                })
            )
        })
    }

    /** Remove the provenance row of an install the runtime refused. */
    deleteInstallation(installationId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use(async (db) => {
                await db
                    .delete(templateInstallations)
                    .where(eq(templateInstallations.id, installationId))
            })
        })
    }

    findInstallations(input: { projectId?: string; templateId?: string }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const filters: SQL[] = []
                if (input.projectId)
                    filters.push(
                        eq(templateInstallations.projectId, input.projectId)
                    )
                if (input.templateId)
                    filters.push(
                        eq(templateInstallations.templateId, input.templateId)
                    )
                const rows = await db
                    .select()
                    .from(templateInstallations)
                    .where(filters.length > 0 ? and(...filters) : sql`true`)
                    .orderBy(desc(templateInstallations.createdAt))
                    .limit(100)
                return rows.map(toTemplateInstallation)
            })
        })
    }

    markInstallationDeployment(
        installationId: string,
        deploymentId: string | null,
        status: TemplateInstallation['status']
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use(async (db) => {
                const updated = await db
                    .update(templateInstallations)
                    .set({
                        deploymentId,
                        status,
                        updatedAt: new Date(),
                    })
                    .where(eq(templateInstallations.id, installationId))
                    .returning()
                return updated
            })
            if (row === undefined) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TemplateInstallation',
                        id: installationId,
                    })
                )
            }
            return toTemplateInstallation(row)
        })
    }
}

/** Effect key = NestJS token. */
export class TemplateStore extends Context.Service<
    TemplateStore,
    TemplateStoreShape
>()('project/TemplateStore') {
    static readonly live: TemplateStoreShape = new TemplateStoreImpl()
}
