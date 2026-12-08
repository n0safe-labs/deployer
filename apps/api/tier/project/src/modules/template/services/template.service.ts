import { randomBytes, randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { TemplateListInput } from '@deployer/bff-contracts'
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
    TemplateInstallInput,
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
    databaseContract,
    deploymentContract,
} from '@deployer/runtime-contracts'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { ServiceClient } from '@deployer/shared/server'

import { forwardedAuthHeaders } from '@/modules/network/forwarded-auth'
import {
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project.errors'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { ProjectService } from '@/modules/project/services/project.service'
import { ServiceStore } from '@/modules/service/repositories/service.repository'
import { ServiceService } from '@/modules/service/services/service.service'

import { ProjectDb } from '@project/core/database/project-db'

import { TemplateStore } from '../repositories/template.repository'
import {
    TemplateIncompatible,
    TemplateMigrationConfirmationRequired,
    TemplateMigrationDirection,
    TemplateMigrationGap,
    TemplateMigrationIncompatible,
    TemplateMigrationInvalid,
    TemplateMigrationKindMismatch,
    TemplateMigrationSourceMismatch,
} from '../template.errors'

import {
    TEMPLATE_CATALOGUE,
    TEMPLATE_CATALOGUE_BY_KEY,
    TEMPLATE_CATALOGUE_REVISION,
} from './template-catalogue'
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
} from './template-rules'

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
export class TemplateServiceImpl {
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
            const existing = yield* store.findByKey(input.key)
            if (existing !== null && existing.version === input.version) {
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

    /** Insert the built-in catalogue once. Called at boot; a second call is a no-op. */
    seedCatalogue() {
        return Effect.gen(function* () {
            const store = yield* TemplateStore
            const keys = TEMPLATE_CATALOGUE.map((entry) => entry.template.key)
            const existing = yield* store.findCatalogueKeys(keys, '1.0.0')
            const missing = TEMPLATE_CATALOGUE.filter(
                (entry) => !existing.has(entry.template.key)
            )
            if (missing.length === 0) return { inserted: 0 }
            const metadata = Object.fromEntries(
                missing.map((entry) => [entry.template.key, entry.metadata])
            )
            const inserted = yield* store.seedCatalogue(
                missing.map((entry) => entry.template),
                metadata,
                TEMPLATE_CATALOGUE_REVISION
            )
            return { inserted }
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
     */
    install(input: TemplateInstallInput, requesterId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* TemplateStore
            const projects = yield* ProjectStore
            const projectService = yield* ProjectService
            const services = yield* ServiceStore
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
            if (!isInstallable(template)) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Templates of kind "${template.kind}" configure an existing service and cannot be installed on their own`,
                    })
                )
            }

            const declared = yield* installConfig(template)

            // A row that stopped satisfying the catalogue's semantic rules must not
            // become a real service; the validation screen and the install agree.
            const validation = validateTemplate(validationInputOf(template))
            if (!validation.valid)
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Template "${template.key}" failed validation: ${validation.issues
                            .filter((entry) => entry.severity === 'error')
                            .map((entry) => entry.message)
                            .join('; ')}`,
                    })
                )

            // A template that declares node requirements must not be installed on a
            // target that fails them. Unknown facts are warnings, never a fake pass.
            const compatibility = validateCompatibility(
                { templateId: template.id, target: input.target },
                requirementsOf(template.config)
            )
            if (compatibility.status === 'incompatible')
                return yield* Effect.fail(
                    new TemplateIncompatible({
                        reason: `Template "${template.key}" cannot run on the target node: ${compatibility.reasons.join('; ')}`,
                    })
                )
            if (compatibility.status === 'unknown') {
                yield* Effect.logWarning(
                    `template ${template.key}: compatibility is unknown (${compatibility.warnings.join('; ')})`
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
                          `${template.name} install`,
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

            const name = input.name ?? template.key
            const env: Record<string, string> = {
                ...(declared.kind === 'app' ? declared.config.env : {}),
                ...input.env,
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
                              templateId: template.id,
                              templateKey: template.key,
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
                              templateId: template.id,
                              templateKey: template.key,
                          },
                      }

            // Rows and the installation record commit in ONE transaction. The
            // runtime call runs AFTER it: the runtime service reads the service row
            // on its own connection, so an uncommitted row would be invisible (and
            // the managed-database FK would not see it). A failed runtime call
            // removes exactly what the install created.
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

                        const service = yield* serviceService.createService(
                            create,
                            requesterId
                        )
                        yield* projects.upsertServiceEnvironmentLink({
                            serviceId: service.id,
                            environmentId: environment.id,
                            isEnabled: true,
                        })
                        const installation = yield* store.createInstallation({
                            template,
                            install: input,
                            projectId: project.id,
                            environmentId: environment.id,
                            serviceId: service.id,
                            createdBy: requesterId,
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

            const provision = Effect.gen(function* () {
                if (declared.kind === 'database') {
                    const headers = yield* forwardedAuthHeaders()
                    yield* Effect.tryPromise({
                        try: () =>
                            clients
                                .clientForWithHeaders(
                                    'runtime',
                                    databaseContract,
                                    () => headers
                                )
                                .create({
                                    projectId: project.id,
                                    serviceId,
                                    name,
                                    engine: declared.config.engine,
                                    image: declared.config.image,
                                    databaseName: declared.config.databaseName,
                                    username: declared.config.username,
                                    publicPortTimeoutSeconds:
                                        input.publicPortTimeoutSeconds,
                                }),
                        catch: (cause) =>
                            new ProjectInvalid({
                                reason: `The managed database could not be provisioned: ${
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause)
                                }`,
                            }),
                    })
                    return null
                }
                if (!input.deploy) return null
                const headers = yield* forwardedAuthHeaders()
                const triggered = yield* Effect.tryPromise({
                    try: () =>
                        clients
                            .clientForWithHeaders(
                                'runtime',
                                deploymentContract,
                                () => headers
                            )
                            .trigger({
                                serviceId,
                                environment: input.environment,
                            }),
                    catch: (cause) =>
                        new ProjectInvalid({
                            reason: `The deployment could not be triggered: ${
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause)
                            }`,
                        }),
                })
                return triggered.deploymentId
            })

            const deploymentId = yield* provision.pipe(
                Effect.onError(() =>
                    Effect.ignore(
                        Effect.gen(function* () {
                            yield* services.delete(serviceId)
                            yield* store.deleteInstallation(installation.id)
                            if (projectWasCreated) {
                                yield* projects.delete(project.id)
                            }
                        })
                    )
                )
            )

            return deploymentId === null
                ? installation
                : yield* store.markInstallationDeployment(
                      installation.id,
                      deploymentId,
                      'deploying'
                  )
        })
    }
}

/** Effect key = NestJS token. */
export class TemplateService extends Context.Service<
    TemplateService,
    TemplateServiceShape
>()('project/TemplateService') {
    static readonly live: TemplateServiceShape = new TemplateServiceImpl()
}
