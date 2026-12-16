import { Context, Effect } from 'effect'

import type {
    TemplateBrowseCatalogueInput,
    TemplateCatalogue,
    TemplateDetailSection,
    TemplateListInput,
    TemplateParametersValidationInput,
    TemplateParametersValidationResult,
    TemplateRunVerificationInput,
    TemplateVerificationSummary,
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
    templateCreatesOf,
    templateParametersOf,
    templateVersionDescriptorOf,
} from '@deployer/project-contracts/modules/template/index'
import type {
    TemplateInstallInput,
    TemplateListRolloutsInput,
    TemplateRegistryCreateSourceInput,
    TemplateRegistryEventListInput,
    TemplateRegistryManifestImportInput,
    TemplateRegistryPublishInput,
    TemplateRegistrySyncSourceInput,
    TemplateRegistryUpdateSourceInput,
    TemplateRegistryVerifyInput,
    TemplateRolloutInput,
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
 * installations + versions/config + validation + compatibility + marketplace
 * parameters/creates/verification). The project
 * service owns every rule; this class asks for the sections concurrently and
 * composes the payload the screen renders. It is not a one-to-one proxy: only the
 * actions whose rules/access must stay at the owner are forwarded, plus the
 * marketplace v2 procedures (`browseCatalogue`, `validateParameters`,
 * `runVerification`) whose owner-side search/validation/verification the edge
 * passes through (secret-stripping validation output on the way out).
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
            const templates = clients.effectFor('project', templateContract)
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
     * Marketplace browse: forwarded verbatim to the owner.
     *
     * Search, facets, sorting and pagination are the owner's job (that is the
     * marketplace v2 feature). The edge must NOT fetch a page and filter it
     * itself: a client-side filter over one page would silently drop matches
     * the owner never returned and break the owner's page counts.
     */
    browseCatalogue(input: { query?: TemplateBrowseCatalogueInput }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .browseCatalogue(input)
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
            const templates = clients.effectFor('project', templateContract)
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
                verification,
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
                    optional(
                        sections,
                        'verification',
                        templates.getVerification({
                            templateId: template.id,
                            version: template.version,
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
                // Pure project-contract derivations from the stored row, the
                // same pattern as the `templateConfigViewOf` fallback above:
                // the owner defines what a parameter / created resource is,
                // the edge only applies its helper.
                parameters: templateParametersOf(template),
                creates: templateCreatesOf(template),
                // `getVerification` already answers the summary shape; a
                // failed read degrades to the unverified summary above.
                verification:
                    track('verification', verification) ?? unverifiedSummary,
                notChecked,
            }
        })
    }

    create(input: TemplateCreateInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .create(input)
        })
    }

    update(input: TemplateUpdateInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .update(input)
        })
    }

    delete(input: { params: { id: string } }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .delete(input)
        })
    }

    previewVersionMigration(input: TemplateVersionMigrationPreviewInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .previewVersionMigration(input)
        })
    }

    applyVersionMigration(input: TemplateVersionMigrationApplyInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .applyVersionMigration(input)
        })
    }

    /**
     * Parameter validation, forwarded to the owner, then secret-stripped.
     *
     * ── DEFENSE IN DEPTH ─────────────────────────────────────────────────────
     * The owner must already keep secret/generated values out of
     * `normalizedValues`. This edge does not trust that alone: any normalized
     * value whose parameter is `secret` or `generated` is removed here, so a
     * future owner regression cannot leak a generated secret (or an entered
     * secret) to the browser. Field errors are kept as-is — they name the
     * problem without carrying the value. Unknown keys are NOT stripped here:
     * unknown-field errors are the owner's call.
     */
    validateParameters(input: TemplateParametersValidationInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            const result = yield* clients
                .effectFor('project', templateContract)
                .validateParameters(input)
            return withoutSecretValues(result)
        })
    }

    /**
     * Run verification for one template version, forwarded verbatim. The
     * owner asserts the operator; the edge only authenticates (see the
     * controller's DELEGATED reason).
     */
    runVerification(input: TemplateRunVerificationInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .runVerification(input)
        })
    }

    /** The write that creates real resources, so it must cross the edge gate. */
    install(input: TemplateInstallInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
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
                .effectFor('project', templateContract)
                .importRegistryManifest(input)
        })
    }

    // ── G07-F5: registry trust + rollout forwarding ────────────────────────

    listRegistryManifests() {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .listRegistryManifests()
        })
    }

    listRegistrySources() {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .listRegistrySources()
        })
    }

    createRegistrySource(input: TemplateRegistryCreateSourceInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .createRegistrySource(input)
        })
    }

    updateRegistrySource(input: {
        params: { id: string }
        body: TemplateRegistryUpdateSourceInput
    }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .updateRegistrySource(input)
        })
    }

    deleteRegistrySource(input: {
        params: { id: string }
        body: { sourceId: string }
    }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .deleteRegistrySource(input)
        })
    }

    listRegistryEvents(input: { query?: TemplateRegistryEventListInput }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .listRegistryEvents(input)
        })
    }

    syncRegistrySource(input: TemplateRegistrySyncSourceInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .syncRegistrySource(input)
        })
    }

    publishRegistryManifest(input: TemplateRegistryPublishInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .publishRegistryManifest(input)
        })
    }

    verifyRegistrySignature(input: TemplateRegistryVerifyInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .verifyRegistrySignature(input)
        })
    }

    rolloutVersion(input: TemplateRolloutInput) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .rolloutVersion(input)
        })
    }

    listRollouts(input: { query?: TemplateListRolloutsInput }) {
        return Effect.gen(function* () {
            const clients = yield* TemplateClientsPort
            return yield* clients
                .effectFor('project', templateContract)
                .listRollouts(input)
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
 * The validation result with every secret/generated parameter's normalized
 * value removed. Defense in depth only — see `validateParameters`.
 */
function withoutSecretValues(
    result: TemplateParametersValidationResult
): TemplateParametersValidationResult {
    const secretKeys = result.parameters
        .filter((parameter) => parameter.secret || parameter.generated)
        .map((parameter) => parameter.key)
    if (secretKeys.length === 0) return result

    const secretKeySet = new Set(secretKeys)
    const normalizedValues: Record<string, string> = Object.fromEntries(
        Object.entries(result.normalizedValues).filter(
            ([key]) => !secretKeySet.has(key)
        )
    )
    return { ...result, normalizedValues }
}

/** The badge summary when no verification was read for this version. */
const unverifiedSummary: TemplateVerificationSummary = {
    state: 'unverified',
    version: null,
    checkedAt: null,
    evidence: null,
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
