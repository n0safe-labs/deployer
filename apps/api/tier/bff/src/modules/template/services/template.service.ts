import { Context, Effect } from 'effect'

import type {
    TemplateCatalogue,
    TemplateDetailSection,
    TemplateListInput,
} from '@deployer/bff-contracts'
import type {
    DeploymentTemplate,
    TemplateCompatibilityValidationInput,
    TemplateCreateInput,
    TemplateNodeFacts,
    TemplateUpdateInput,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationPreviewInput,
} from '@deployer/contracts-entities'
import {
    compareTemplateVersions,
    templateConfigViewOf,
    templateContract,
    templateVersionDescriptorOf,
} from '@deployer/project-contracts/modules/template/index'
import type {
    TemplateInstallInput,
    TemplateRegistryManifestImportInput,
} from '@deployer/project-contracts/modules/template/index'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { TemplateClientsPort } from '../template.clients.port'

/**
 * Templates — the screen reads and the writes that need the edge gate.
 *
 * ── WHAT THIS SERVICE OWNS ──────────────────────────────────────────────────
 * Two composed reads: `catalogue` (one card per key with its version timeline,
 * plus the newest version the transforms reach) and `detail` (row +
 * installations + versions/config + validation + compatibility). The project
 * service owns every rule; this class asks for the sections concurrently and
 * composes the payload the screen renders. It is not a one-to-one proxy: only the
 * actions whose rules/access must stay at the owner are forwarded.
 *
 * ── WHY FAILURES ARE NAMED, NOT QUOTED ─────────────────────────────────────
 * `notChecked` carries section NAMES. A client error message can contain a URL or
 * a credential fragment; it is logged here and never copied into the payload.
 */
class TemplateServiceImpl {
    /**
     * One read for the catalogue page: one card per key with its version
     * timeline, plus the newest version the registered transforms reach.
     */
    catalogue(input: { query: TemplateListInput }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            const templates = clients.bindEffect('project', templateContract)
            const page = yield* templates.list(input)

            const sections: Section[] = []
            const migrations = yield* optional(
                sections,
                'migrations',
                templates.listVersionMigrations({ query: {} })
            )

            const notChecked: 'migrations'[] =
                migrations === null ? ['migrations'] : []

            const grouped = groupCatalogueRows(page.data)

            return {
                data: grouped.data,
                latestVersions: migrations?.latestVersions ?? [],
                notChecked,
                entries: grouped.entries,
            }
        })
    }

    /**
     * One read for the detail page. The template row is required (a 404 stays a
     * 404); every other section degrades and is named in `notChecked`.
     */
    detail(input: {
        params: { templateId: string }
        body: { target?: TemplateNodeFacts }
    }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            const templates = clients.bindEffect('project', templateContract)
            const template = yield* templates.findById({
                params: { id: input.params.templateId },
            })

            const sections: Section[] = []
            const notChecked: TemplateDetailSection[] = []
            const track = <A>(name: TemplateDetailSection, value: A | null) => {
                if (value === null) notChecked.push(name)
                return value
            }

            const compatibilityInput: TemplateCompatibilityValidationInput = {
                templateId: template.id,
                ...(input.body.target === undefined
                    ? {}
                    : { target: input.body.target }),
            }

            const [
                installations,
                migrations,
                validation,
                gateCompatibility,
                timeline,
            ] = yield* Effect.all(
                [
                    optional(
                        sections,
                        'installations',
                        templates.listInstallations({
                            query: { templateId: template.id },
                        })
                    ),
                    optional(
                        sections,
                        'migrations',
                        templates.listVersionMigrations({ query: {} })
                    ),
                    optional(
                        sections,
                        'validation',
                        templates.validate({
                            template: validationInputOf(template),
                        })
                    ),
                    // The install gate is server-sourced; the what-if below
                    // never replaces it.
                    optional(
                        sections,
                        'installCompatibility',
                        templates.validateCompatibility({
                            templateId: template.id,
                        })
                    ),
                    // The timeline and the install form: one read owns both, so
                    // the panel and the form never disagree about the versions.
                    optional(
                        sections,
                        'versions',
                        templates.versionView({
                            params: { id: template.id },
                        })
                    ),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const versionView = track('versions', timeline)

            const compatibility =
                input.body.target === undefined
                    ? gateCompatibility
                    : yield* optional(
                          sections,
                          'compatibility',
                          templates.validateCompatibility(compatibilityInput)
                      )

            const installCompatibility = track(
                'installCompatibility',
                gateCompatibility
            )

            return {
                template,
                installations:
                    track('installations', installations)?.data ?? [],
                migrations: track('migrations', migrations) ?? {
                    transforms: [],
                    latestVersions: [],
                },
                // The timeline read is optional, but a failed one must not blank
                // the panel: the row itself is a one-entry timeline and the
                // fallback config view is what the install form always rendered.
                versions: versionView?.versions ?? [
                    templateVersionDescriptorOf(template),
                ],
                versionManifests: versionView?.manifests ?? [],
                config: versionView?.config ?? templateConfigViewOf(template),
                validation: track('validation', validation),
                installCompatibility,
                compatibility:
                    input.body.target === undefined
                        ? installCompatibility
                        : track('compatibility', compatibility),
                compatibilitySource:
                    input.body.target === undefined
                        ? ('none' as const)
                        : ('operator-what-if' as const),
                notChecked,
            }
        })
    }

    create(input: TemplateCreateInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .create(input)
        })
    }

    update(input: TemplateUpdateInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .update(input)
        })
    }

    delete(input: { params: { id: string } }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .delete(input)
        })
    }

    previewVersionMigration(input: TemplateVersionMigrationPreviewInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .previewVersionMigration(input)
        })
    }

    applyVersionMigration(input: TemplateVersionMigrationApplyInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .applyVersionMigration(input)
        })
    }

    /** The write that creates real resources, so it must cross the edge gate. */
    install(input: TemplateInstallInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .install(input)
        })
    }

    /**
     * A registry manifest is an ACTION, not a screen: the owner validates it and
     * writes the rows, and its admin rule is the authoritative gate. The edge only
     * proves the caller is authenticated. The registry LIST read stays unmounted:
     * the composed detail read already carries registry state, so a pass-through
     * list would be a second, unused surface.
     */
    importRegistryManifest(input: TemplateRegistryManifestImportInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .bindEffect('project', templateContract)
                .importRegistryManifest(input)
        })
    }
}

/**
 * Group the stored rows into one catalogue card per key.
 *
 * ── WHY THE EDGE GROUPS ────────────────────────────────────────────────────
 * The owner stores one row per version, so `list` answers with several rows for
 * one template key. The catalogue shows one card per key, with a version picker
 * beside it: `data` is the newest row (the card a list-only renderer shows) and
 * `entries` carries the whole timeline for the picker. Grouping at the edge keeps
 * a screen that fetched one page able to offer every version on that page.
 *
 * ── WHY THE KEY ORDER OUTLIVES THE SORT ────────────────────────────────────
 * Key order is first-seen order — the owner's page order, which the catalogue
 * page relies on. Inside a key, semver decides the representative, never the
 * page's `updatedAt` sort: a republished 1.x row must not hide 2.0.0.
 */
function groupCatalogueRows(rows: readonly DeploymentTemplate[]) {
    const byKey = new Map<string, DeploymentTemplate[]>()
    for (const row of rows) {
        const group = byKey.get(row.key)
        if (group === undefined) byKey.set(row.key, [row])
        else group.push(row)
    }

    const data: DeploymentTemplate[] = []
    const entries: TemplateCatalogue['entries'] = []
    for (const [key, group] of byKey) {
        const ordered = [...group].sort((left, right) =>
            compareTemplateVersions(right.version, left.version)
        )
        const representative = ordered[0]
        if (representative === undefined) continue
        data.push(representative)
        entries.push({
            key,
            templateId: representative.id,
            latestVersion: representative.version,
            versions: ordered.map(templateVersionDescriptorOf),
        })
    }
    return { data, entries }
}

/**
 * The stored row as `template.validate` reads it. The validation contract takes
 * the candidate untyped on purpose, so this is the same shape the owner stores.
 */
function validationInputOf(template: DeploymentTemplate) {
    return {
        key: template.key,
        name: template.name,
        ...(template.description === null
            ? {}
            : { description: template.description }),
        kind: template.kind,
        scope: template.scope,
        version: template.version,
        status: template.status,
        isSystem: template.isSystem,
        ...(template.metadata === null ? {} : { metadata: template.metadata }),
        config: template.config,
    }
}

export type TemplateServiceShape = TemplateServiceImpl

export class TemplateService extends Context.Service<
    TemplateService,
    TemplateServiceShape
>()('bff/TemplateService') {
    static readonly live = TemplateServiceImpl
}
