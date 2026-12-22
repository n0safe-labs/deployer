import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Exit } from 'effect'

import type { HttpRequest } from '@n0safe-labs/effect-core'

import {
    appTemplateConfigSchema,
    databaseTemplateConfigSchema,
} from '@deployer/contracts-entities'
import type {
    AppTemplateConfig,
    DatabaseTemplateConfig,
    DeploymentTemplate,
    TemplateCompatibilityValidationInput,
    TemplateCreateInput,
    TemplateMigrationSafetyCheck,
    TemplateRequirements,
    TemplateResolveInput,
    TemplateSetResolveInput,
    TemplateSetResolveResult,
    TemplateSetValidationInput,
    TemplateSetValidationResult,
    TemplateUpdateInput,
    TemplateValidationIssue,
    TemplateValidationResult,
    TemplateVersionMigrationApplyInput,
    TemplateVersionMigrationApplyResult,
    TemplateVersionMigrationListInput,
    TemplateVersionMigrationListResult,
    TemplateVersionMigrationPreviewInput,
    TemplateVersionMigrationPreviewResult,
} from '@deployer/contracts-entities'
import type { ServiceCreateInput } from '@deployer/project-contracts/modules/service/crud/create'
import {
    browseMarketplaceCards,
    compareTemplateVersions,
    templateConfigViewOf,
    templateCreatesOf,
    templateMetadataString,
    templateMetadataStrings,
    templateParametersOf,
    templateVersionConfigManifestSchema,
    templateVersionDescriptorOf,
    validateTemplateParameterValues,
    type TemplateBrowseCatalogueInput,
    type TemplateInstallInput,
    type TemplateListInput,
    type TemplateMarketplaceCard,
    type TemplateParametersValidationInput,
    type TemplateParametersValidationResult,
    type TemplateDeploySmokeEvidence,
    type TemplateRollout,
    type TemplateRolloutMode,
    type TemplateRolloutResult,
    type TemplateVerificationAssertion,
    type TemplateVerificationRecord,
    type TemplateVerificationSummary,
    type TemplateVersionConfigManifest,
} from '@deployer/project-contracts/modules/template/index'
import {
    databaseContract,
    deploymentContract,
} from '@deployer/runtime-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ServiceClient } from '@deployer/shared/server'
import { canonicalJson } from '@deployer/shared-utils/canonical-json'

import { ConfigRevisionStore } from '@/modules/config-history/repositories/config-history.repository'
import { ConfigHistoryService } from '@/modules/config-history/services/config-history.service'
import { forwardedAuthHeaders } from '@/modules/network/forwarded-auth'
import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project/project.errors'
import type { AttemptFailure } from '@/modules/project/project-effects'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { ProjectService } from '@/modules/project/services/project/project.service'
import { ServiceStore } from '@/modules/service/repositories/service.repository'
import { ServiceService } from '@/modules/service/services/service/service.service'
import { ServiceEventService } from '@/modules/service/services/service-event.service'

import { ProjectDb } from '@project/core/database/project-db'
import { RuntimeConfigurationAccessor } from '@project/core/ports/runtime-configuration-accessor.port'

import {
    TemplateStore,
    type TemplateStoreShape,
} from '../../repositories/template.repository'
import {
    TemplateIncompatible,
    TemplateInstallCompensationFailed,
    TemplateParameterInvalid,
    TemplateMigrationConfirmationRequired,
    TemplateMigrationDirection,
    TemplateMigrationGap,
    TemplateMigrationIncompatible,
    TemplateMigrationInvalid,
    TemplateDependencyUnavailable,
    TemplateMigrationKindMismatch,
    TemplateMigrationSourceMismatch,
} from '../../template.errors'
import {
    TEMPLATE_CATALOGUE_BY_KEY,
    TEMPLATE_CATALOGUE_REVISION,
    TEMPLATE_CATALOGUE_VERSIONS,
} from '../template-catalogue/template-catalogue'
import {
    buildCompatibilityMatrix,
    latestTemplateVersions,
    listVersionTransforms,
    previewVersionMigration as previewVersionMigrationRules,
    resolveTemplateChain,
    validateCompatibility,
    validateTemplate,
    validateTemplateSemantic,
    validateTemplateSet,
    validateTemplateStructural,
} from '../template-rules/template-rules'
import { TEMPLATE_VERSION_MANIFESTS } from '../template-version-manifests'

import type { ContractRouterClient } from '@orpc/contract'

export type TemplateServiceShape = TemplateServiceImpl

function secretFor(generator: 'password' | 'hex32' | 'uuid'): string {
    if (generator === 'uuid') return randomUUID()
    if (generator === 'hex32') return randomBytes(16).toString('hex')
    return randomBytes(24).toString('base64url')
}

function isInstallable(
    template: DeploymentTemplate
): template is DeploymentTemplate & { kind: 'app' | 'database' } {
    return template.kind === 'app' || template.kind === 'database'
}

type InstallConfig =
    | { readonly kind: 'app'; readonly config: AppTemplateConfig }
    | { readonly kind: 'database'; readonly config: DatabaseTemplateConfig }

/** A stored config that no longer matches its kind schema is a refusal, not a crash. */
function configInvalid(
    template: DeploymentTemplate,
    error: {
        readonly issues: readonly { path: PropertyKey[]; message: string }[]
    }
): ProjectInvalid {
    const details = error.issues.map((entry) => {
        const path = entry.path.map((part) => String(part)).join('.')
        return path.length > 0 ? `${path}: ${entry.message}` : entry.message
    })
    return new ProjectInvalid({
        reason: `Template "${template.key}" (${template.kind}) has an invalid config: ${details.join('; ')}`,
    })
}

/**
 * How long the project process waits for a runtime peer, in milliseconds.
 *
 * It stays BELOW the edge's 15 s service deadline so this process gives up first
 * and can compensate before the browser sees a timeout.
 */
const RUNTIME_PROVISION_TIMEOUT_MS = 10_000
/** The cleanup leg: enough to delete a managed database, still bounded. */
const RUNTIME_COMPENSATION_TIMEOUT_MS = 4_000

/**
 * The effect client for a call that must carry the caller's credentials.
 *
 * ── WHY THIS SHAPE ──────────────────────────────────────────────────────────
 * `ServiceClient.effectClientFor` is the deadline/cancellation-capable client, but
 * it has no header variant, and runtime's procedures authenticate the forwarded
 * caller. `createEffectClient` itself is exactly this `Effect.tryPromise` with the
 * fiber's `AbortSignal`, so interruption aborts the underlying HTTP call here too;
 * the call site adds the deadline with `Effect.timeoutOrElse`.
 */
function callRuntime<A>(
    call: (options: { signal: AbortSignal }) => Promise<A>
): Effect.Effect<A, unknown> {
    return Effect.tryPromise({
        try: (signal) => call({ signal }),
        catch: (cause) => cause,
    })
}

/** A cause's message, for a log line only. Never put this in a public refusal. */
function causeText(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/** A delete of a row that is already gone is a success, not a lost database. */
function isNotFoundCause(cause: unknown): boolean {
    return (
        typeof cause === 'object' &&
        cause !== null &&
        'code' in cause &&
        (cause as { readonly code?: unknown }).code === 'NOT_FOUND'
    )
}

/** Which rows install must create, from the template's declared config. */
function installConfig(
    template: DeploymentTemplate
): Effect.Effect<InstallConfig, ProjectInvalid> {
    return Effect.suspend((): Effect.Effect<InstallConfig, ProjectInvalid> => {
        if (template.kind === 'database') {
            const parsed = databaseTemplateConfigSchema.safeParse(
                template.config
            )
            return parsed.success
                ? Effect.succeed({ kind: 'database', config: parsed.data })
                : Effect.fail(configInvalid(template, parsed.error))
        }
        const parsed = appTemplateConfigSchema.safeParse(template.config)
        return parsed.success
            ? Effect.succeed({ kind: 'app', config: parsed.data })
            : Effect.fail(configInvalid(template, parsed.error))
    })
}

/**
 * `volumeMounts` in the form the deploy resolver reads.
 *
 * The mount is emitted unnamed on purpose: a template-level `volume` name would
 * be shared by every install of that template, so the runtime derives a stable
 * name from the created service id instead (`stableVolumeName`).
 */
function templateVolumeMounts(
    mounts: readonly {
        readonly volume: string
        readonly target: string
        readonly readOnly: boolean
    }[]
): string[] {
    return mounts.map((mount) =>
        mount.readOnly ? `${mount.target}:ro` : mount.target
    )
}

/** A stored row as the create/validate contract accepts it. */
function validationInputOf(template: DeploymentTemplate): TemplateCreateInput {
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
    } as TemplateCreateInput
}

/** The requirements an app/database config declares, if any. */
function requirementsOf(config: unknown): TemplateRequirements | undefined {
    const app = appTemplateConfigSchema.safeParse(config)
    if (app.success) return app.data.requires
    const database = databaseTemplateConfigSchema.safeParse(config)
    return database.success ? database.data.requires : undefined
}

/**
 * The manifests the version view returns: the built-in steps for this kind plus
 * any a stored row persisted at `metadata.versionManifest`, deduped by id and
 * ordered by `fromVersion` (the timeline, oldest step first).
 */
function versionManifestsOf(
    template: DeploymentTemplate,
    rows: readonly DeploymentTemplate[]
): TemplateVersionConfigManifest[] {
    const manifests = new Map<string, TemplateVersionConfigManifest>()
    for (const manifest of TEMPLATE_VERSION_MANIFESTS) {
        if (manifest.kind !== template.kind) continue
        manifests.set(manifest.id, manifest)
    }
    for (const row of rows) {
        const candidate = row.metadata?.versionManifest
        if (candidate === undefined) continue
        const parsed = templateVersionConfigManifestSchema.safeParse(candidate)
        if (!parsed.success) continue
        if (parsed.data.kind !== template.kind) continue
        if (manifests.has(parsed.data.id)) continue
        manifests.set(parsed.data.id, parsed.data)
    }
    return [...manifests.values()].sort((left, right) =>
        compareTemplateVersions(left.fromVersion, right.fromVersion)
    )
}

/** The badge a card/summary shows for one exact version's latest verification record. */
function verificationSummaryOf(
    record: TemplateVerificationRecord | null,
    requestedVersion: string
): TemplateVerificationSummary {
    if (record === null) {
        return {
            state: 'unverified',
            version: requestedVersion,
            checkedAt: null,
            evidence: null,
        }
    }
    return {
        state:
            record.status === 'passed'
                ? 'verified'
                : record.status === 'refused'
                  ? 'refused'
                  : 'failed',
        version: record.version,
        checkedAt: record.checkedAt,
        evidence: record.evidence,
    }
}

/** The marketplace provider of a row: registry provenance wins, then system vs custom. */
function marketplaceProviderOf(
    template: DeploymentTemplate
): TemplateMarketplaceCard['provider'] {
    const registry = templateVersionDescriptorOf(template).registry
    if (registry !== null) {
        return {
            kind: 'registry',
            label: registry.name,
            registryId: registry.id,
        }
    }
    return template.isSystem
        ? { kind: 'platform', label: 'Platform', registryId: null }
        : { kind: 'custom', label: 'Custom', registryId: null }
}

/** The first real issue names the typed refusal an apply raises. */
function migrationFailure(
    issues: readonly TemplateValidationIssue[]
): Error | undefined {
    const first = issues.find((entry) => entry.severity === 'error')
    if (first === undefined) return undefined
    switch (first.code) {
        case 'template.migration.gap':
        case 'template.migration.missing':
            return new TemplateMigrationGap({ reason: first.message })
        case 'template.migration.downgrade':
        case 'template.migration.direction':
            return new TemplateMigrationDirection({ reason: first.message })
        case 'template.migration.kind':
            return new TemplateMigrationKindMismatch({ reason: first.message })
        case 'template.migration.incompatible':
            return new TemplateMigrationIncompatible({ reason: first.message })
        default:
            return new TemplateMigrationInvalid({ reason: first.message })
    }
}

/**
 * Templates: the catalogue, its validation/resolution, and INSTALL.
 *
 * Install is the point of the feature: it creates a real project, environment
 * and service through the existing use cases, then provisions a managed
 * database on the runtime (FEAT-006) or triggers the existing deployment
 * runner. The environment, service, link and installation commit in ONE
 * transaction; the runtime call runs after it, and a failure removes those
 * rows again (and the project when this install created it).
 */
function recordDeploySmokeRefusal(
    store: TemplateStoreShape,
    args: {
        readonly selected: DeploymentTemplate
        readonly checkedBy: string | null
        readonly baseEvidence: TemplateDeploySmokeEvidence
        readonly assertions: readonly TemplateVerificationAssertion[]
        readonly failures: readonly string[]
        readonly dependency: string
        readonly reason: string
        readonly smokeServiceId: string | null
    }
): Effect.Effect<
    never,
    TemplateDependencyUnavailable | AttemptFailure,
    DatabasePort
> {
    return Effect.gen(function* () {
        const refusedAssertions = [
            ...args.assertions,
            {
                id: 'deploy-smoke',
                label: 'Deploy smoke',
                passed: false,
                detail: `${args.reason} (${args.dependency})`,
            },
        ]
        yield* store.recordVerification({
            templateId: args.selected.id,
            key: args.selected.key,
            version: args.selected.version,
            status: 'refused',
            mode: 'deploy-smoke',
            deploymentId: null,
            smokeServiceId: args.smokeServiceId,
            dependency: args.dependency,
            evidence: {
                ...args.baseEvidence,
                serviceId: args.smokeServiceId,
                dependency: args.dependency,
                assertions: refusedAssertions,
                failures: [
                    ...args.failures,
                    `deploy-smoke: ${args.reason} (${args.dependency})`,
                ],
            },
            checkedBy: args.checkedBy,
            finishedAt: new Date(),
        })
        return yield* Effect.fail(
            new TemplateDependencyUnavailable({
                dependency: args.dependency,
                reason: `Deploy-smoke verification refused: ${args.reason} (${args.dependency})`,
            })
        )
    })
}

function configDigestOf(config: unknown): string {
    return createHash('sha256').update(canonicalJson(config)).digest('hex')
}

function rolloutServiceUpdate(
    template: DeploymentTemplate,
    migratedConfig: Record<string, unknown>,
    service: {
        readonly environmentVariables?: Record<string, string> | null
        readonly secretEnvironmentVariables?: readonly string[] | null
        readonly providerConfig?: Record<string, unknown> | null
        readonly builderConfig?: Record<string, unknown> | null
        readonly metadata?: Record<string, unknown> | null
    }
): Record<string, unknown> {
    const metadata = {
        ...(service.metadata ?? {}),
        templateId: template.id,
        templateKey: template.key,
        templateVersion: template.version,
    }
    if (template.kind !== 'app') return { metadata }
    const parsed = appTemplateConfigSchema.safeParse(migratedConfig)
    if (!parsed.success) return { metadata }
    const config = parsed.data
    const env: Record<string, string> = {
        ...(service.environmentVariables ?? {}),
        ...config.env,
    }
    for (const [key, generator] of Object.entries(config.generatedSecrets)) {
        const existing = env[key]
        if (existing === undefined || existing === '') {
            env[key] = secretFor(generator)
        }
    }
    return {
        metadata,
        environmentVariables: env,
        secretEnvironmentVariables: [
            ...new Set([
                ...(service.secretEnvironmentVariables ?? []),
                ...Object.keys(config.generatedSecrets),
            ]),
        ],
        providerConfig: {
            ...(service.providerConfig ?? {}),
            image: config.image,
            sourceUrl: config.image,
        },
        builderConfig: {
            ...(service.builderConfig ?? {}),
            volumeMounts: templateVolumeMounts(config.mounts),
            args: config.args,
            ...(config.command.length > 0
                ? { startCommand: config.command.join(' ') }
                : {}),
        },
    }
}

export class TemplateServiceImpl {
    /**
     * Deadlines, injectable so a spec can prove timeout + compensation without a
     * real wait. Both default to production values; `TemplateService.live` wires
     * nothing.
     */
    constructor(
        private readonly runtimeTimeoutMs = RUNTIME_PROVISION_TIMEOUT_MS,
        private readonly compensationTimeoutMs = RUNTIME_COMPENSATION_TIMEOUT_MS
    ) {}

    // ── Catalogue / CRUD ────────────────────────────────────────────────────

    listTemplates(input: TemplateListInput) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            return yield* store.list(input)
        })
    }

    getTemplateById(id: string) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const template = yield* store.findById(id)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id })
                )
            return template
        })
    }

    /**
     * The version timeline, the config manifests and the config form view of one
     * stored template id.
     *
     * `versions` is every stored row of the same key and kind, newest first; the
     * selected row supplies the config view. A row that predates the metadata
     * convention still yields a descriptor (the contract reads it defensively),
     * so a half-migrated catalogue renders instead of failing the screen.
     */
    versionView(input: { readonly params: { readonly id: string } }) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const template = yield* store.findById(input.params.id)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.params.id,
                    })
                )
            const rows = yield* store.findVersionsByKey(template.key)
            const versions = rows
                .filter((row) => row.kind === template.kind)
                .map(templateVersionDescriptorOf)
                .sort((left, right) =>
                    compareTemplateVersions(right.version, left.version)
                )
            return {
                versions,
                manifests: versionManifestsOf(template, rows),
                config: templateConfigViewOf(template),
            }
        })
    }

    getTemplateByKey(key: string) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const template = yield* store.findByKey(key)
            if (template !== null) return template
            const seed = TEMPLATE_CATALOGUE_BY_KEY.get(key)
            if (seed === undefined)
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id: key })
                )
            return seed.template
        })
    }

    createTemplate(input: TemplateCreateInput, createdBy: string) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const existing = yield* store.findByKeyAndVersion(
                input.key,
                input.version
            )
            if (existing !== null) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Template "${input.key}" already exists at version ${input.version}`,
                    })
                )
            }
            return yield* store.create(input, createdBy)
        })
    }

    updateTemplate(id: string, input: TemplateUpdateInput) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const updated = yield* store.update(id, input)
            if (updated === null)
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id })
                )
            return updated
        })
    }

    deleteTemplate(id: string) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const template = yield* store.findById(id)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id })
                )
            if (template.isSystem) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'A built-in template cannot be deleted; archive it instead',
                    })
                )
            }
            const deleted = yield* store.delete(id)
            if (!deleted)
                return yield* Effect.fail(
                    new ResourceNotFound({ entity: 'Template', id })
                )
            return { deleted: true as const, id }
        })
    }

    /**
     * Reconcile the built-in catalogue when its published revision moved.
     *
     * The stored revision is the gate: a boot at the same revision does no work.
     * A lower revision inserts missing rows AND updates existing system rows
     * whose config/metadata changed, which is how a live 1.0.0 row becomes the
     * legacy shape. An operator row (`isSystem = false`) is never touched.
     */
    seedCatalogue() {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const stored = yield* store.getCatalogueRevision()
            if (stored >= TEMPLATE_CATALOGUE_REVISION) {
                return { inserted: 0, updated: 0 }
            }
            const result = yield* store.reconcileCatalogue(
                TEMPLATE_CATALOGUE_VERSIONS.map((entry) => ({
                    template: entry.template,
                    metadata: entry.metadata,
                })),
                TEMPLATE_CATALOGUE_REVISION
            )
            return { inserted: result.inserted, updated: result.updated }
        })
    }

    // ── Validation / compatibility / resolution ─────────────────────────────

    validate(input: unknown): TemplateValidationResult {
        return validateTemplate(input)
    }

    validateStructural(input: unknown): TemplateValidationResult {
        return validateTemplateStructural(input)
    }

    validateSemantic(input: unknown): TemplateValidationResult {
        return validateTemplateSemantic(input)
    }

    validateSet(
        input: TemplateSetValidationInput
    ): TemplateSetValidationResult {
        const result = validateTemplateSet(
            input.templates,
            input.context?.strict ?? true
        )
        return {
            valid: result.valid,
            issues: result.issues,
            byKind: result.byKind,
        }
    }

    getCompatibilityMatrix() {
        return Effect.succeed(buildCompatibilityMatrix())
    }

    validateCompatibility(input: TemplateCompatibilityValidationInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* TemplateStore
            const template =
                input.templateId === undefined
                    ? null
                    : yield* store.findById(input.templateId)
            if (input.templateId !== undefined && template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            return validateCompatibility(
                input,
                template === null ? undefined : requirementsOf(template.config)
            )
        })
    }

    resolve(input: TemplateResolveInput) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const ids = [
                input.chain.globalTemplateId,
                input.chain.providerTemplateId,
                input.chain.projectTemplateId,
                input.chain.environmentTemplateId,
                input.chain.runTemplateId,
            ].filter((id): id is string => id !== undefined)

            const rows = yield* Effect.all(
                ids.map((id) => store.findById(id)),
                { concurrency: 'unbounded' }
            )
            const templates = new Map<string, DeploymentTemplate>()
            for (const row of rows) {
                if (row !== null) templates.set(row.id, row)
            }
            return resolveTemplateChain(input, templates)
        })
    }

    resolveSet(input: TemplateSetResolveInput) {
        return Effect.gen({ self: this }, function* () {
            const byKind: TemplateSetResolveResult['byKind'] = {}
            const kinds = (
                Object.keys(input.byKind) as (keyof typeof input.byKind)[]
            ).filter((kind) => input.byKind[kind] !== undefined)
            const issues: TemplateSetResolveResult['issues'] = []
            if (kinds.length === 0) {
                issues.push({
                    code: 'template.set.empty',
                    message:
                        'The set names no kind to resolve; pass at least one chain under byKind',
                    severity: 'error',
                    path: ['byKind'],
                })
            }
            for (const kind of kinds) {
                const chain = input.byKind[kind]
                if (chain === undefined) continue
                const result = yield* this.resolve({
                    kind,
                    context: input.context,
                    chain,
                    strict: input.strict,
                })
                ;(byKind as Record<string, unknown>)[kind] = result
                issues.push(...result.issues)
            }
            return {
                resolved:
                    kinds.length > 0 &&
                    kinds.every((kind) => byKind[kind]?.resolved === true),
                byKind,
                issues,
            }
        })
    }

    // ── Version migrations ──────────────────────────────────────────────────

    listVersionMigrations(
        input: TemplateVersionMigrationListInput
    ): TemplateVersionMigrationListResult {
        return {
            transforms: listVersionTransforms(input),
            latestVersions: latestTemplateVersions(),
        }
    }

    previewVersionMigration(input: TemplateVersionMigrationPreviewInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* TemplateStore
            const template = yield* store.findById(input.templateId)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            if (template.kind !== input.kind)
                return yield* Effect.fail(
                    new TemplateMigrationKindMismatch({
                        reason: `Template is a ${template.kind}, not a ${input.kind}; the transform was built for another kind`,
                    })
                )
            if (template.version !== input.sourceVersion)
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Template is at ${template.version}, not the source version ${input.sourceVersion}; a preview cannot reconstruct a config the row no longer stores`,
                    })
                )

            const installation =
                input.installationId === undefined
                    ? null
                    : yield* store.findInstallationById(input.installationId)
            if (input.installationId !== undefined && installation === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TemplateInstallation',
                        id: input.installationId,
                    })
                )
            if (
                installation !== null &&
                installation.templateId !== input.templateId
            )
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Installation ${installation.id} belongs to template ${installation.templateId}, not ${input.templateId}`,
                    })
                )
            if (
                installation !== null &&
                installation.templateVersion !== input.sourceVersion
            )
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Installation ${installation.id} is at ${installation.templateVersion}, not the migration source ${input.sourceVersion}`,
                    })
                )

            const preview = previewVersionMigrationRules({
                fromVersion: input.sourceVersion,
                toVersion: input.targetVersion,
                direction: input.direction,
                // The row is the source of truth: a caller echo never decides what
                // an install reads.
                config: template.config,
                kind: input.kind,
            })

            const compatibility = validateCompatibility(
                { templateId: template.id, target: input.target },
                requirementsOf(template.config)
            )
            const issues = [...preview.issues]
            if (compatibility.status === 'incompatible') {
                for (const reason of compatibility.reasons) {
                    issues.push({
                        code: 'template.migration.incompatible',
                        message: reason,
                        severity: 'error',
                        path: ['target'],
                    })
                }
            } else {
                for (const warning of compatibility.warnings) {
                    issues.push({
                        code: 'template.migration.compatibility.unknown',
                        message: warning,
                        severity: 'warning',
                        path: ['target'],
                    })
                }
            }

            const safetyChecks: TemplateMigrationSafetyCheck[] = [
                {
                    id: 'source-version',
                    severity: 'info',
                    status:
                        template.version === input.sourceVersion
                            ? 'pass'
                            : 'fail',
                    title: 'Stored version',
                    message:
                        template.version === input.sourceVersion
                            ? `The stored template is at the previewed source ${input.sourceVersion}`
                            : `The stored template is at ${template.version}, not the previewed source ${input.sourceVersion}`,
                },
                {
                    id: 'installation-version',
                    severity: 'info',
                    status:
                        installation === null
                            ? 'skip'
                            : installation.templateVersion ===
                                input.sourceVersion
                              ? 'pass'
                              : 'fail',
                    title: 'Installation version',
                    message:
                        installation === null
                            ? 'No installation was named; only the template row is being previewed'
                            : `Installation ${installation.name} records version ${installation.templateVersion}`,
                },
                {
                    id: 'compatibility',
                    severity:
                        compatibility.status === 'incompatible'
                            ? 'error'
                            : 'info',
                    status:
                        compatibility.status === 'compatible'
                            ? 'pass'
                            : compatibility.status === 'incompatible'
                              ? 'fail'
                              : 'unknown',
                    title: 'Target compatibility',
                    message:
                        compatibility.status === 'compatible'
                            ? 'Every declared requirement passed on the target node'
                            : compatibility.status === 'incompatible'
                              ? compatibility.reasons.join('; ')
                              : compatibility.warnings.length > 0
                                ? compatibility.warnings.join('; ')
                                : 'No target facts were supplied, so compatibility is unknown',
                },
                {
                    id: 'config-valid',
                    severity: 'info',
                    status:
                        preview.migratedConfig === undefined ? 'fail' : 'pass',
                    title: 'Migrated config',
                    message:
                        preview.migratedConfig === undefined
                            ? 'The migration did not produce a config'
                            : 'The migrated config matches the template contract',
                },
            ]

            return {
                canMigrate:
                    preview.canMigrate &&
                    compatibility.status !== 'incompatible',
                selectedTransform: preview.selectedTransform,
                transforms: preview.transforms,
                safetyChecks,
                issues,
                migratedConfig: preview.migratedConfig as
                    | TemplateVersionMigrationPreviewResult['migratedConfig']
                    | undefined,
                changes: preview.changes,
            }
        })
    }

    applyVersionMigration(input: TemplateVersionMigrationApplyInput) {
        return Effect.gen({ self: this }, function* () {
            const dryRun = input.dryRun ?? false
            const confirm = input.confirm ?? false
            if (!dryRun && !confirm)
                return yield* Effect.fail(
                    new TemplateMigrationConfirmationRequired({
                        reason: `Applying the ${input.sourceVersion} → ${input.targetVersion} migration changes the stored template and its installations; preview it, then confirm the apply`,
                    })
                )

            const store = yield* TemplateStore
            const template = yield* store.findById(input.templateId)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            if (
                input.expectedCurrentVersion !== undefined &&
                template.version !== input.expectedCurrentVersion
            )
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Template is at ${template.version}, not ${input.expectedCurrentVersion}`,
                    })
                )
            if (template.kind !== input.kind)
                return yield* Effect.fail(
                    new TemplateMigrationKindMismatch({
                        reason: `Template is a ${template.kind}, not a ${input.kind}; the transform was built for another kind`,
                    })
                )
            if (template.version !== input.sourceVersion)
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Template is at ${template.version}, not the source version ${input.sourceVersion}; preview the migration against the stored version`,
                    })
                )

            // The transform runs against what is STORED, not against a caller echo:
            // the row is what an install reads.
            const preview = yield* this.previewVersionMigration({
                ...input,
                sourceConfig: template.config,
            })
            const result: TemplateVersionMigrationApplyResult = {
                applied: false,
                dryRun,
                templateId: input.templateId,
                previousVersion: template.version,
                nextVersion: input.targetVersion,
                selectedTransform: preview.selectedTransform,
                transforms: preview.transforms,
                safetyChecks: preview.safetyChecks,
                issues: preview.issues,
                migratedConfig: preview.migratedConfig,
                changes: preview.changes,
                installationsUpdated: 0,
            }

            if (dryRun) return result
            if (!preview.canMigrate) {
                const failure = migrationFailure(preview.issues)
                return yield* Effect.fail(
                    failure ??
                        new TemplateMigrationInvalid({
                            reason: 'The migration cannot be applied; see its issues',
                        })
                )
            }
            if (input.sourceVersion === input.targetVersion)
                return {
                    ...result,
                    issues: [
                        ...result.issues,
                        {
                            code: 'template.migration.current',
                            message: `The template is already at ${input.targetVersion}; nothing changed`,
                            severity: 'info' as const,
                            path: ['targetVersion'],
                        },
                    ],
                }
            if (preview.migratedConfig === undefined)
                return yield* Effect.fail(
                    new TemplateMigrationInvalid({
                        reason: 'The migration produced no migrated config',
                    })
                )

            const committed = yield* store.applyVersionMigration({
                templateId: input.templateId,
                expectedVersion: input.sourceVersion,
                nextVersion: input.targetVersion,
                config: preview.migratedConfig,
                ...(input.installationId === undefined
                    ? {}
                    : { installationId: input.installationId }),
                transformIds: preview.transforms.map(
                    (transform) => transform.id
                ),
            })
            return {
                ...result,
                applied: true,
                installationsUpdated: committed.installationsUpdated,
            }
        })
    }

    /**
     * Roll a version migration forward AND (in apply-service mode) apply the
     * migrated config to the linked service and trigger its deployment.
     *
     * ── STATES ARE PERSISTED, NEVER INFERRED ────────────────────────────────
     * record-only leaves the rollout `config-pending`. apply-service persists a
     * `config-pending` row before touching the service, then moves it to
     * `applied` only after the service update and runtime trigger succeeded.
     * A missing service/runner is persisted `refused` and raises the typed
     * dependency refusal — never a fake `applied`.
     */
    rolloutVersion(
        input: {
            readonly templateId: string
            readonly installationId: string
            readonly kind: DeploymentTemplate['kind']
            readonly direction: 'up' | 'down'
            readonly sourceVersion: string
            readonly targetVersion: string
            readonly sourceConfig: TemplateVersionMigrationPreviewInput['sourceConfig']
            readonly expectedCurrentVersion?: string
            readonly target?: TemplateVersionMigrationPreviewInput['target']
            readonly mode: TemplateRolloutMode
            readonly environment?: string
            readonly confirm: boolean
        },
        requesterId: string
    ): Effect.Effect<
        TemplateRolloutResult,
        unknown,
        | TemplateStore
        | DatabasePort
        | ProjectDb
        | ProjectAccessService
        | ProjectAccessRepository
        | ServiceStore
        | ServiceService
        | ServiceClient
        | HttpRequest
        | ConfigHistoryService
        | ConfigRevisionStore
        | RuntimeConfigurationAccessor
        | ServiceEventService
    > {
        return Effect.gen({ self: this }, function* () {
            if (!input.confirm) {
                return yield* Effect.fail(
                    new TemplateMigrationConfirmationRequired({
                        reason: `Rolling ${input.sourceVersion} -> ${input.targetVersion} to the service must be confirmed`,
                    })
                )
            }
            const store = yield* TemplateStore
            const access = yield* ProjectAccessService
            const installation = yield* store.findInstallationById(
                input.installationId
            )
            if (installation === null) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TemplateInstallation',
                        id: input.installationId,
                    })
                )
            }
            yield* access.assertProjectAccess(
                installation.projectId,
                requesterId,
                ['owner', 'maintainer']
            )
            if (
                installation.templateId !== input.templateId ||
                installation.templateVersion !== input.sourceVersion
            ) {
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Installation ${installation.id} is at template ${installation.templateId}@${installation.templateVersion}, not ${input.templateId}@${input.sourceVersion}`,
                    })
                )
            }
            const template = yield* store.findById(input.templateId)
            if (template === null) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            }
            if (
                input.expectedCurrentVersion !== undefined &&
                template.version !== input.expectedCurrentVersion
            ) {
                return yield* Effect.fail(
                    new TemplateMigrationSourceMismatch({
                        reason: `Template is at ${template.version}, not ${input.expectedCurrentVersion}`,
                    })
                )
            }
            if (template.kind !== input.kind) {
                return yield* Effect.fail(
                    new TemplateMigrationKindMismatch({
                        reason: `Template is a ${template.kind}, not a ${input.kind}`,
                    })
                )
            }
            const preview = yield* this.previewVersionMigration({
                ...input,
                sourceConfig: template.config,
            })
            if (!preview.canMigrate) {
                const failure = migrationFailure(preview.issues)
                return yield* Effect.fail(
                    failure ??
                        new TemplateMigrationInvalid({
                            reason: 'The migration cannot be rolled out; see its issues',
                        })
                )
            }
            if (input.sourceVersion === input.targetVersion) {
                return yield* Effect.fail(
                    new TemplateMigrationInvalid({
                        reason: `The installation is already at ${input.targetVersion}`,
                    })
                )
            }
            if (preview.migratedConfig === undefined) {
                return yield* Effect.fail(
                    new TemplateMigrationInvalid({
                        reason: 'The migration produced no migrated config',
                    })
                )
            }
            const migratedConfig = preview.migratedConfig as Record<
                string,
                unknown
            >
            const transformIds = preview.transforms.map(
                (transform) => transform.id
            )
            const baseProvenance: Record<string, unknown> = {
                fromTemplateId: template.id,
                fromVersion: input.sourceVersion,
                toVersion: input.targetVersion,
                fromConfigSha256: configDigestOf(template.config),
                toConfigSha256: configDigestOf(migratedConfig),
                transformIds,
                actor: requesterId,
                installationId: installation.id,
                projectId: installation.projectId,
                serviceId: installation.serviceId ?? null,
            }

            const refuseRollout = (dependency: string, reason: string) =>
                Effect.gen(function* () {
                    yield* store.createRollout({
                        installationId: installation.id,
                        templateId: template.id,
                        projectId: installation.projectId,
                        serviceId: installation.serviceId ?? null,
                        fromVersion: input.sourceVersion,
                        toVersion: input.targetVersion,
                        transformIds,
                        mode: input.mode,
                        state: 'refused',
                        deploymentId: null,
                        provenance: {
                            ...baseProvenance,
                            dependency,
                        },
                        error: `${reason} (${dependency})`,
                        requestedBy: requesterId,
                    })
                    return yield* Effect.fail(
                        new TemplateDependencyUnavailable({
                            dependency,
                            reason: `Rollout refused: ${reason} (${dependency})`,
                        })
                    )
                })

            // The service dependency is checked before provenance moves so a
            // refused rollout does not strand the installation at the target.
            if (input.mode === 'apply-service') {
                if (installation.serviceId === null) {
                    return yield* refuseRollout(
                        'service-target',
                        'The installation is not linked to a service'
                    )
                }
                const services = yield* ServiceStore
                const service = yield* services.findById(installation.serviceId)
                if (service === null) {
                    return yield* refuseRollout(
                        'service-target',
                        `The linked service ${installation.serviceId} does not exist`
                    )
                }
                yield* access.assertProjectAccess(
                    service.projectId,
                    requesterId,
                    ['owner', 'maintainer']
                )
            }

            const committed = yield* store.applyVersionMigration({
                templateId: input.templateId,
                expectedVersion: input.sourceVersion,
                nextVersion: input.targetVersion,
                config: migratedConfig,
                installationId: installation.id,
                transformIds,
            })
            const provenance = {
                ...baseProvenance,
                toTemplateId: committed.template.id,
            }
            const rollout = yield* store.createRollout({
                installationId: installation.id,
                templateId: committed.template.id,
                projectId: installation.projectId,
                serviceId: installation.serviceId ?? null,
                fromVersion: input.sourceVersion,
                toVersion: input.targetVersion,
                transformIds,
                mode: input.mode,
                state: 'config-pending',
                deploymentId: null,
                provenance,
                error: null,
                requestedBy: requesterId,
            })

            if (input.mode === 'record-only') {
                return {
                    templateId: committed.template.id,
                    installationId: installation.id,
                    previousVersion: input.sourceVersion,
                    nextVersion: input.targetVersion,
                    installationsUpdated: committed.installationsUpdated,
                    rollout,
                    applied: false,
                }
            }

            const services = yield* ServiceStore
            const serviceService = yield* ServiceService
            const serviceId = installation.serviceId
            if (serviceId === null) {
                yield* store.updateRollout(rollout.id, {
                    state: 'refused',
                    error: 'The installation is not linked to a service (service-target)',
                })
                return yield* Effect.fail(
                    new TemplateDependencyUnavailable({
                        dependency: 'service-target',
                        reason: 'Rollout refused: no service is linked to this installation (service-target)',
                    })
                )
            }
            const service = yield* services.findById(serviceId)
            if (service === null) {
                yield* store.updateRollout(rollout.id, {
                    state: 'refused',
                    error: `The linked service ${serviceId} does not exist (service-target)`,
                })
                return yield* Effect.fail(
                    new TemplateDependencyUnavailable({
                        dependency: 'service-target',
                        reason: `Rollout refused: service ${serviceId} does not exist (service-target)`,
                    })
                )
            }
            const update = rolloutServiceUpdate(
                committed.template,
                migratedConfig,
                service
            )
            const appliedExit = yield* Effect.exit(
                serviceService.updateService(
                    serviceId,
                    update as never,
                    requesterId
                )
            )
            if (Exit.isFailure(appliedExit)) {
                const cause = causeText(Cause.squash(appliedExit.cause))
                yield* store.updateRollout(rollout.id, {
                    state: 'refused',
                    error: `The service configuration could not be applied (service-config-applier): ${cause}`,
                })
                return yield* Effect.fail(
                    new TemplateDependencyUnavailable({
                        dependency: 'service-config-applier',
                        reason: `Rollout refused: the service configuration could not be applied: ${cause} (service-config-applier)`,
                    })
                )
            }
            const clients = yield* ServiceClient
            const headers = yield* forwardedAuthHeaders()
            const runtime = clients.clientForWithHeaders(
                'runtime',
                deploymentContract,
                () => headers
            )
            const environment = input.environment ?? 'stable'
            const triggeredExit = yield* Effect.exit(
                callRuntime((callOptions) =>
                    runtime.trigger({ serviceId, environment }, callOptions)
                ).pipe(
                    Effect.timeoutOrElse({
                        duration: this.runtimeTimeoutMs,
                        orElse: () =>
                            Effect.fail(
                                new Error('deployment trigger timed out')
                            ),
                    })
                )
            )
            if (Exit.isFailure(triggeredExit)) {
                const cause = causeText(Cause.squash(triggeredExit.cause))
                yield* store.updateRollout(rollout.id, {
                    state: 'refused',
                    error: `The deployment could not be triggered (deployment-runner): ${cause}`,
                })
                return yield* Effect.fail(
                    new TemplateDependencyUnavailable({
                        dependency: 'deployment-runner',
                        reason: `Rollout refused: the deployment could not be triggered: ${cause} (deployment-runner)`,
                    })
                )
            }
            const triggered = triggeredExit.value
            const appliedRollout = yield* store.updateRollout(rollout.id, {
                state:
                    triggered.status === 'failed' ||
                    triggered.status === 'cancelled'
                        ? 'failed'
                        : 'applied',
                deploymentId: triggered.deploymentId,
                error:
                    triggered.status === 'failed' ||
                    triggered.status === 'cancelled'
                        ? `Deployment ${triggered.deploymentId} ended ${triggered.status}`
                        : null,
                appliedAt: new Date(),
            })
            return {
                templateId: committed.template.id,
                installationId: installation.id,
                previousVersion: input.sourceVersion,
                nextVersion: input.targetVersion,
                installationsUpdated: committed.installationsUpdated,
                rollout: appliedRollout,
                applied: appliedRollout.state === 'applied',
            }
        })
    }

    listRollouts(
        input: {
            readonly installationId?: string
            readonly projectId?: string
        },
        requesterId: string
    ): Effect.Effect<
        TemplateRollout[],
        unknown,
        | TemplateStore
        | DatabasePort
        | ProjectAccessService
        | ProjectAccessRepository
    > {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const access = yield* ProjectAccessService
            if (input.installationId !== undefined) {
                const installation = yield* store.findInstallationById(
                    input.installationId
                )
                if (installation === null) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateInstallation',
                            id: input.installationId,
                        })
                    )
                }
                yield* access.assertProjectAccess(
                    installation.projectId,
                    requesterId,
                    ['owner', 'maintainer', 'deployer', 'member']
                )
                return yield* store.listRollouts({
                    installationId: installation.id,
                })
            }
            if (input.projectId !== undefined) {
                yield* access.assertProjectAccess(
                    input.projectId,
                    requesterId,
                    ['owner', 'maintainer', 'deployer', 'member']
                )
                return yield* store.listRollouts({
                    projectId: input.projectId,
                })
            }
            return []
        })
    }

    // ── Marketplace (D03) ───────────────────────────────────────────────────

    /**
     * The marketplace browse: every active app/database key as one card,
     * fed through the pure {@link browseMarketplaceCards} ordering.
     *
     * The representative of a key is its newest INSTALLABLE version (else its
     * newest version); `versions` lists the whole timeline newest-first, and
     * `releasedAt` is the newest descriptor's. An empty catalogue is a valid
     * empty page, never an error.
     */
    browseCatalogue(input: TemplateBrowseCatalogueInput) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const rows = (yield* store.listMarketplaceTemplates()).filter(
                (row) =>
                    (row.kind === 'app' || row.kind === 'database') &&
                    row.status === 'active'
            )
            const counts = yield* store.countInstallationsByTemplateIds(
                rows.map((row) => row.id)
            )

            const byKey = new Map<string, DeploymentTemplate[]>()
            for (const row of rows) {
                const group = byKey.get(row.key) ?? []
                group.push(row)
                byKey.set(row.key, group)
            }

            type Group = {
                readonly representative: DeploymentTemplate
                readonly versions: TemplateMarketplaceCard['versions']
                readonly installCount: number
            }
            const groups: Group[] = []
            for (const groupRows of byKey.values()) {
                const versions = groupRows
                    .map(templateVersionDescriptorOf)
                    .sort((left, right) =>
                        compareTemplateVersions(right.version, left.version)
                    )
                const byId = new Map(groupRows.map((row) => [row.id, row]))
                const installable = versions.find(
                    (descriptor) => descriptor.installable
                )
                const representative =
                    byId.get((installable ?? versions[0])?.templateId ?? '') ??
                    groupRows[0]
                if (representative === undefined) continue
                groups.push({
                    representative,
                    versions,
                    installCount: groupRows.reduce(
                        (total, row) => total + (counts[row.id] ?? 0),
                        0
                    ),
                })
            }

            const records = yield* store.latestVerificationsFor(
                groups.map((group) => ({
                    templateId: group.representative.id,
                    version: group.representative.version,
                }))
            )
            const recordByRef = new Map(
                records.map(
                    (record) =>
                        [
                            `${record.templateId}@${record.version}`,
                            record,
                        ] as const
                )
            )

            const cards: TemplateMarketplaceCard[] = groups.map((group) => {
                const representative = group.representative
                const metadataCategory = templateMetadataString(
                    representative.metadata,
                    'category'
                )
                const tags = templateMetadataStrings(
                    representative.metadata,
                    'tags'
                )
                const categories = [
                    ...new Set(
                        [metadataCategory, ...tags].filter(
                            (value): value is string =>
                                value !== null && value.length > 0
                        )
                    ),
                ]
                const parameters = templateParametersOf(representative)
                const record =
                    recordByRef.get(
                        `${representative.id}@${representative.version}`
                    ) ?? null
                return {
                    templateId: representative.id,
                    key: representative.key,
                    name: representative.name,
                    description:
                        templateMetadataString(
                            representative.metadata,
                            'slogan'
                        ) ?? representative.description,
                    about: representative.description,
                    category: metadataCategory ?? representative.kind,
                    categories,
                    tags,
                    provider: marketplaceProviderOf(representative),
                    kind: representative.kind as 'app' | 'database',
                    latestVersion: representative.version,
                    versions: group.versions,
                    creates: templateCreatesOf(representative),
                    installCount: group.installCount,
                    verified: verificationSummaryOf(
                        record,
                        representative.version
                    ),
                    parameters: {
                        total: parameters.length,
                        required: parameters.filter(
                            (parameter) => parameter.required
                        ).length,
                        hasSecrets: parameters.some(
                            (parameter) => parameter.secret
                        ),
                    },
                    releasedAt: group.versions[0]?.releasedAt ?? null,
                    updatedAt: representative.updatedAt,
                }
            })

            return browseMarketplaceCards(cards, input)
        })
    }

    /**
     * Validate caller values against one exact version's parameters. The
     * version is resolved by (key, version) when named; without one the
     * named row itself is the version. Normalized values never carry secrets.
     */
    validateParameters(input: TemplateParametersValidationInput) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const template = yield* store.findById(input.templateId)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            let selected = template
            if (input.version !== undefined) {
                const resolved = yield* store.findByKeyAndVersion(
                    template.key,
                    input.version
                )
                if (resolved === null)
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateVersion',
                            id: `${template.key}@${input.version}`,
                        })
                    )
                selected = resolved
            }
            const parameters = templateParametersOf(selected)
            const { fieldErrors, normalizedValues } =
                validateTemplateParameterValues(parameters, input.values)
            const result: TemplateParametersValidationResult = {
                valid: fieldErrors.length === 0,
                parameters,
                fieldErrors,
                normalizedValues,
            }
            return result
        })
    }

    /**
     * The latest verification summary for one exact template row + version:
     * passed → `verified`, failed → `failed`, no record → `unverified` with
     * the requested version and no checkedAt/evidence.
     */
    getVerification(input: {
        readonly templateId: string
        readonly version: string
    }) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const record = yield* store.latestVerificationFor(
                input.templateId,
                input.version
            )
            return verificationSummaryOf(record, input.version)
        })
    }

    /**
     * Run an install-shape verification of one exact version and RECORD it
     * (passed or failed — a run is a row, and a later failure revokes a badge).
     *
     * ── DEGRADED MODE, STATED PLAINLY ───────────────────────────────────────
     * This does NOT create a project/service and does NOT deploy anything:
     * `evidence.mode` is `'install-shape'`, and the assertions are everything
     * checkable from the stored row alone — config parses, template is valid,
     * parameters validate with defaults (no supplied values; generated
     * secrets are generated at install so they are omitted), compatibility is
     * not incompatible, resources derive, and the version is installable. A
     * live deploy would prove the image runs; this run proves the install
     * shape is sound, and says so. Evidence never contains a secret value
     * (generated secrets appear as resource names only).
     */
    runVerification(
        templateId: string,
        version: string,
        checkedBy: string | null,
        options?: {
            readonly mode?: 'install-shape' | 'deploy-smoke'
            readonly serviceId?: string
            readonly environment?: string
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* TemplateStore
            const template = yield* store.findById(templateId)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: templateId,
                    })
                )
            let selected = template
            if (template.version !== version) {
                const resolved = yield* store.findByKeyAndVersion(
                    template.key,
                    version
                )
                if (resolved === null)
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'TemplateVersion',
                            id: `${template.key}@${version}`,
                        })
                    )
                selected = resolved
            }

            const configExit = yield* Effect.exit(installConfig(selected))
            const configPassed = Exit.isSuccess(configExit)
            const templateValidation = validateTemplate(
                validationInputOf(selected)
            )
            const parameterCheck = validateTemplateParameterValues(
                templateParametersOf(selected),
                {}
            )
            const compatibility = validateCompatibility(
                { templateId: selected.id },
                requirementsOf(selected.config)
            )
            const creates = templateCreatesOf(selected)
            const descriptor = templateVersionDescriptorOf(selected)
            const installablePassed =
                descriptor.installable && isInstallable(selected)
            const resourcesPassed =
                creates.resources.length > 0 &&
                creates.resources.some(
                    (resource) =>
                        resource.type === 'service' ||
                        resource.type === 'database'
                )

            const configFailure = Exit.isFailure(configExit)
                ? Cause.squash(configExit.cause)
                : null
            const configDetail =
                configFailure instanceof ProjectInvalid
                    ? configFailure.publicMessage()
                    : 'Config does not parse'

            const assertions: TemplateVerificationAssertion[] = [
                {
                    id: 'config-parses',
                    label: 'Config parses',
                    passed: configPassed,
                    detail: configPassed
                        ? `${selected.kind} config parses against its schema`
                        : configDetail,
                },
                {
                    id: 'template-valid',
                    label: 'Template valid',
                    passed: templateValidation.valid,
                    detail: templateValidation.valid
                        ? 'Template validation passed'
                        : templateValidation.issues
                              .filter((issue) => issue.severity === 'error')
                              .map((issue) => issue.message)
                              .join('; '),
                },
                {
                    id: 'parameters-valid',
                    label: 'Parameters valid',
                    passed: parameterCheck.fieldErrors.length === 0,
                    detail:
                        parameterCheck.fieldErrors.length === 0
                            ? 'Parameters validate with their defaults (generated secrets omitted)'
                            : parameterCheck.fieldErrors
                                  .map(
                                      (error) =>
                                          `${error.field}: ${error.message}`
                                  )
                                  .join('; '),
                },
                {
                    id: 'compatibility-not-incompatible',
                    label: 'Compatibility not incompatible',
                    passed: compatibility.status !== 'incompatible',
                    detail:
                        compatibility.status === 'incompatible'
                            ? compatibility.reasons.join('; ')
                            : compatibility.status === 'unknown'
                              ? `Compatibility is unknown: ${compatibility.warnings.join('; ')}`
                              : 'Declared requirements are compatible',
                },
                {
                    id: 'resources-derived',
                    label: 'Resources derived',
                    passed: resourcesPassed,
                    detail: resourcesPassed
                        ? `${String(creates.resources.length)} resource(s) derived from the config`
                        : 'No service/database resource could be derived from the config',
                },
                {
                    id: 'installable',
                    label: 'Installable version',
                    passed: installablePassed,
                    detail: installablePassed
                        ? `Version ${selected.version} is installable`
                        : `Version ${selected.version} is not installable`,
                },
            ]
            const failures = assertions
                .filter((assertion) => !assertion.passed)
                .map((assertion) => `${assertion.id}: ${assertion.detail}`)

            const mode = options?.mode ?? 'install-shape'
            if (mode === 'install-shape') {
                return yield* store.recordVerification({
                    templateId: selected.id,
                    key: selected.key,
                    version: selected.version,
                    status: failures.length === 0 ? 'passed' : 'failed',
                    mode: 'install-shape',
                    evidence: {
                        mode: 'install-shape',
                        resources: creates.resources,
                        assertions,
                        failures,
                    },
                    checkedBy,
                })
            }

            // ── deploy-smoke: a real service deployment, never a fake pass ──
            const baseEvidence: TemplateDeploySmokeEvidence = {
                mode: 'deploy-smoke',
                serviceId: options?.serviceId ?? null,
                deploymentId: null,
                dependency: null,
                deploymentStatus: null,
                resources: creates.resources,
                assertions,
                failures: [...failures],
            }
            if (failures.length > 0) {
                return yield* store.recordVerification({
                    templateId: selected.id,
                    key: selected.key,
                    version: selected.version,
                    status: 'failed',
                    mode: 'deploy-smoke',
                    deploymentId: null,
                    smokeServiceId: options?.serviceId ?? null,
                    dependency: null,
                    evidence: baseEvidence,
                    checkedBy,
                    finishedAt: new Date(),
                })
            }

            if (options?.serviceId === undefined) {
                return yield* recordDeploySmokeRefusal(store, {
                    selected,
                    checkedBy,
                    baseEvidence,
                    assertions,
                    failures,
                    dependency: 'deployment-runner',
                    reason: 'Deploy-smoke verification requires a target service and a reachable deployment runner',
                    smokeServiceId: null,
                })
            }
            const serviceId = options.serviceId
            const services = yield* ServiceStore
            const service = yield* services.findById(serviceId)
            if (service === null) {
                return yield* recordDeploySmokeRefusal(store, {
                    selected,
                    checkedBy,
                    baseEvidence,
                    assertions,
                    failures,
                    dependency: 'service-target',
                    reason: `The target service ${serviceId} does not exist`,
                    smokeServiceId: serviceId,
                })
            }
            const access = yield* ProjectAccessService
            yield* access.assertProjectAccess(
                service.projectId,
                checkedBy ?? '',
                ['owner', 'maintainer', 'deployer']
            )

            const clients = yield* ServiceClient
            const headers = yield* forwardedAuthHeaders()
            const runtime = clients.clientForWithHeaders(
                'runtime',
                deploymentContract,
                () => headers
            )
            const environment = options.environment ?? 'stable'
            const startedExit = yield* Effect.exit(
                callRuntime((callOptions) =>
                    runtime.trigger({ serviceId, environment }, callOptions)
                ).pipe(
                    Effect.timeoutOrElse({
                        duration: this.runtimeTimeoutMs,
                        orElse: () =>
                            Effect.fail(
                                new Error('deployment trigger timed out')
                            ),
                    })
                )
            )
            if (Exit.isFailure(startedExit)) {
                return yield* recordDeploySmokeRefusal(store, {
                    selected,
                    checkedBy,
                    baseEvidence,
                    assertions,
                    failures,
                    dependency: 'deployment-runner',
                    reason: `The deployment runner did not accept the smoke deployment: ${causeText(Cause.squash(startedExit.cause))}`,
                    smokeServiceId: serviceId,
                })
            }
            const started = startedExit.value
            const deploymentId = started.deploymentId
            let deploymentStatus = started.status as string
            const terminal = new Set(['success', 'failed', 'cancelled'])
            for (
                let attempt = 0;
                attempt < 20 && !terminal.has(deploymentStatus);
                attempt += 1
            ) {
                if (attempt > 0) yield* Effect.sleep('250 millis')
                const found = yield* Effect.exit(
                    callRuntime((callOptions) =>
                        runtime.findById(
                            { params: { id: deploymentId } },
                            callOptions
                        )
                    ).pipe(
                        Effect.timeoutOrElse({
                            duration: 2_000,
                            orElse: () =>
                                Effect.fail(
                                    new Error('deployment read timed out')
                                ),
                        })
                    )
                )
                if (Exit.isFailure(found)) {
                    return yield* recordDeploySmokeRefusal(store, {
                        selected,
                        checkedBy,
                        baseEvidence,
                        assertions,
                        failures,
                        dependency: 'deployment-runner',
                        reason: `The smoke deployment outcome could not be read: ${causeText(Cause.squash(found.cause))}`,
                        smokeServiceId: serviceId,
                    })
                }
                if (
                    found.value !== null &&
                    typeof found.value === 'object' &&
                    'status' in found.value &&
                    typeof found.value.status === 'string'
                ) {
                    deploymentStatus = found.value.status
                }
            }
            if (!terminal.has(deploymentStatus)) {
                return yield* recordDeploySmokeRefusal(store, {
                    selected,
                    checkedBy,
                    baseEvidence,
                    assertions,
                    failures,
                    dependency: 'deployment-runner',
                    reason: `The smoke deployment did not reach a terminal state: ${deploymentStatus}`,
                    smokeServiceId: serviceId,
                })
            }
            const smokePassed = deploymentStatus === 'success'
            const smokeAssertion: TemplateVerificationAssertion = {
                id: 'deploy-smoke',
                label: 'Deploy smoke',
                passed: smokePassed,
                detail: smokePassed
                    ? `Deployment ${deploymentId} succeeded`
                    : `Deployment ${deploymentId} ended ${deploymentStatus}`,
            }
            const smokeAssertions = [...assertions, smokeAssertion]
            const smokeFailures = smokeAssertions
                .filter((assertion) => !assertion.passed)
                .map((assertion) => `${assertion.id}: ${assertion.detail}`)
            return yield* store.recordVerification({
                templateId: selected.id,
                key: selected.key,
                version: selected.version,
                status: smokePassed ? 'passed' : 'failed',
                mode: 'deploy-smoke',
                deploymentId,
                smokeServiceId: serviceId,
                dependency: null,
                evidence: {
                    mode: 'deploy-smoke',
                    serviceId,
                    deploymentId,
                    dependency: null,
                    deploymentStatus,
                    resources: creates.resources,
                    assertions: smokeAssertions,
                    failures: smokeFailures,
                },
                checkedBy,
                finishedAt: new Date(),
            })
        })
    }

    // ── Install ─────────────────────────────────────────────────────────────

    listInstallations(input: { projectId?: string; templateId?: string }) {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            return { data: yield* store.findInstallations(input) }
        })
    }

    /**
     * Install a template. The rows are created through the existing use cases;
     * `deploy` hands the service to the existing runner rather than re-implementing
     * it here.
     *
     * ── ONE ATTEMPT, ONE KEY ────────────────────────────────────────────────
     * `idempotencyKey` is the caller's proof that a retried request is the SAME
     * install. A key that already produced an installation returns it instead of
     * creating a second project/service/database. Inside the attempt the service
     * row is the runtime key: `managed_databases.service_id` is unique, so a
     * repeated create for this install cannot insert a second database.
     *
     * ── THE RUNTIME LEG IS BOUNDED AND COMPENSATED ─────────────────────────
     * Database create/delete and the deployment trigger run with an explicit
     * deadline and the fiber's abort signal. A failure or interruption after the
     * rows commit first removes what the runtime may have created (looked up by
     * serviceId when the create never returned an id), and only then removes the
     * listing rows. If that delete cannot be confirmed, the rows are kept and the
     * install fails with the database id instead of leaving an orphan silently.
     *
     * ── WHY THE INSTALL GATE IGNORES CALLER FACTS ──────────────────────────
     * The install input no longer carries `target`: operator-typed architecture or
     * engine facts are a what-if preview on the detail screen, not evidence about
     * the host. The platform exposes no per-node architecture/engine/images fact
     * yet, so declared requirements evaluate to `unknown` and warn. They never
     * block on a claim the caller made up.
     */
    install(input: TemplateInstallInput, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* TemplateStore
            const projects = yield* ProjectStore
            const projectService = yield* ProjectService
            const serviceService = yield* ServiceService
            const access = yield* ProjectAccessService
            const clients = yield* ServiceClient
            const database = yield* ProjectDb

            const template = yield* store.findById(input.templateId)
            if (template === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            // D03: the version is a required pin. The row it names is resolved
            // by (key, version) — never by assuming the id row's version is the
            // one meant, and with no fallback to the id row. The selected row
            // is then the source for the config, the parameters, the
            // provenance, the installability flag and the idempotency check.
            const resolvedVersion = yield* store.findByKeyAndVersion(
                template.key,
                input.version
            )
            if (resolvedVersion === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'TemplateVersion',
                        id: `${template.key}@${input.version}`,
                    })
                )
            const selected = resolvedVersion
            if (!isInstallable(selected)) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Templates of kind "${selected.kind}" configure an existing service and cannot be installed on their own`,
                    })
                )
            }
            if (!templateVersionDescriptorOf(selected).installable) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Template "${selected.key}" version ${selected.version} is not installable`,
                    })
                )
            }

            // A retried request with the same key returns the first installation.
            // The key is unguessable and access to its project is re-proved, so a
            // reused key cannot read another caller's install.
            if (input.idempotencyKey !== undefined) {
                const existing = yield* store.findInstallationByIdempotencyKey(
                    input.idempotencyKey
                )
                if (existing !== null) {
                    if (existing.templateId !== selected.id)
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The install key ${input.idempotencyKey} already belongs to another template`,
                            })
                        )
                    if (
                        input.projectId !== undefined &&
                        existing.projectId !== input.projectId
                    )
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `The install key ${input.idempotencyKey} already belongs to a different project`,
                            })
                        )
                    yield* access.assertProjectAccess(
                        existing.projectId,
                        requesterId,
                        ['owner', 'maintainer']
                    )
                    if (existing.status === 'failed') {
                        const failure = existing.metadata?.installFailure
                        const databaseId =
                            typeof failure === 'object' &&
                            failure !== null &&
                            'databaseId' in failure &&
                            typeof failure.databaseId === 'string'
                                ? failure.databaseId
                                : null
                        return yield* Effect.fail(
                            new TemplateInstallCompensationFailed({
                                databaseId,
                                reason:
                                    databaseId === null
                                        ? 'The install attempt failed; its rows were kept so nothing is orphaned silently'
                                        : `The install attempt failed and managed database (${databaseId}) could not be removed; its rows were kept`,
                            })
                        )
                    }
                    return existing
                }
            }

            const declared = yield* installConfig(selected)

            // A row that stopped satisfying the catalogue's semantic rules must not
            // become a real service; the validation screen and the install agree.
            const validation = validateTemplate(validationInputOf(selected))
            if (!validation.valid)
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Template "${selected.key}" failed validation: ${validation.issues
                            .filter((entry) => entry.severity === 'error')
                            .map((entry) => entry.message)
                            .join('; ')}`,
                    })
                )

            // D03: caller-supplied marketplace parameters (merged over the
            // legacy `env` overrides, parameters win) are validated against
            // this exact version's parameters BEFORE any project row exists.
            // Only caller-supplied values are validated: template defaults
            // and install-generated secrets are not checked as if supplied,
            // and a supplied generated key is refused (`secret_not_allowed`).
            // Secrets are validated here and nowhere persisted as values —
            // `parameterOverrides` below records them as `null`.
            const suppliedValues: Record<string, string> = {
                ...input.env,
                ...(input.parameters ?? {}),
            }
            const parameterDeclarations = templateParametersOf(selected)
            const parameterCheck = validateTemplateParameterValues(
                parameterDeclarations,
                suppliedValues
            )
            if (parameterCheck.fieldErrors.length > 0) {
                const first = parameterCheck.fieldErrors[0]
                return yield* Effect.fail(
                    new TemplateParameterInvalid({
                        reason: `Template "${selected.key}" version ${selected.version} parameter "${first?.field ?? ''}" is invalid: ${parameterCheck.fieldErrors
                            .map((error) => `${error.field}: ${error.message}`)
                            .join('; ')}`,
                        fields: parameterCheck.fieldErrors,
                    })
                )
            }
            const parameterOverrides: Record<string, string | null> = {}
            for (const declaration of parameterDeclarations) {
                if (
                    !Object.prototype.hasOwnProperty.call(
                        suppliedValues,
                        declaration.key
                    )
                )
                    continue
                parameterOverrides[declaration.key] =
                    declaration.secret || declaration.generated
                        ? null
                        : (suppliedValues[declaration.key] ?? null)
            }

            // Server-sourced facts only: the install contract carries no caller
            // `target`. Requirements the platform cannot verify are `unknown`.
            const requirements = requirementsOf(selected.config)
            const compatibility = validateCompatibility(
                { templateId: selected.id },
                requirements
            )
            if (compatibility.status === 'incompatible')
                return yield* Effect.fail(
                    new TemplateIncompatible({
                        reason: `Template "${selected.key}" cannot run on the target node: ${compatibility.reasons.join('; ')}`,
                    })
                )
            if (
                compatibility.status === 'unknown' &&
                requirements !== undefined
            ) {
                yield* Effect.logWarning(
                    `template ${selected.key}: compatibility is unknown (${compatibility.warnings.join('; ')})`
                )
            }

            if (input.projectId !== undefined) {
                yield* access.assertProjectAccess(
                    input.projectId,
                    requesterId,
                    ['owner', 'maintainer']
                )
            }

            // The project is created first, outside the install transaction, because
            // the service use case proves access against it on a separate connection.
            // A failed install deletes it again (below), so nothing is left behind.
            const requestedProjectId = input.projectId
            const projectWasCreated = requestedProjectId === undefined
            const project = projectWasCreated
                ? yield* projectService.createProject({
                      name:
                          input.projectName ??
                          input.name ??
                          `${selected.name} install`,
                      ownerId: requesterId,
                  })
                : yield* projects.findById(requestedProjectId)
            if (project === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Project',
                        id: String(input.projectId),
                    })
                )

            const name = input.name ?? selected.key
            const env: Record<string, string> = {
                ...(declared.kind === 'app' ? declared.config.env : {}),
                ...suppliedValues,
            }
            if (declared.kind === 'app') {
                for (const [key, generator] of Object.entries(
                    declared.config.generatedSecrets
                )) {
                    env[key] = secretFor(generator)
                }
            }

            const create: ServiceCreateInput =
                declared.kind === 'database'
                    ? {
                          projectId: project.id,
                          name,
                          type: 'database',
                          providerId: 'manual',
                          builderId: 'manual',
                          port: declared.config.port,
                          environmentVariables: env,
                          metadata: {
                              templateId: selected.id,
                              templateKey: selected.key,
                              engine: declared.config.engine,
                          },
                      }
                    : {
                          projectId: project.id,
                          name,
                          type: 'application',
                          providerId: 'container-registry',
                          builderId: 'manual',
                          port: declared.config.port,
                          providerConfig: {
                              sourceUrl: declared.config.image,
                              branch: 'main',
                              rootPath: '/',
                              buildContext: '.',
                              image: declared.config.image,
                              autoSyncEnabled: false,
                              webhookEnabled: false,
                              authSecretRef: 'none',
                          },
                          builderConfig: {
                              strategy: 'rolling',
                              networkMode: 'bridge',
                              gracefulShutdownSeconds: 30,
                              ports: [],
                              secretRefs: [],
                              volumeMounts: templateVolumeMounts(
                                  declared.config.mounts
                              ),
                              args: declared.config.args,
                              ...(declared.config.command.length > 0
                                  ? {
                                        startCommand:
                                            declared.config.command.join(' '),
                                    }
                                  : {}),
                          },
                          environmentVariables: env,
                          // The installer generated these: they must be marked
                          // secret or the read seam would return them in clear.
                          secretEnvironmentVariables: Object.keys(
                              declared.config.generatedSecrets
                          ),
                          metadata: {
                              templateId: selected.id,
                              templateKey: selected.key,
                          },
                      }

            // Rows and the installation record commit in ONE transaction. The
            // runtime call runs AFTER it: the runtime service reads the service row
            // on its own connection, so an uncommitted row would be invisible (and
            // the managed-database FK would not see it).
            const { installation, serviceId } = yield* database
                .transaction(
                    Effect.gen(function* () {
                        const environments =
                            yield* projects.findEnvironmentsByProject(
                                project.id
                            )
                        const environment =
                            environments.find(
                                (candidate) =>
                                    candidate.name === input.environment
                            ) ??
                            (yield* projects.createEnvironment({
                                projectId: project.id,
                                name: input.environment,
                                kind:
                                    input.environment === 'preview'
                                        ? 'preview'
                                        : 'stable',
                                type: input.environment,
                                createdBy: requesterId,
                            }))

                        // `ServiceServiceImpl.createService` is typed `any` here:
                        // its inferred return cycles through `ServiceStore`, which
                        // itself refers back to the service type. Pin the only
                        // member this transaction reads so `serviceId` below is a
                        // string (and the runtime calls stay typed).
                        const service = (yield* serviceService.createService(
                            create,
                            requesterId
                        )) as { readonly id: string }
                        yield* projects.upsertServiceEnvironmentLink({
                            serviceId: service.id,
                            environmentId: environment.id,
                            isEnabled: true,
                        })
                        const installation = yield* store.createInstallation({
                            template: selected,
                            install: input,
                            projectId: project.id,
                            environmentId: environment.id,
                            serviceId: service.id,
                            createdBy: requesterId,
                            parameterOverrides,
                        })
                        return { installation, serviceId: service.id }
                    })
                )
                .pipe(
                    Effect.onError(() =>
                        projectWasCreated
                            ? Effect.ignore(projects.delete(project.id))
                            : Effect.void
                    )
                )

            const provision: Effect.Effect<
                { deploymentId: string | null },
                ProjectInvalid,
                ServiceClient | HttpRequest
            > = Effect.gen({ self: this }, function* () {
                if (declared.kind === 'database') {
                    const headers = yield* forwardedAuthHeaders()
                    const runtime = clients.clientForWithHeaders(
                        'runtime',
                        databaseContract,
                        () => headers
                    )
                    yield* callRuntime((options) =>
                        runtime.create(
                            {
                                projectId: project.id,
                                serviceId,
                                name,
                                engine: declared.config.engine,
                                image: declared.config.image,
                                databaseName: declared.config.databaseName,
                                username: declared.config.username,
                                publicPortTimeoutSeconds:
                                    input.publicPortTimeoutSeconds,
                            },
                            options
                        )
                    ).pipe(
                        Effect.timeoutOrElse({
                            duration: this.runtimeTimeoutMs,
                            orElse: () =>
                                Effect.fail(
                                    new ProjectInvalid({
                                        reason: `The managed database did not answer within ${String(this.runtimeTimeoutMs)} ms; the install is being rolled back`,
                                    })
                                ),
                        }),
                        Effect.mapError((cause) =>
                            cause instanceof ProjectInvalid
                                ? cause
                                : new ProjectInvalid({
                                      reason: `The managed database could not be provisioned: ${causeText(cause)}`,
                                  })
                        )
                    )
                    return { deploymentId: null as string | null }
                }
                if (!input.deploy)
                    return { deploymentId: null as string | null }
                const headers = yield* forwardedAuthHeaders()
                const runtime = clients.clientForWithHeaders(
                    'runtime',
                    deploymentContract,
                    () => headers
                )
                const triggered = yield* callRuntime((options) =>
                    runtime.trigger(
                        {
                            serviceId,
                            environment: input.environment,
                        },
                        options
                    )
                ).pipe(
                    Effect.timeoutOrElse({
                        duration: this.runtimeTimeoutMs,
                        orElse: () =>
                            Effect.fail(
                                new ProjectInvalid({
                                    reason: `The deployment trigger did not answer within ${String(this.runtimeTimeoutMs)} ms; the install is being rolled back`,
                                })
                            ),
                    }),
                    Effect.mapError((cause) =>
                        cause instanceof ProjectInvalid
                            ? cause
                            : new ProjectInvalid({
                                  reason: `The deployment could not be triggered: ${causeText(cause)}`,
                              })
                    )
                )
                return { deploymentId: triggered.deploymentId }
            })

            // Failure: remove the runtime resource FIRST, then the rows. If the
            // runtime removal cannot be confirmed, `compensateInstall` keeps the
            // rows and fails with the database id (never a silent orphan).
            const outcome = yield* provision.pipe(
                Effect.catchCause((cause) =>
                    this.compensateInstall({
                        kind: declared.kind,
                        installationId: installation.id,
                        projectId: project.id,
                        projectWasCreated,
                        serviceId,
                    }).pipe(Effect.flatMap(() => Effect.failCause(cause)))
                ),
                // Interruption is not catchable in an interruptible region; its
                // finalizer still runs the same compensation.
                Effect.onInterrupt(() =>
                    this.compensateInstall({
                        kind: declared.kind,
                        installationId: installation.id,
                        projectId: project.id,
                        projectWasCreated,
                        serviceId,
                    }).pipe(
                        Effect.catch((failure) =>
                            Effect.logError(
                                `template ${selected.key}: interrupted install could not be compensated: ${failure.publicMessage()}`
                            )
                        ),
                        Effect.ignore
                    )
                )
            )

            return outcome.deploymentId === null
                ? installation
                : yield* store.markInstallationDeployment(
                      installation.id,
                      outcome.deploymentId,
                      'deploying'
                  )
        })
    }

    /**
     * Undo a failed/interrupted install: the runtime resource first, rows second.
     */
    private compensateInstall(args: {
        readonly kind: 'app' | 'database'
        readonly installationId: string
        readonly projectId: string
        readonly projectWasCreated: boolean
        readonly serviceId: string
    }): Effect.Effect<
        void,
        TemplateInstallCompensationFailed,
        | ServiceClient
        | HttpRequest
        | DatabasePort
        | TemplateStore
        | ProjectStore
        | ServiceStore
        | ProjectDb
    > {
        return Effect.gen({ self: this }, function* () {
            const store = yield* TemplateStore
            const projects = yield* ProjectStore
            const services = yield* ServiceStore

            if (args.kind === 'database') {
                const clients = yield* ServiceClient
                const headers = yield* forwardedAuthHeaders()
                const runtime = clients.clientForWithHeaders(
                    'runtime',
                    databaseContract,
                    () => headers
                )

                // The create may have timed out before returning an id. The runtime
                // row is unique by serviceId, so the listing is the lookup.
                const lookup = yield* Effect.exit(
                    this.findManagedDatabaseForService(
                        runtime,
                        args.projectId,
                        args.serviceId
                    )
                )
                if (Exit.isFailure(lookup)) {
                    yield* Effect.logError(
                        `template install ${args.installationId}: could not list managed databases for service ${args.serviceId}: ${causeText(Cause.squash(lookup.cause))}`
                    )
                    yield* this.markInstallFailed(
                        store,
                        args.installationId,
                        null
                    )
                    return yield* Effect.fail(
                        new TemplateInstallCompensationFailed({
                            databaseId: null,
                            reason: `The install could not confirm whether a managed database exists for service ${args.serviceId}; its rows were kept so nothing is orphaned silently`,
                        })
                    )
                }

                const found = lookup.value
                if (found !== null) {
                    const removed = yield* Effect.exit(
                        callRuntime(async (options) => {
                            // C08: a delete needs the one-shot plan token first;
                            // a refused plan (dependents) fails the compensation
                            // honestly instead of deleting around it.
                            const plan = await runtime.deletePlan(
                                { params: { id: found.id } },
                                options
                            )
                            return runtime.delete(
                                {
                                    params: { id: found.id },
                                    body: {
                                        confirmationToken:
                                            plan.confirmationToken,
                                        keepVolume: true,
                                    },
                                },
                                options
                            )
                        }).pipe(
                            Effect.timeoutOrElse({
                                duration: this.compensationTimeoutMs,
                                orElse: () =>
                                    Effect.fail(
                                        new Error(
                                            'The managed database delete did not answer'
                                        )
                                    ),
                            }),
                            // A row that is already gone is not a lost database.
                            Effect.catch((cause) =>
                                isNotFoundCause(cause)
                                    ? Effect.void
                                    : Effect.fail(cause)
                            )
                        )
                    )
                    if (Exit.isFailure(removed)) {
                        yield* Effect.logError(
                            `template install ${args.installationId}: managed database ${found.id} was not removed: ${causeText(Cause.squash(removed.cause))}`
                        )
                        yield* this.markInstallFailed(
                            store,
                            args.installationId,
                            found.id
                        )
                        return yield* Effect.fail(
                            new TemplateInstallCompensationFailed({
                                databaseId: found.id,
                                reason: `The managed database (${found.id}) could not be removed; the service and installation rows were kept so it is not orphaned silently`,
                            })
                        )
                    }
                }
            }

            yield* Effect.ignore(services.delete(args.serviceId))
            yield* Effect.ignore(store.deleteInstallation(args.installationId))
            if (args.projectWasCreated) {
                yield* Effect.ignore(projects.delete(args.projectId))
            }
        })
    }

    /** The managed database this service owns, if the runtime already created it. */
    private findManagedDatabaseForService(
        runtime: ContractRouterClient<typeof databaseContract>,
        projectId: string,
        serviceId: string
    ): Effect.Effect<{ readonly id: string } | null, unknown> {
        return Effect.gen({ self: this }, function* () {
            const page = yield* callRuntime((options) =>
                runtime.list(
                    {
                        query: {
                            limit: 100,
                            offset: 0,
                            filter: {
                                projectId: {
                                    operator: 'eq' as const,
                                    value: projectId,
                                },
                            },
                        },
                    },
                    options
                )
            ).pipe(
                Effect.timeoutOrElse({
                    duration: this.compensationTimeoutMs,
                    orElse: () =>
                        Effect.fail(
                            new Error(
                                'The managed database list did not answer'
                            )
                        ),
                })
            )
            const match = page.data.find((row) => row.serviceId === serviceId)
            return match === undefined ? null : { id: match.id }
        })
    }

    /**
     * Keep the installation (and its rows) and record why the runtime cleanup
     * failed. Only safe facts are recorded: a stage, a database id and a sentence.
     */
    private markInstallFailed(
        store: TemplateStoreShape,
        installationId: string,
        databaseId: string | null
    ): Effect.Effect<void, never, DatabasePort | ProjectDb> {
        return Effect.ignore(
            store.markInstallationFailed(installationId, {
                stage: 'managed-database-delete',
                databaseId,
                message: 'The managed database could not be removed',
            })
        )
    }
}

/** Effect key = NestJS token. */
export class TemplateService extends Context.Service<
    TemplateService,
    TemplateServiceShape
>()('project/TemplateService') {
    static readonly live: TemplateServiceShape = new TemplateServiceImpl()
}
