import { randomUUID } from 'node:crypto'

import { and, count, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    DeploymentTemplate,
    TemplateCreateInput,
    TemplateInstallation,
    TemplateUpdateInput,
} from '@deployer/contracts-entities'
import { templateConfigSchema } from '@deployer/contracts-entities'
import type { DbError } from '@deployer/effect-infra'
import type {
    TemplateInstallInput,
    TemplateListInput,
    TemplateRegistryEvent,
    TemplateRegistrySourceRecord,
    TemplateRollout,
    TemplateRolloutMode,
    TemplateRolloutState,
    TemplateVerificationEvidence,
    TemplateVerificationMode,
    TemplateVerificationRecord,
} from '@deployer/project-contracts/modules/template/index'
import { compareTemplateVersions } from '@deployer/project-contracts/modules/template/versioning'
import {
    deploymentTemplates,
    templateCatalogueState,
    templateInstallations,
} from '@deployer/schema/global/project/template'
import {
    templateRegistryEvents,
    templateRegistrySources,
    templateRollouts,
    templateVerifications,
} from '@deployer/schema/global/project/template-marketplace'
import { listBuilder } from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'

import {
    ProjectConflict,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

type TemplateRow = typeof deploymentTemplates.$inferSelect
type InstallationRow = typeof templateInstallations.$inferSelect
type VerificationRow = typeof templateVerifications.$inferSelect
type RegistrySourceRow = typeof templateRegistrySources.$inferSelect
type RegistryEventRow = typeof templateRegistryEvents.$inferSelect
type RolloutRow = typeof templateRollouts.$inferSelect

/**
 * Row → verification record. Evidence is written only by the verification
 * service (never caller-supplied), so it is read back as stored.
 */
export function toTemplateVerification(
    row: VerificationRow
): TemplateVerificationRecord {
    const mode: TemplateVerificationMode =
        row.mode === 'deploy-smoke' ? 'deploy-smoke' : 'install-shape'
    const status =
        row.status === 'passed'
            ? 'passed'
            : row.status === 'refused'
              ? 'refused'
              : 'failed'
    return {
        templateId: row.templateId,
        key: row.templateKey,
        version: row.version,
        status,
        mode,
        deploymentId: row.deploymentId ?? null,
        smokeServiceId: row.smokeServiceId ?? null,
        dependency: row.dependency ?? null,
        checkedAt: row.checkedAt.toISOString(),
        checkedBy: row.checkedBy ?? null,
        evidence: row.evidence as unknown as TemplateVerificationEvidence,
    }
}

export function toRegistrySource(
    row: RegistrySourceRow
): TemplateRegistrySourceRecord {
    return {
        id: row.id,
        name: row.name,
        url: row.url ?? null,
        trust: row.trust === 'untrusted' ? 'untrusted' : 'trusted',
        publicKey: row.publicKey ?? null,
        keyFingerprint: row.keyFingerprint ?? null,
        lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
        lastSyncStatus:
            row.lastSyncStatus === 'succeeded' ||
            row.lastSyncStatus === 'failed' ||
            row.lastSyncStatus === 'refused'
                ? row.lastSyncStatus
                : null,
        lastSyncError: row.lastSyncError ?? null,
        createdBy: row.createdBy ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function toRegistryEvent(row: RegistryEventRow): TemplateRegistryEvent {
    return {
        id: row.id,
        sourceId: row.sourceId,
        action:
            row.action === 'publish'
                ? 'publish'
                : row.action === 'verify'
                  ? 'verify'
                  : 'sync',
        status:
            row.status === 'succeeded'
                ? 'succeeded'
                : row.status === 'refused'
                  ? 'refused'
                  : 'failed',
        manifestDigest: row.manifestDigest ?? null,
        signatureStatus:
            row.signatureStatus === 'valid' ||
            row.signatureStatus === 'invalid' ||
            row.signatureStatus === 'missing' ||
            row.signatureStatus === 'unavailable'
                ? row.signatureStatus
                : null,
        signer: row.signer ?? null,
        error: row.error ?? null,
        evidence: row.evidence ?? null,
        actor: row.actor ?? null,
        createdAt: row.createdAt.toISOString(),
    }
}

export function toTemplateRollout(row: RolloutRow): TemplateRollout {
    const mode: TemplateRolloutMode =
        row.mode === 'record-only' ? 'record-only' : 'apply-service'
    const state: TemplateRolloutState =
        row.state === 'applied'
            ? 'applied'
            : row.state === 'failed'
              ? 'failed'
              : row.state === 'refused'
                ? 'refused'
                : 'config-pending'
    return {
        id: row.id,
        installationId: row.installationId,
        templateId: row.templateId,
        projectId: row.projectId,
        serviceId: row.serviceId ?? null,
        fromVersion: row.fromVersion,
        toVersion: row.toVersion,
        transformIds: row.transformIds,
        mode,
        state,
        deploymentId: row.deploymentId ?? null,
        provenance: row.provenance,
        error: row.error ?? null,
        requestedBy: row.requestedBy ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        appliedAt: row.appliedAt?.toISOString() ?? null,
    }
}

/** A published row: the template body plus the metadata JSON stored beside it. */
export type CatalogueVersionRow = {
    readonly template: TemplateCreateInput
    readonly metadata: Record<string, unknown>
}

/** `key@version`, the identity the unique index enforces. */
function versionRef(key: string, version: string): string {
    return `${key}@${version}`
}

/**
 * Compare a stored config with a published one after both pass the entity schema.
 * The schema normalises key order and defaults, so a row the seeder wrote and a
 * row the catalogue wrote compare equal instead of looking changed forever.
 */
function canonicalConfig(config: unknown): string {
    const parsed = templateConfigSchema.safeParse(config)
    return JSON.stringify(parsed.success ? parsed.data : config)
}

function canonicalJson(value: unknown): string {
    return JSON.stringify(sortedJson(value ?? null))
}

/** JSONB does not preserve key order; compare metadata with sorted keys. */
function sortedJson(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sortedJson)
    if (typeof value === 'object' && value !== null) {
        const record = value as Record<string, unknown>
        return Object.fromEntries(
            Object.keys(record)
                .sort()
                .map((key) => [key, sortedJson(record[key])])
        )
    }
    return value
}

/** The row values for a published catalogue version. */
function catalogueInsertValues(row: CatalogueVersionRow, now: Date) {
    return {
        id: randomUUID(),
        key: row.template.key,
        name: row.template.name,
        description: row.template.description ?? null,
        kind: row.template.kind,
        scope: row.template.scope,
        version: row.template.version,
        status: row.template.status,
        isSystem: true,
        metadata:
            row.metadata as (typeof deploymentTemplates.$inferInsert)['metadata'],
        config: row.template.config as Record<string, unknown>,
        createdBy: null,
        createdAt: now,
        updatedAt: now,
    }
}

/** The update values a catalogue row changed to (id and creation stay put). */
function catalogueUpdateValues(row: CatalogueVersionRow, now: Date) {
    return {
        name: row.template.name,
        description: row.template.description ?? null,
        kind: row.template.kind,
        scope: row.template.scope,
        status: row.template.status,
        metadata:
            row.metadata as (typeof deploymentTemplates.$inferInsert)['metadata'],
        config: row.template.config as Record<string, unknown>,
        updatedAt: now,
    }
}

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

    /**
     * The representative row of a key: the HIGHEST stored version.
     *
     * Several rows share a key once a version history exists, so an `updatedAt`
     * sort would return whichever row was touched last. The catalogue and the
     * detail read want the current version, which is the highest semver.
     */
    findByKey(key: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(eq(deploymentTemplates.key, key))
                const row = rows.reduce<TemplateRow | undefined>(
                    (highest, candidate) =>
                        highest === undefined ||
                        compareTemplateVersions(
                            candidate.version,
                            highest.version
                        ) > 0
                            ? candidate
                            : highest,
                    undefined
                )
                return row === undefined ? null : toDeploymentTemplate(row)
            })
        })
    }

    /** One exact row of a key. The precheck/install resolver must never guess. */
    findByKeyAndVersion(key: string, version: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(
                        and(
                            eq(deploymentTemplates.key, key),
                            eq(deploymentTemplates.version, version)
                        )
                    )
                    .limit(1)
                return row === undefined ? null : toDeploymentTemplate(row)
            })
        })
    }

    /** Every stored row of a key, newest first by semver. */
    findVersionsByKey(key: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(eq(deploymentTemplates.key, key))
                return rows
                    .sort((left, right) =>
                        compareTemplateVersions(right.version, left.version)
                    )
                    .map(toDeploymentTemplate)
            })
        })
    }

    /** The exact rows a manifest/import names, for a conflict preflight. */
    findVersionsByKeys(
        refs: readonly { readonly key: string; readonly version: string }[]
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (refs.length === 0) return []
                const rows = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(
                        or(
                            ...refs.map((ref) =>
                                and(
                                    eq(deploymentTemplates.key, ref.key),
                                    eq(deploymentTemplates.version, ref.version)
                                )
                            )
                        )
                    )
                return rows.map(toDeploymentTemplate)
            })
        })
    }

    /**
     * The stored rows a catalogue reconcile compares against, read as entities.
     * The reconcile itself reads raw rows so a legacy config that no longer
     * parses is UPDATED instead of failing the boot.
     */
    findCatalogueVersions(
        refs: readonly { readonly key: string; readonly version: string }[]
    ) {
        return this.findVersionsByKeys(refs)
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

    /** The stored catalogue revision; 0 when the seeder never wrote one. */
    getCatalogueRevision() {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ revision: templateCatalogueState.revision })
                    .from(templateCatalogueState)
                    .where(eq(templateCatalogueState.key, 'catalogue'))
                    .limit(1)
                return row?.revision ?? 0
            })
        })
    }

    /**
     * Reconcile the published catalogue with the stored rows.
     *
     * ── INSERT, UPDATE, NEVER ADOPT ─────────────────────────────────────────
     * A missing `(key, version)` row is inserted. An existing SYSTEM row is
     * updated in place when its config or metadata differs from the published
     * row (the id is preserved, so installations keep pointing at it). A row
     * with `isSystem = false` is never touched: an operator row that happens to
     * share a key/version is theirs.
     */
    reconcileCatalogue(rows: readonly CatalogueVersionRow[], revision: number) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const now = new Date()
                const refs = rows.map((row) =>
                    and(
                        eq(deploymentTemplates.key, row.template.key),
                        eq(deploymentTemplates.version, row.template.version)
                    )
                )
                const existingRows =
                    refs.length === 0
                        ? []
                        : await db
                              .select()
                              .from(deploymentTemplates)
                              .where(or(...refs))
                const byRef = new Map(
                    existingRows.map((row) => [
                        versionRef(row.key, row.version),
                        row,
                    ])
                )

                let updated = 0
                let skipped = 0
                const missing: CatalogueVersionRow[] = []
                for (const row of rows) {
                    const existing = byRef.get(
                        versionRef(row.template.key, row.template.version)
                    )
                    if (existing === undefined) {
                        missing.push(row)
                        continue
                    }
                    if (!existing.isSystem) {
                        skipped += 1
                        continue
                    }
                    if (existing.kind !== row.template.kind) {
                        // A key/version is unique, so a different kind is not this
                        // published row; never rewrite it into another kind.
                        skipped += 1
                        continue
                    }
                    const configChanged =
                        canonicalConfig(existing.config) !==
                        canonicalConfig(row.template.config)
                    const metadataChanged =
                        canonicalJson(existing.metadata) !==
                        canonicalJson(row.metadata)
                    if (!configChanged && !metadataChanged) {
                        skipped += 1
                        continue
                    }
                    await db
                        .update(deploymentTemplates)
                        .set({
                            config: row.template.config as Record<
                                string,
                                unknown
                            >,
                            metadata:
                                row.metadata as (typeof deploymentTemplates.$inferInsert)['metadata'],
                            updatedAt: now,
                        })
                        .where(eq(deploymentTemplates.id, existing.id))
                    updated += 1
                }

                let inserted = 0
                if (missing.length > 0) {
                    const written = await db
                        .insert(deploymentTemplates)
                        .values(
                            missing.map((row) =>
                                catalogueInsertValues(row, now)
                            )
                        )
                        .onConflictDoNothing({
                            target: [
                                deploymentTemplates.key,
                                deploymentTemplates.version,
                            ],
                        })
                        .returning({ id: deploymentTemplates.id })
                    inserted = written.length
                    skipped += missing.length - inserted
                }

                await db
                    .insert(templateCatalogueState)
                    .values({
                        key: 'catalogue',
                        revision,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: templateCatalogueState.key,
                        set: { revision, updatedAt: now },
                    })
                return { inserted, updated, skipped }
            })
        })
    }

    /**
     * The rows an imported registry wrote, identified by the metadata marker.
     * No dedicated column: the registry is provenance inside the metadata JSON.
     */
    listRegistryRows() {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(
                        sql`${deploymentTemplates.metadata} -> 'registry' is not null`
                    )
                return rows.map(toDeploymentTemplate)
            })
        })
    }

    /**
     * Write a registry manifest's rows: insert a missing `(key, version)`, update
     * one that already exists (the importer has already refused operator rows).
     */
    upsertRegistryVersions(rows: readonly CatalogueVersionRow[]) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (rows.length === 0) return { inserted: 0, updated: 0 }
                const now = new Date()
                const existingRows = await db
                    .select({
                        id: deploymentTemplates.id,
                        key: deploymentTemplates.key,
                        version: deploymentTemplates.version,
                    })
                    .from(deploymentTemplates)
                    .where(
                        or(
                            ...rows.map((row) =>
                                and(
                                    eq(
                                        deploymentTemplates.key,
                                        row.template.key
                                    ),
                                    eq(
                                        deploymentTemplates.version,
                                        row.template.version
                                    )
                                )
                            )
                        )
                    )
                const byRef = new Map(
                    existingRows.map((row) => [
                        versionRef(row.key, row.version),
                        row,
                    ])
                )
                const missing = rows.filter(
                    (row) =>
                        !byRef.has(
                            versionRef(row.template.key, row.template.version)
                        )
                )
                let inserted = 0
                if (missing.length > 0) {
                    const written = await db
                        .insert(deploymentTemplates)
                        .values(
                            missing.map((row) => ({
                                ...catalogueInsertValues(row, now),
                                isSystem: row.template.isSystem,
                                createdBy: null,
                            }))
                        )
                        .onConflictDoNothing({
                            target: [
                                deploymentTemplates.key,
                                deploymentTemplates.version,
                            ],
                        })
                        .returning({ id: deploymentTemplates.id })
                    inserted = written.length
                }

                let updated = 0
                for (const row of rows) {
                    const existing = byRef.get(
                        versionRef(row.template.key, row.template.version)
                    )
                    if (existing === undefined) continue
                    await db
                        .update(deploymentTemplates)
                        .set(catalogueUpdateValues(row, now))
                        .where(eq(deploymentTemplates.id, existing.id))
                    updated += 1
                }
                return { inserted, updated }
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
        /**
         * D03 redacted parameter provenance: each supplied marketplace
         * parameter key → its value, or `null` for a secret/generated
         * parameter. The service builds this from the declarations; this
         * store never receives a secret value here.
         */
        parameterOverrides?: Record<string, string | null>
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
                        parameterOverrides: input.parameterOverrides ?? null,
                        metadata: {
                            environment: input.install.environment,
                            templateKind: input.template.kind,
                            // Provenance, not values: the override values are
                            // already in the service env, and recording them
                            // again would duplicate a secret in a second row.
                            envOverrideKeys: Object.keys(input.install.env),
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
     * Apply a migration by moving provenance to a TARGET row, never by rewriting
     * the source row.
     *
     * ── WHY THE ROW IS IMMUTABLE ────────────────────────────────────────────
     * A catalogue row is shared by every install of that key/version. Rewriting
     * it in place changes what a sibling install reads and strands the config the
     * migration started from. The target row is the migrated version: reuse it
     * when it already exists (e.g. the published 2.0.0 catalogue row), otherwise
     * insert it with the migrated config. Installations then re-point to that
     * row, so both versions stay readable and the source keeps its provenance.
     *
     * Everything runs in ONE transaction: the target insert, the installation
     * re-points, and the source check that fails a stale apply.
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
                        const [source] = await db
                            .select()
                            .from(deploymentTemplates)
                            .where(eq(deploymentTemplates.id, input.templateId))
                            .limit(1)
                        if (source === undefined) {
                            return { kind: 'template-missing' as const }
                        }
                        if (source.version !== input.expectedVersion) {
                            return { kind: 'template-version' as const }
                        }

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

                        const [existingTarget] = await db
                            .select()
                            .from(deploymentTemplates)
                            .where(
                                and(
                                    eq(deploymentTemplates.key, source.key),
                                    eq(
                                        deploymentTemplates.version,
                                        input.nextVersion
                                    )
                                )
                            )
                            .limit(1)
                        if (
                            existingTarget !== undefined &&
                            existingTarget.kind !== source.kind
                        ) {
                            return {
                                kind: 'target-kind' as const,
                                targetKind: existingTarget.kind,
                            }
                        }

                        let target = existingTarget
                        if (target === undefined) {
                            const inserted = await db
                                .insert(deploymentTemplates)
                                .values({
                                    id: randomUUID(),
                                    key: source.key,
                                    name: source.name,
                                    description: source.description,
                                    kind: source.kind,
                                    scope: source.scope,
                                    version: input.nextVersion,
                                    status: source.status,
                                    isSystem: source.isSystem,
                                    metadata: source.metadata,
                                    config: input.config,
                                    createdBy: source.createdBy,
                                    createdAt: now,
                                    updatedAt: now,
                                })
                                .onConflictDoNothing({
                                    target: [
                                        deploymentTemplates.key,
                                        deploymentTemplates.version,
                                    ],
                                })
                                .returning()
                            target = inserted[0]
                            if (target === undefined) {
                                // A concurrent apply inserted it first; the
                                // unique (key, version) index decides, so re-read.
                                const [reread] = await db
                                    .select()
                                    .from(deploymentTemplates)
                                    .where(
                                        and(
                                            eq(
                                                deploymentTemplates.key,
                                                source.key
                                            ),
                                            eq(
                                                deploymentTemplates.version,
                                                input.nextVersion
                                            )
                                        )
                                    )
                                    .limit(1)
                                target = reread
                            }
                        }
                        if (target === undefined) {
                            return { kind: 'target-conflict' as const }
                        }
                        const targetRow = target

                        for (const installation of installationRows) {
                            await db
                                .update(templateInstallations)
                                .set({
                                    templateId: targetRow.id,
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
                            template: toDeploymentTemplate(targetRow),
                            installationsUpdated: installationRows.length,
                        }
                    })

                    if (outcome.kind === 'template-missing') {
                        return yield* Effect.fail(
                            new ResourceNotFound({
                                entity: 'Template',
                                id: input.templateId,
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
                    if (outcome.kind === 'target-kind') {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The stored ${input.nextVersion} row is a ${outcome.targetKind}, not the ${input.expectedVersion} row's kind; the version history is inconsistent`,
                            })
                        )
                    }
                    if (outcome.kind === 'target-conflict') {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The ${input.nextVersion} target row for template ${input.templateId} could not be created or read; retry the apply`,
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

    // ── Marketplace (D03) ───────────────────────────────────────────────────

    /**
     * Every active app/database row, for the marketplace browse. One row per
     * version: the service groups by key, so the cap is a safety bound on a
     * catalogue read, not a page — the built-in catalogue publishes a few
     * hundred rows in total.
     */
    listMarketplaceTemplates() {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(deploymentTemplates)
                    .where(
                        and(
                            inArray(deploymentTemplates.kind, [
                                'app',
                                'database',
                            ]),
                            eq(deploymentTemplates.status, 'active')
                        )
                    )
                    .limit(2000)
                return rows.map(toDeploymentTemplate)
            })
        })
    }

    /** Installation counts keyed by template row id (absent id = 0 installs). */
    countInstallationsByTemplateIds(templateIds: readonly string[]) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const counts: Record<string, number> = {}
                if (templateIds.length === 0) return counts
                const rows = await db
                    .select({
                        templateId: templateInstallations.templateId,
                        value: count(),
                    })
                    .from(templateInstallations)
                    .where(
                        inArray(templateInstallations.templateId, [
                            ...templateIds,
                        ])
                    )
                    .groupBy(templateInstallations.templateId)
                for (const row of rows) counts[row.templateId] = row.value
                return counts
            })
        })
    }

    /** Persist one verification run (passed/failed/refused); a run is a record, never an overwrite. */
    recordVerification(input: {
        templateId: string
        key: string
        version: string
        status: 'passed' | 'failed' | 'refused'
        mode?: TemplateVerificationMode
        deploymentId?: string | null
        smokeServiceId?: string | null
        dependency?: string | null
        evidence: TemplateVerificationEvidence
        checkedBy: string | null
        finishedAt?: Date | null
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const now = new Date()
                const [row] = await db
                    .insert(templateVerifications)
                    .values({
                        id: randomUUID(),
                        templateId: input.templateId,
                        templateKey: input.key,
                        version: input.version,
                        status: input.status,
                        mode: input.mode ?? input.evidence.mode,
                        deploymentId: input.deploymentId ?? null,
                        smokeServiceId: input.smokeServiceId ?? null,
                        dependency: input.dependency ?? null,
                        evidence: input.evidence,
                        checkedBy: input.checkedBy,
                        checkedAt: now,
                        finishedAt: input.finishedAt ?? now,
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error(
                        'The template verification record could not be written'
                    )
                }
                return toTemplateVerification(row)
            })
        })
    }

    /** The latest verification record for one exact template row + version. */
    latestVerificationFor(templateId: string, version: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(templateVerifications)
                    .where(
                        and(
                            eq(templateVerifications.templateId, templateId),
                            eq(templateVerifications.version, version)
                        )
                    )
                    .orderBy(desc(templateVerifications.checkedAt))
                    .limit(1)
                return row === undefined ? null : toTemplateVerification(row)
            })
        })
    }

    /**
     * The latest record per `{templateId, version}` ref, newest first in the
     * query so the first match per ref wins. Used by the browse so a card's
     * badge is the latest run for its representative version, in one query.
     */
    latestVerificationsFor(
        refs: readonly {
            readonly templateId: string
            readonly version: string
        }[]
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                if (refs.length === 0) return []
                const wanted = new Map(
                    refs.map((ref) => [`${ref.templateId}@${ref.version}`, ref])
                )
                const rows = await db
                    .select()
                    .from(templateVerifications)
                    .where(
                        inArray(templateVerifications.templateId, [
                            ...new Set(refs.map((ref) => ref.templateId)),
                        ])
                    )
                    .orderBy(desc(templateVerifications.checkedAt))
                const found = new Map<string, TemplateVerificationRecord>()
                for (const row of rows) {
                    const refKey = `${row.templateId}@${row.version}`
                    if (!wanted.has(refKey) || found.has(refKey)) continue
                    found.set(refKey, toTemplateVerification(row))
                }
                return [...found.values()]
            })
        })
    }
    // ── Registry sources & events (G07-F5) ─────────────────────────────────

    listRegistrySources() {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(templateRegistrySources)
                    .orderBy(templateRegistrySources.name)
                return rows.map(toRegistrySource)
            })
        })
    }

    findRegistrySourceById(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(templateRegistrySources)
                    .where(eq(templateRegistrySources.id, id))
                    .limit(1)
                return row === undefined ? null : toRegistrySource(row)
            })
        })
    }

    createRegistrySource(input: {
        id: string
        name: string
        url: string | null
        trust: 'trusted' | 'untrusted'
        publicKey: string | null
        keyFingerprint: string | null
        createdBy: string | null
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const now = new Date()
                const [row] = await db
                    .insert(templateRegistrySources)
                    .values({
                        id: input.id,
                        name: input.name,
                        url: input.url,
                        trust: input.trust,
                        publicKey: input.publicKey,
                        keyFingerprint: input.keyFingerprint,
                        createdBy: input.createdBy,
                        createdAt: now,
                        updatedAt: now,
                    })
                    .returning()
                if (row === undefined) {
                    throw new ProjectConflict({
                        reason: `Registry source "${input.id}" could not be created`,
                    })
                }
                return toRegistrySource(row)
            })
        })
    }

    updateRegistrySource(
        id: string,
        updates: {
            name?: string
            url?: string | null
            trust?: 'trusted' | 'untrusted'
            publicKey?: string | null
            keyFingerprint?: string | null
            lastSyncedAt?: Date | null
            lastSyncStatus?: 'succeeded' | 'failed' | 'refused' | null
            lastSyncError?: string | null
        }
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(templateRegistrySources)
                    .set({ ...updates, updatedAt: new Date() })
                    .where(eq(templateRegistrySources.id, id))
                    .returning()
                return row === undefined ? null : toRegistrySource(row)
            })
        })
    }

    deleteRegistrySource(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .delete(templateRegistrySources)
                    .where(eq(templateRegistrySources.id, id))
                    .returning({ id: templateRegistrySources.id })
                return row !== undefined
            })
        })
    }

    recordRegistryEvent(input: {
        sourceId: string
        action: 'sync' | 'publish' | 'verify'
        status: 'succeeded' | 'failed' | 'refused'
        manifestDigest?: string | null
        signatureStatus?: 'valid' | 'invalid' | 'missing' | 'unavailable' | null
        signer?: string | null
        error?: string | null
        evidence?: Record<string, unknown> | null
        actor: string | null
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .insert(templateRegistryEvents)
                    .values({
                        id: randomUUID(),
                        sourceId: input.sourceId,
                        action: input.action,
                        status: input.status,
                        manifestDigest: input.manifestDigest ?? null,
                        signatureStatus: input.signatureStatus ?? null,
                        signer: input.signer ?? null,
                        error: input.error ?? null,
                        evidence: input.evidence ?? null,
                        actor: input.actor,
                        createdAt: new Date(),
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error('The registry event could not be recorded')
                }
                return toRegistryEvent(row)
            })
        })
    }

    listRegistryEvents(sourceId?: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(templateRegistryEvents)
                    .where(
                        sourceId === undefined
                            ? sql`true`
                            : eq(templateRegistryEvents.sourceId, sourceId)
                    )
                    .orderBy(desc(templateRegistryEvents.createdAt))
                    .limit(100)
                return rows.map(toRegistryEvent)
            })
        })
    }

    // ── Rollouts (G07-F5) ──────────────────────────────────────────────────

    createRollout(input: {
        installationId: string
        templateId: string
        projectId: string
        serviceId: string | null
        fromVersion: string
        toVersion: string
        transformIds: readonly string[]
        mode: TemplateRolloutMode
        state: TemplateRolloutState
        deploymentId?: string | null
        provenance: Record<string, unknown>
        error?: string | null
        requestedBy: string | null
        appliedAt?: Date | null
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const now = new Date()
                const [row] = await db
                    .insert(templateRollouts)
                    .values({
                        id: randomUUID(),
                        installationId: input.installationId,
                        templateId: input.templateId,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        fromVersion: input.fromVersion,
                        toVersion: input.toVersion,
                        transformIds: [...input.transformIds],
                        mode: input.mode,
                        state: input.state,
                        deploymentId: input.deploymentId ?? null,
                        provenance: input.provenance,
                        error: input.error ?? null,
                        requestedBy: input.requestedBy,
                        createdAt: now,
                        updatedAt: now,
                        appliedAt: input.appliedAt ?? null,
                    })
                    .returning()
                if (row === undefined) {
                    throw new ProjectConflict({
                        reason: 'The template rollout could not be recorded',
                    })
                }
                return toTemplateRollout(row)
            })
        })
    }

    updateRollout(
        id: string,
        updates: {
            state?: TemplateRolloutState
            deploymentId?: string | null
            error?: string | null
            provenance?: Record<string, unknown>
            appliedAt?: Date | null
        }
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(templateRollouts)
                    .set({ ...updates, updatedAt: new Date() })
                    .where(eq(templateRollouts.id, id))
                    .returning()
                if (row === undefined) {
                    throw new ResourceNotFound({
                        entity: 'TemplateRollout',
                        id,
                    })
                }
                return toTemplateRollout(row)
            })
        })
    }

    listRollouts(input: { installationId?: string; projectId?: string }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const filters: SQL[] = []
                if (input.installationId !== undefined)
                    filters.push(
                        eq(
                            templateRollouts.installationId,
                            input.installationId
                        )
                    )
                if (input.projectId !== undefined)
                    filters.push(
                        eq(templateRollouts.projectId, input.projectId)
                    )
                if (filters.length === 0) return []
                const rows = await db
                    .select()
                    .from(templateRollouts)
                    .where(and(...filters))
                    .orderBy(desc(templateRollouts.createdAt))
                    .limit(100)
                return rows.map(toTemplateRollout)
            })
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
