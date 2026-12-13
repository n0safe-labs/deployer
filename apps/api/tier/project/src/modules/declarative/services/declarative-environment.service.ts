import { Context, Effect } from 'effect'

import {
    hashSecretValue,
    type DeclarativeDiagnostic,
    type DeclarativeEnvironmentCloneChange,
    type DeclarativeEnvironmentCloneInput,
    type DeclarativeEnvironmentCloneResult,
    type DeclarativeEnvironmentPauseInput,
    type DeclarativeEnvironmentPauseResult,
} from '@deployer/project-contracts/modules/declarative/index'

import type { Actor } from '@project/core/utils/actor.utils'

import {
    ProjectConflict,
    ProjectInvalid,
    ResourceNotFound,
} from '@/modules/project/domain/project.errors'
import { refuse } from '@/modules/project/project-effects'
import {
    EnvironmentVariableStore,
    type EnvironmentVariableRecord,
    type EnvironmentVariableStoreShape,
} from '@/modules/project/repositories/environment-variable.repository'
import {
    ProjectStore,
    environmentSlug,
} from '@/modules/project/repositories/project.repository'
import { ProjectService } from '@/modules/project/services/project.service'

import {
    EnvironmentPaused,
    environmentPausedBlock,
} from '../domain/declarative.errors'

/**
 * Environment lifecycle for the declarative screen: clone and pause/resume.
 *
 * Clone is NOT promotion: it never writes a promotions ledger and never
 * creates a deployment (promotion stays the runtime's promote procedure).
 * A dry run (`dryRun` defaults to true) only diffs: names, counts and field
 * names — a variable's appearance is its key, never its value.
 *
 * Copy seams, honestly: the environment row delegates to
 * `ProjectService.cloneEnvironment` (existing target = no new row); service
 * LINKS copy through `ProjectStore.upsertServiceEnvironmentLink`; variables
 * copy through the sealed store (decrypted by its codec on read, re-sealed
 * on write, in memory only). `resources` has no per-environment seam in this
 * tier — managed resources are runtime-owned — so that flag answers with a
 * typed warning instead of pretending. Variable/link copies are sequential
 * (the env-row creation is its own delegated write), so a mid-copy failure
 * can leave a partially filled target; the typed refusal says so.
 */
export class DeclarativeEnvironmentServiceImpl {
    clone(
        projectId: string,
        actor: Actor,
        sourceEnvironmentId: string,
        input: DeclarativeEnvironmentCloneInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const dryRun = input.dryRun ?? true
            const copy = input.copy ?? {
                services: true,
                variables: true,
                resources: true,
            }

            const projects = yield* ProjectStore
            const source =
                yield* projects.findEnvironmentById(sourceEnvironmentId)
            if (source === null || source.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: sourceEnvironmentId,
                    })
                )
            }

            const diagnostics: DeclarativeDiagnostic[] = []

            let targetId: string | null = null
            let targetName: string
            let targetKind: typeof source.kind
            if (input.target.mode === 'existing') {
                const target = yield* projects.findEnvironmentById(
                    input.target.environmentId
                )
                if (target === null || target.projectId !== projectId) {
                    return yield* Effect.fail(
                        new ResourceNotFound({
                            entity: 'Environment',
                            id: input.target.environmentId,
                        })
                    )
                }
                targetId = target.id
                targetName = target.name
                targetKind = target.kind
            } else {
                targetName = input.target.name
                targetKind = input.target.kind ?? source.kind
                const collision =
                    yield* projects.findEnvironmentNameOrSlugInProject(
                        projectId,
                        targetName,
                        environmentSlug(targetName)
                    )
                if (collision !== null) {
                    if (dryRun) {
                        diagnostics.push({
                            path: 'target.name',
                            code: 'environment_exists',
                            message: `An environment named "${targetName}" (or with its slug) already exists in this project.`,
                            severity: 'error',
                        })
                    } else {
                        return yield* Effect.fail(
                            new ProjectConflict({
                                reason: `An environment named "${targetName}" already exists in this project; clone into it as an existing target or choose a new name.`,
                            })
                        )
                    }
                }
            }

            const variables = yield* EnvironmentVariableStore
            const sourceRows = yield* refuse(
                variables.findByEnvironment(source.id)
            )
            const targetRows =
                targetId === null
                    ? []
                    : yield* refuse(variables.findByEnvironment(targetId))
            const links =
                yield* projects.findServiceEnvironmentLinksByProject(projectId)
            const sourceLinks = links.filter(
                (link) => link.environmentId === source.id
            )
            const targetLinks =
                targetId === null
                    ? []
                    : links.filter((link) => link.environmentId === targetId)

            const changes = cloneChanges({
                isNewTarget: input.target.mode === 'new',
                targetName,
                targetKind,
                copy,
                sourceRows,
                targetRows,
                sourceLinks,
                targetLinks,
            })

            if (copy.resources) {
                diagnostics.push({
                    path: 'copy.resources',
                    code: 'clone_resources_degraded',
                    message:
                        'Per-environment resources have no copy seam in the project tier (managed resources are runtime-owned); the environment, its service links and variables are cloned, resources are not.',
                    severity: 'warning',
                })
            }

            if (dryRun) {
                return {
                    sourceEnvironmentId: source.id,
                    targetEnvironmentId: targetId,
                    targetName,
                    dryRun,
                    changes,
                    diagnostics,
                } satisfies DeclarativeEnvironmentCloneResult
            }

            // Non-dry-run writes into a paused existing target refuse, like
            // apply/matrix writes (`environment_paused`).
            if (targetId !== null) {
                const target = yield* projects.findEnvironmentById(targetId)
                if (
                    target !== null &&
                    environmentPausedBlock(target) !== null
                ) {
                    return yield* Effect.fail(
                        new EnvironmentPaused({
                            environmentId: target.id,
                            name: target.name,
                        })
                    )
                }
            }

            if (targetId === null) {
                const projectService = yield* ProjectService
                const created = yield* projectService.cloneEnvironment(
                    projectId,
                    actor.userId,
                    source.id,
                    { name: targetName, kind: targetKind }
                )
                targetId = created.id
            }
            const resolvedTargetId = targetId

            if (copy.services) {
                for (const link of sourceLinks) {
                    yield* refuse(
                        projects.upsertServiceEnvironmentLink({
                            serviceId: link.serviceId,
                            environmentId: resolvedTargetId,
                            isEnabled: link.isEnabled,
                            overrides: (link.overrides ?? null) as Record<
                                string,
                                unknown
                            > | null,
                        })
                    )
                }
            }

            if (copy.variables) {
                yield* copyVariables(
                    variables,
                    resolvedTargetId,
                    actor.userId,
                    sourceRows,
                    copy.services
                )
            }

            return {
                sourceEnvironmentId: source.id,
                targetEnvironmentId: resolvedTargetId,
                targetName,
                dryRun,
                changes,
                diagnostics,
            } satisfies DeclarativeEnvironmentCloneResult
        })
    }

    /**
     * Pause/resume: `environments.isActive = !paused`, through the project
     * env repository directly (the declarative screen is manifest-tier, so
     * the file-managed UI lock that `ProjectService.updateEnvironment`
     * enforces must not make pause impossible). `confirm: true` is enforced
     * by the contract and re-asserted here. Nothing is deleted.
     */
    pause(
        projectId: string,
        _actor: Actor,
        environmentId: string,
        input: DeclarativeEnvironmentPauseInput
    ) {
        return Effect.gen({ self: this }, function* () {
            if (input.confirm !== true) {
                return yield* Effect.fail(
                    new ProjectInvalid({
                        reason: 'Pausing or resuming an environment requires confirm: true.',
                    })
                )
            }
            const projects = yield* ProjectStore
            const environment =
                yield* projects.findEnvironmentById(environmentId)
            if (environment === null || environment.projectId !== projectId) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            const updated = yield* projects.updateEnvironment(environmentId, {
                isActive: !input.paused,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new ResourceNotFound({
                        entity: 'Environment',
                        id: environmentId,
                    })
                )
            }
            return {
                environmentId: updated.id,
                name: updated.name,
                paused: !updated.isActive,
            } satisfies DeclarativeEnvironmentPauseResult
        })
    }
}

type CloneLinkFacts = {
    readonly serviceId: string
    readonly serviceName: string
    readonly isEnabled: boolean
    readonly overrides: unknown
}

function variableName(
    row: EnvironmentVariableRecord,
    serviceNameById: ReadonlyMap<string, string>
): string {
    if (row.serviceId === null) return row.key
    return `${serviceNameById.get(row.serviceId) ?? row.serviceId}:${row.key}`
}

function variableFields(row: EnvironmentVariableRecord): string[] {
    return [
        'key',
        'isSecret',
        'description',
        ...(row.isDynamic ? ['template'] : []),
        row.isSecret ? 'valueHash' : 'value',
    ]
}

/** The rows a clone copies: environment-layer always; service-scoped only with services. */
function copiedRows(
    sourceRows: readonly EnvironmentVariableRecord[],
    includeServiceScoped: boolean
): EnvironmentVariableRecord[] {
    return sourceRows.filter(
        (row) => row.serviceId === null || includeServiceScoped
    )
}

function cloneChanges(input: {
    isNewTarget: boolean
    targetName: string
    targetKind: string
    copy: { services: boolean; variables: boolean; resources: boolean }
    sourceRows: readonly EnvironmentVariableRecord[]
    targetRows: readonly EnvironmentVariableRecord[]
    sourceLinks: readonly CloneLinkFacts[]
    targetLinks: readonly CloneLinkFacts[]
}): DeclarativeEnvironmentCloneChange[] {
    const changes: DeclarativeEnvironmentCloneChange[] = [
        input.isNewTarget
            ? {
                  entity: 'environment',
                  name: input.targetName,
                  action: 'create',
                  // The field names ProjectService.cloneEnvironment copies.
                  fields: [
                      'name',
                      'kind',
                      'type',
                      'rules',
                      'trigger',
                      'description',
                      'domainConfig',
                      'deploymentConfig',
                  ],
              }
            : {
                  entity: 'environment',
                  name: input.targetName,
                  action: 'no-op',
                  fields: [],
              },
    ]

    const serviceNameById = new Map<string, string>()
    for (const link of [...input.sourceLinks, ...input.targetLinks]) {
        serviceNameById.set(link.serviceId, link.serviceName)
    }

    if (input.copy.variables) {
        for (const row of copiedRows(input.sourceRows, input.copy.services)) {
            const existing = input.targetRows.find(
                (candidate) =>
                    candidate.key === row.key &&
                    candidate.serviceId === row.serviceId
            )
            const name = variableName(row, serviceNameById)
            if (existing === undefined) {
                changes.push({
                    entity: 'variable',
                    name,
                    action: 'create',
                    fields: variableFields(row),
                })
            } else if (
                existing.isSecret === row.isSecret &&
                hashSecretValue(existing.value) === hashSecretValue(row.value)
            ) {
                changes.push({
                    entity: 'variable',
                    name,
                    action: 'no-op',
                    fields: [],
                })
            } else {
                changes.push({
                    entity: 'variable',
                    name,
                    action: 'update',
                    fields: variableFields(row),
                })
            }
        }
    }

    if (input.copy.services) {
        for (const link of input.sourceLinks) {
            const exists = input.targetLinks.some(
                (candidate) => candidate.serviceId === link.serviceId
            )
            changes.push({
                entity: 'service-link',
                name: link.serviceName,
                action: exists ? 'no-op' : 'create',
                fields: exists
                    ? []
                    : [
                          'serviceId',
                          'isEnabled',
                          ...(link.overrides ? ['overrides'] : []),
                      ],
            })
        }
    }

    return changes
}

/**
 * Copy variable rows into the target through the sealed store: values are
 * decrypted by the codec on read and re-encrypted on write, in memory only.
 * Service-scoped rows keep their service (same project) and copy only when
 * services are being cloned too.
 */
function copyVariables(
    variables: EnvironmentVariableStoreShape,
    targetEnvironmentId: string,
    actorId: string,
    sourceRows: readonly EnvironmentVariableRecord[],
    includeServiceScoped: boolean
) {
    return Effect.gen(function* () {
        const rows = copiedRows(sourceRows, includeServiceScoped)
        for (const row of rows) {
            const targetRows = yield* refuse(
                variables.findByScope(targetEnvironmentId, row.serviceId)
            )
            const existing = targetRows.find(
                (candidate) => candidate.key === row.key
            )
            if (existing !== undefined) {
                const updated = yield* refuse(
                    variables.update(targetEnvironmentId, existing.id, {
                        value: row.value,
                        isSecret: row.isSecret,
                        description: row.description,
                        isDynamic: row.isDynamic,
                        template: row.template,
                    })
                )
                if (updated === null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Variable "${row.key}" could not be copied into the target environment; the clone may be partially filled.`,
                        })
                    )
                }
            } else {
                const created = yield* refuse(
                    variables.create(
                        targetEnvironmentId,
                        {
                            key: row.key,
                            value: row.value,
                            isSecret: row.isSecret,
                            description: row.description,
                            isDynamic: row.isDynamic,
                            template: row.template,
                            previewValue: row.previewValue,
                            isPreview: row.isPreview,
                        },
                        actorId,
                        row.serviceId
                    )
                )
                if (created === null) {
                    return yield* Effect.fail(
                        new ProjectInvalid({
                            reason: `Variable "${row.key}" could not be copied into the target environment; the clone may be partially filled.`,
                        })
                    )
                }
            }
        }
    })
}

/** The service's public surface is exactly the implementation. */
export type DeclarativeEnvironmentServiceShape =
    DeclarativeEnvironmentServiceImpl

export class DeclarativeEnvironmentService extends Context.Service<
    DeclarativeEnvironmentService,
    DeclarativeEnvironmentServiceShape
>()('project/DeclarativeEnvironmentService') {
    static readonly live: DeclarativeEnvironmentServiceShape =
        new DeclarativeEnvironmentServiceImpl()
}
