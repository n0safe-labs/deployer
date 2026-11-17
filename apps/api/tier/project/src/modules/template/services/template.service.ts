import { randomBytes, randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { TemplateListInput } from '@deployer/bff-contracts'
import type {
    DeploymentTemplate,
    TemplateCompatibilityValidationInput,
    TemplateCompatibilityValidationResult,
    TemplateCreateInput,
    TemplateInstallInput,
    TemplateResolveInput,
    TemplateSetResolveInput,
    TemplateSetResolveResult,
    TemplateSetValidationInput,
    TemplateSetValidationResult,
    TemplateUpdateInput,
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

import { TemplateStore } from '../repositories/template.repository'

import {
    TEMPLATE_CATALOGUE,
    TEMPLATE_CATALOGUE_BY_KEY,
    TEMPLATE_CATALOGUE_REVISION,
} from './template-catalogue'
import {
    buildCompatibilityMatrix,
    listVersionTransforms,
    previewVersionMigration,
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

type AppConfig = {
    image?: string
    port?: number
    env?: Record<string, string>
    generatedSecrets?: Record<string, 'password' | 'hex32' | 'uuid'>
}

type DatabaseConfig = {
    engine?: 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis'
    image?: string
    port?: number
    databaseName?: string
    username?: string
}

/**
 * Templates: the catalogue, its validation/resolution, and INSTALL.
 *
 * Install is the point of the feature: it creates a real project, environment
 * and service through the existing use cases, then provisions a managed
 * database on the runtime (FEAT-006) or triggers the existing deployment
 * runner. A provisioning failure removes the service row it created, so an
 * install never leaves a half-row behind.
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

    validateSet(input: TemplateSetValidationInput): TemplateSetValidationResult {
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

    validateCompatibility(
        input: TemplateCompatibilityValidationInput
    ): TemplateCompatibilityValidationResult {
        return validateCompatibility(input)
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
            for (const kind of Object.keys(
                input.byKind
            ) as (keyof typeof input.byKind)[]) {
                const chain = input.byKind[kind]
                if (chain === undefined) continue
                const result = yield* this.resolve({
                    kind,
                    context: input.context,
                    chain,
                    strict: input.strict,
                })
                ;(byKind as Record<string, unknown>)[kind] = result
            }
            const resolvedKinds = Object.values(byKind) as TemplateSetResolveResult['byKind'][keyof TemplateSetResolveResult['byKind']][]
            const issues = resolvedKinds.flatMap(
                (result) => result?.issues ?? []
            )
            return {
                resolved: resolvedKinds.every((result) => result?.resolved),
                byKind,
                issues,
            }
        })
    }

    // ── Version migrations ──────────────────────────────────────────────────

    listVersionMigrations(
        input: TemplateVersionMigrationListInput
    ): TemplateVersionMigrationListResult {
        return { transforms: listVersionTransforms(input) }
    }

    previewVersionMigration(
        input: TemplateVersionMigrationPreviewInput
    ): TemplateVersionMigrationPreviewResult {
        const preview = previewVersionMigration({
            fromVersion: input.sourceVersion,
            toVersion: input.targetVersion,
            direction: input.direction,
            config: input.sourceConfig,
        })
        return {
            canMigrate: preview.canMigrate,
            selectedTransform: preview.selectedTransform,
            safetyChecks: [],
            issues: preview.issues,
            migratedConfig: preview.migratedConfig as
                | TemplateVersionMigrationPreviewResult['migratedConfig']
                | undefined,
        }
    }

    applyVersionMigration(input: TemplateVersionMigrationApplyInput) {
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
            if (
                input.expectedCurrentVersion !== undefined &&
                template.version !== input.expectedCurrentVersion
            ) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: `Template is at ${template.version}, not ${input.expectedCurrentVersion}`,
                    })
                )
            }
            const preview = this.previewVersionMigration(input)
            const result: TemplateVersionMigrationApplyResult = {
                applied: false,
                dryRun: input.dryRun,
                templateId: input.templateId,
                previousVersion: template.version,
                nextVersion: input.targetVersion,
                selectedTransform: preview.selectedTransform,
                safetyChecks: preview.safetyChecks,
                issues: preview.issues,
                migratedConfig: preview.migratedConfig,
            }
            if (!preview.canMigrate || input.dryRun) return result

            const updated = yield* store.update(input.templateId, {
                id: input.templateId,
                version: input.targetVersion,
                config: preview.migratedConfig,
            })
            if (updated === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Template',
                        id: input.templateId,
                    })
                )
            return { ...result, applied: true }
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

            if (input.projectId !== undefined) {
                yield* access.assertProjectAccess(input.projectId, requesterId, [
                    'owner',
                    'maintainer',
                ])
            }

            const project =
                input.projectId !== undefined
                    ? yield* projects.findById(input.projectId)
                    : yield* projectService.createProject({
                          name:
                              input.projectName ??
                              input.name ??
                              `${template.name} install`,
                          ownerId: requesterId,
                      })
            if (project === null)
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Project',
                        id: String(input.projectId),
                    })
                )

            const environments = yield* projects.findEnvironmentsByProject(
                project.id
            )
            const environment =
                environments.find(
                    (candidate) => candidate.name === input.environment
                ) ??
                (yield* projects.createEnvironment({
                    projectId: project.id,
                    name: input.environment,
                    kind:
                        input.environment === 'preview' ? 'preview' : 'stable',
                    type: input.environment,
                    createdBy: requesterId,
                }))

            const name = input.name ?? template.key
            const appConfig = template.config as AppConfig
            const dbConfig = template.config as DatabaseConfig
            const env: Record<string, string> = {
                ...(template.kind === 'app' ? (appConfig.env ?? {}) : {}),
                ...input.env,
            }
            if (template.kind === 'app') {
                for (const [key, generator] of Object.entries(
                    appConfig.generatedSecrets ?? {}
                )) {
                    env[key] = secretFor(generator)
                }
            }

            const create: ServiceCreateInput =
                template.kind === 'database'
                    ? {
                          projectId: project.id,
                          name,
                          type: 'database',
                          providerId: 'manual',
                          builderId: 'manual',
                          port: dbConfig.port,
                          environmentVariables: env,
                          metadata: {
                              templateId: template.id,
                              templateKey: template.key,
                              engine: dbConfig.engine,
                          },
                      }
                    : {
                          projectId: project.id,
                          name,
                          type: 'application',
                          providerId: 'container-registry',
                          builderId: 'manual',
                          port: appConfig.port,
                          providerConfig: {
                              sourceUrl: appConfig.image ?? name,
                              branch: 'main',
                              rootPath: '/',
                              buildContext: '.',
                              image: appConfig.image,
                              autoSyncEnabled: false,
                              webhookEnabled: false,
                              authSecretRef: 'none',
                          },
                          environmentVariables: env,
                          metadata: {
                              templateId: template.id,
                              templateKey: template.key,
                          },
                      }

            const service = yield* serviceService.createService(
                create,
                requesterId
            )
            yield* projects.upsertServiceEnvironmentLink({
                serviceId: service.id,
                environmentId: environment.id,
                isEnabled: true,
            })

            const provision = Effect.gen(function* () {
                if (template.kind === 'database') {
                    if (dbConfig.engine === undefined) {
                        return yield* Effect.fail(
                            new ProjectInvalid({
                                reason: 'The database template names no engine',
                            })
                        )
                    }
                    const engine = dbConfig.engine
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
                                    serviceId: service.id,
                                    name,
                                    engine,
                                    image: dbConfig.image,
                                    databaseName: dbConfig.databaseName,
                                    username: dbConfig.username,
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
                                serviceId: service.id,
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
                Effect.catch((failure) =>
                    services
                        .delete(service.id)
                        .pipe(
                            Effect.ignore,
                            Effect.flatMap(() => Effect.fail(failure))
                        )
                )
            )

            const installation = yield* store.createInstallation({
                template,
                install: input,
                projectId: project.id,
                environmentId: environment.id,
                serviceId: service.id,
                createdBy: requesterId,
            })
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
