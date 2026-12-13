import { Context, Effect } from 'effect'

import { templateCreateInputSchema } from '@deployer/contracts-entities'
import type {
    TemplateRegistryManifestImportInput,
    TemplateRegistryManifestImportResult,
    TemplateRegistryManifestListResult,
    TemplateRegistryManifestSummary,
    TemplateRegistrySource,
} from '@deployer/project-contracts/modules/template/index'

import {
    ProjectConflict,
    ProjectInvalid,
} from '@/modules/project/domain/project/project.errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { TemplateStore } from '../../repositories/template.repository'
import { TemplateRegistryUntrusted } from '../../template.errors'

import { TEMPLATE_CATALOGUE_VERSIONS } from '../template-catalogue/template-catalogue'
import { validateTemplate } from '../template-rules/template-rules'
import { TEMPLATE_REGISTRY_TRUST_POLICY } from '../template-version-manifests'

import type { CatalogueVersionRow } from '../../repositories/template.repository'

export type TemplateRegistryServiceShape = {
    readonly listManifests: () => Effect.Effect<
        TemplateRegistryManifestListResult,
        unknown,
        DatabasePort | TemplateStore
    >
    readonly importManifest: (
        input: TemplateRegistryManifestImportInput
    ) => Effect.Effect<
        TemplateRegistryManifestImportResult,
        unknown,
        DatabasePort | TemplateStore
    >
}

const BUILTIN_SOURCE: TemplateRegistrySource = {
    id: 'builtin',
    name: 'Deployer built-in catalogue',
    url: null,
    trust: 'trusted',
}

type StoredRegistry = {
    readonly source: TemplateRegistrySource
    readonly importedAt: string | null
}

/** The provenance marker the importer writes at `metadata.registry`. */
function storedRegistryOf(
    metadata: Record<string, unknown> | null
): StoredRegistry | null {
    const raw = metadata?.registry
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
        return null
    const record = raw as Record<string, unknown>
    const id = record.id
    const name = record.name
    if (typeof id !== 'string' || id.length === 0) return null
    if (typeof name !== 'string' || name.length === 0) return null
    const url = record.url
    return {
        source: {
            id,
            name,
            url: typeof url === 'string' && url.length > 0 ? url : null,
            trust: record.trust === 'untrusted' ? 'untrusted' : 'trusted',
        },
        importedAt:
            typeof record.importedAt === 'string' &&
            !Number.isNaN(Date.parse(record.importedAt))
                ? record.importedAt
                : null,
    }
}

function laterIso(left: string | null, right: string | null): string | null {
    if (left === null) return right
    if (right === null) return left
    return left > right ? left : right
}

function validationProblemsOf(
    validation: ReturnType<typeof validateTemplate>
): string {
    return validation.issues
        .filter((entry) => entry.severity === 'error')
        .map((entry) => {
            const path = entry.path.join('.')
            return path.length > 0 ? `${path}: ${entry.message}` : entry.message
        })
        .join('; ')
}

/**
 * Registry manifests: the built-in source, the imported ones, and the import
 * rule.
 *
 * ── WHY IMPORT IS METADATA-ONLY ─────────────────────────────────────────────
 * A registry ships a template BODY per version. The project service already
 * stores exactly that: one row per `(key, version)` with a config JSON. Import
 * therefore writes rows, not a migration: no schema change, no new table, and the
 * provenance lives in `metadata.registry` where the version view already reads it.
 *
 * ── TRUST IS A GATE, NOT A LABEL ───────────────────────────────────────────
 * An `untrusted` source would persist installable config written by a third
 * party, so it is refused unless the caller explicitly opts in. And an operator
 * row is never overwritten by an import from a different source: only the same
 * source may update what it wrote, plus system rows (which the catalogue owns).
 */
export class TemplateRegistryService extends Context.Service<
    TemplateRegistryService,
    TemplateRegistryServiceShape
>()('project/TemplateRegistryService') {
    static readonly live = class TemplateRegistryServiceImpl implements TemplateRegistryServiceShape {
        /** The registry screen: the built-in source, imported sources and the policy. */
        listManifests(): ReturnType<
            TemplateRegistryServiceShape['listManifests']
        > {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const rows = yield* store.listRegistryRows()

                const groups = new Map<
                    string,
                    {
                        source: TemplateRegistrySource
                        keys: Set<string>
                        versions: number
                        importedAt: string | null
                    }
                >()
                for (const row of rows) {
                    const stored = storedRegistryOf(row.metadata)
                    if (stored === null) continue
                    const existing = groups.get(stored.source.id)
                    if (existing === undefined) {
                        groups.set(stored.source.id, {
                            source: stored.source,
                            keys: new Set([row.key]),
                            versions: 1,
                            importedAt: stored.importedAt,
                        })
                        continue
                    }
                    existing.keys.add(row.key)
                    existing.versions += 1
                    existing.importedAt = laterIso(
                        existing.importedAt,
                        stored.importedAt
                    )
                }

                const imported: TemplateRegistryManifestSummary[] = [
                    ...groups.values(),
                ]
                    .map((group) => ({
                        source: group.source,
                        templateCount: group.keys.size,
                        versionCount: group.versions,
                        importedAt: group.importedAt,
                        isDefault: false,
                    }))
                    .sort((left, right) =>
                        left.source.name.localeCompare(right.source.name)
                    )

                const builtin: TemplateRegistryManifestSummary = {
                    source: BUILTIN_SOURCE,
                    templateCount: new Set(
                        TEMPLATE_CATALOGUE_VERSIONS.map(
                            (entry) => entry.template.key
                        )
                    ).size,
                    versionCount: TEMPLATE_CATALOGUE_VERSIONS.length,
                    importedAt: null,
                    isDefault: true,
                }

                const result: TemplateRegistryManifestListResult = {
                    manifests: [builtin, ...imported],
                    policy: TEMPLATE_REGISTRY_TRUST_POLICY,
                }
                return result
            })
        }

        /** Ingest one registry manifest as row-shaped template versions. */
        importManifest(
            input: TemplateRegistryManifestImportInput
        ): ReturnType<TemplateRegistryServiceShape['importManifest']> {
            return Effect.gen(function* () {
                const store = yield* TemplateStore
                const source = input.manifest.source
                const allowUntrusted = input.allowUntrusted ?? false
                if (source.trust === 'untrusted' && !allowUntrusted) {
                    return yield* Effect.fail(
                        new TemplateRegistryUntrusted({
                            reason: `Registry source "${source.name}" is untrusted; resend the import with allowUntrusted to accept its templates`,
                        })
                    )
                }

                const importedAt = new Date().toISOString()
                const rows: CatalogueVersionRow[] = []
                const problems: string[] = []
                const seen = new Set<string>()

                for (const template of input.manifest.templates) {
                    for (const version of template.versions) {
                        const ref = `${template.key}@${version.version}`
                        // A manifest that repeats a version is one stored row, not two.
                        if (seen.has(ref)) continue
                        seen.add(ref)

                        const metadata: Record<string, unknown> = {
                            ...(template.metadata ?? {}),
                            registry: {
                                id: source.id,
                                name: source.name,
                                url: source.url,
                                trust: source.trust,
                                importedAt,
                            },
                            versionInfo: {
                                releasedAt: version.releasedAt ?? null,
                                changelog: version.changelog ?? null,
                                breaking: version.breaking ?? false,
                                deprecated: version.deprecated ?? false,
                                installable: version.installable ?? true,
                            },
                            ...(version.configManifest === undefined
                                ? {}
                                : {
                                      versionManifest: version.configManifest,
                                  }),
                        }
                        const parsed = templateCreateInputSchema.safeParse({
                            key: template.key,
                            name: template.name,
                            ...(template.description === null
                                ? {}
                                : { description: template.description }),
                            kind: template.kind,
                            scope: template.scope,
                            version: version.version,
                            status: template.status,
                            isSystem: template.isSystem,
                            metadata,
                            config: version.config,
                        })
                        if (!parsed.success) {
                            problems.push(
                                `${ref}: ${parsed.error.issues
                                    .map((entry) => {
                                        const path = entry.path
                                            .map(String)
                                            .join('.')
                                        return path.length > 0
                                            ? `${path}: ${entry.message}`
                                            : entry.message
                                    })
                                    .join('; ')}`
                            )
                            continue
                        }
                        const validation = validateTemplate(parsed.data)
                        if (!validation.valid) {
                            problems.push(
                                `${ref}: ${validationProblemsOf(validation)}`
                            )
                            continue
                        }
                        rows.push({ template: parsed.data, metadata })
                    }
                }

                if (problems.length > 0) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `The registry manifest has invalid templates: ${problems.join('; ')}`,
                        })
                    )
                }

                // Preflight every row: an operator row is theirs unless the SAME
                // source wrote it; a system row belongs to the catalogue and may be
                // refreshed.
                const existing = yield* store.findVersionsByKeys(
                    rows.map((row) => ({
                        key: row.template.key,
                        version: row.template.version,
                    }))
                )
                const conflicts = existing.filter((row) => {
                    if (row.isSystem) return false
                    return (
                        storedRegistryOf(row.metadata)?.source.id !== source.id
                    )
                })
                if (conflicts.length > 0) {
                    return yield* Effect.fail(
                        new ProjectConflict({
                            reason: `The import would overwrite operator template rows: ${conflicts
                                .map((row) => `${row.key}@${row.version}`)
                                .join(', ')}`,
                        })
                    )
                }

                const written = yield* store.upsertRegistryVersions(rows)
                const result: TemplateRegistryManifestImportResult = {
                    sourceId: source.id,
                    trust: source.trust,
                    templates: input.manifest.templates.length,
                    versions: rows.length,
                    inserted: written.inserted,
                    updated: written.updated,
                }
                return result
            })
        }
    }
}
