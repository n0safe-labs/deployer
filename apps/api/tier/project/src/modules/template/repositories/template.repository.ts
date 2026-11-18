import { randomUUID } from 'node:crypto'

import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    templateListSpec,
    type TemplateListInput,
} from '@deployer/bff-contracts'
import type {
    DeploymentTemplate,
    TemplateCreateInput,
    TemplateInstallInput,
    TemplateInstallation,
    TemplateUpdateInput,
} from '@deployer/contracts-entities'
import { templateConfigSchema } from '@deployer/contracts-entities'
import {
    deploymentTemplates,
    templateCatalogueState,
    templateInstallations,
} from '@deployer/nest-schema/global/project/template'
import {
    createListQuery,
    type SpecFilterTargets,
    type SpecSortColumns,
} from '@deployer/shared/core/utils/drizzle-list-query'

import { ProjectConflict, ResourceNotFound } from '@/modules/project/domain/project.errors'
import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'


type TemplateRow = typeof deploymentTemplates.$inferSelect
type InstallationRow = typeof templateInstallations.$inferSelect

/**
 * The persistence view of the contract's list declaration.
 *
 * Both maps are typed as EXHAUSTIVE over `templateListSpec`: add a filter or a
 * sort field in the contract and this file stops compiling until it maps it.
 */
const TEMPLATE_FILTER_TARGETS: SpecFilterTargets<typeof templateListSpec> = {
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
}

const TEMPLATE_SORT_COLUMNS: SpecSortColumns<typeof templateListSpec> = {
    createdAt: deploymentTemplates.createdAt,
    updatedAt: deploymentTemplates.updatedAt,
    name: deploymentTemplates.name,
    key: deploymentTemplates.key,
    version: deploymentTemplates.version,
}

const runTemplateList = createListQuery(templateListSpec)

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
                const result = await runTemplateList(
                    db,
                    deploymentTemplates,
                    input,
                    {
                        filters: TEMPLATE_FILTER_TARGETS,
                        sortColumns: TEMPLATE_SORT_COLUMNS,
                        defaultSortColumn: deploymentTemplates.updatedAt,
                    }
                )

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
                const updates: Partial<typeof deploymentTemplates.$inferInsert> =
                    { updatedAt: new Date() }
                if (input.key !== undefined) updates.key = input.key
                if (input.name !== undefined) updates.name = input.name
                if (input.description !== undefined)
                    updates.description = input.description
                if (input.scope !== undefined) updates.scope = input.scope
                if (input.version !== undefined) updates.version = input.version
                if (input.status !== undefined) updates.status = input.status
                if (input.metadata !== undefined)
                    updates.metadata = input.metadata
                if (input.config !== undefined)
                    updates.config = input.config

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
                            metadata: (metadataByKey[template.key] ??
                                null),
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

    findInstallations(input: {
        projectId?: string
        templateId?: string
    }) {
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
