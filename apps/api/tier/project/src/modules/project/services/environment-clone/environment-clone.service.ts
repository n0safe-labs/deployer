import { Context, Effect } from 'effect'

import type {
    EnvironmentCloneManifestInput,
    EnvironmentCloneManifestOutput,
    EnvironmentCloneSkipped,
} from '@deployer/project-contracts/modules/project/environments/clone-manifest'

import { recordConfigRevision } from '@/modules/config-history/record'

import {
    EnvironmentVariableStore,
    type EnvironmentVariableRecord,
} from '../../repositories/environment-variable.repository'
import {
    environmentSlug,
    ProjectStore,
} from '../../repositories/project.repository'
import { refuse } from '../../project-effects'
import { assertProjectAccess } from '../project-access'
import { ProjectService } from '../project/project.service'

import { EnvironmentCloneConflict } from './environment-clone.errors'
import { EnvironmentCloneSecretReferenceRepository } from './environment-clone-secret-reference.repository'

/**
 * Environment clone with include flags (E03-B) — the non-declarative path.
 *
 * Cloning copies only the selected parts into a NEW environment and answers
 * with a manifest: `copied` counts are real inserts (never a plan),
 * `skipped` names every deliberate omission with its reason, and a warning
 * per category covers each flag left off. Runtime metadata is never copied.
 * Variable values travel through the sealed store (decrypted on read,
 * re-sealed on write, in memory only) — the same seam the declarative clone
 * uses. Secret references never carry a value from another source: a copied
 * binding points at the NEW copied variable.
 *
 * Refusals are typed and happen BEFORE any write: a missing source
 * (`environment_clone_source_missing`) or a taken target name/slug
 * (`environment_clone_name_taken`) creates nothing.
 */
export class EnvironmentCloneServiceImpl {
    cloneManifest(
        projectId: string,
        requesterId: string,
        sourceEnvironmentId: string,
        input: EnvironmentCloneManifestInput
    ) {
        return Effect.gen({ self: this }, function* () {
            yield* assertProjectAccess(projectId, requesterId, 'admin')

            const include = {
                variables: input.include?.variables ?? true,
                secretReferences: input.include?.secretReferences ?? true,
                services: input.include?.services ?? true,
                config: input.include?.config ?? true,
            }

            const projects = yield* ProjectStore
            const source =
                yield* projects.findEnvironmentById(sourceEnvironmentId)
            if (source?.projectId !== projectId) {
                return yield* Effect.fail(
                    new EnvironmentCloneConflict({
                        code: 'environment_clone_source_missing',
                        reason: `Source environment "${sourceEnvironmentId}" was not found in this project; nothing was cloned.`,
                    })
                )
            }

            const collision =
                yield* projects.findEnvironmentNameOrSlugInProject(
                    projectId,
                    input.name,
                    environmentSlug(input.name)
                )
            if (collision !== null) {
                return yield* Effect.fail(
                    new EnvironmentCloneConflict({
                        code: 'environment_clone_name_taken',
                        reason: `An environment named "${input.name}" (or with its slug) already exists in this project; choose a new name. Nothing was cloned.`,
                    })
                )
            }

            const warnings: string[] = []
            if (!include.config) {
                warnings.push(
                    'Configuration was not copied (include.config=false); the target starts from identity only.'
                )
            }
            if (!include.variables) {
                warnings.push(
                    'Variables were not copied (include.variables=false)'
                )
            }
            if (!include.secretReferences) {
                warnings.push(
                    'Secret references were not copied (include.secretReferences=false)'
                )
            }
            if (!include.services) {
                warnings.push(
                    'Services were not copied (include.services=false)'
                )
            }

            const skipped: EnvironmentCloneSkipped[] = []

            // ── Target row ──────────────────────────────────────────────────
            const projectService = yield* ProjectService
            const target = include.config
                ? yield* projectService.cloneEnvironment(
                      projectId,
                      requesterId,
                      source.id,
                      {
                          name: input.name,
                          ...(input.kind === undefined
                              ? {}
                              : { kind: input.kind }),
                      }
                  )
                : yield* projectService.createEnvironment(
                      projectId,
                      requesterId,
                      {
                          name: input.name,
                          kind: input.kind ?? source.kind,
                          description: source.description ?? undefined,
                      }
                  )

            const links =
                yield* projects.findServiceEnvironmentLinksByProject(projectId)
            const serviceNameById = new Map<string, string>()
            for (const link of links) {
                serviceNameById.set(link.serviceId, link.serviceName)
            }
            const sourceLinks = links.filter(
                (link) => link.environmentId === source.id
            )

            const variableName = (row: EnvironmentVariableRecord): string =>
                row.serviceId === null
                    ? row.key
                    : `${serviceNameById.get(row.serviceId) ?? row.serviceId}:${row.key}`

            // ── Variables ───────────────────────────────────────────────────
            const variables = yield* EnvironmentVariableStore
            const sourceRows: readonly EnvironmentVariableRecord[] =
                yield* refuse(variables.findByEnvironment(source.id))
            const sourceRowById = new Map(
                sourceRows.map((row) => [row.id, row])
            )
            const targetVarBySourceId = new Map<string, string>()
            if (include.variables) {
                const targetRows = yield* refuse(
                    variables.findByEnvironment(target.id)
                )
                const taken = new Set(
                    targetRows.map((row) => `${row.serviceId ?? ''}:${row.key}`)
                )
                for (const row of sourceRows) {
                    if (row.serviceId !== null && !include.services) {
                        skipped.push({
                            kind: 'variable',
                            name: variableName(row),
                            reason: 'service-scoped variable was not copied because include.services=false',
                        })
                        continue
                    }
                    const scopeKey = `${row.serviceId ?? ''}:${row.key}`
                    if (taken.has(scopeKey)) {
                        skipped.push({
                            kind: 'variable',
                            name: variableName(row),
                            reason: 'a variable with this key already exists in the target environment',
                        })
                        continue
                    }
                    const created = yield* refuse(
                        variables.create(
                            target.id,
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
                            requesterId,
                            row.serviceId
                        )
                    ).pipe(Effect.result)
                    if (
                        created._tag === 'Failure' ||
                        created.success === null
                    ) {
                        skipped.push({
                            kind: 'variable',
                            name: variableName(row),
                            reason: 'the variable could not be created in the target environment',
                        })
                        continue
                    }
                    taken.add(scopeKey)
                    targetVarBySourceId.set(row.id, created.success.id)
                }
            } else {
                for (const row of sourceRows) {
                    skipped.push({
                        kind: 'variable',
                        name: variableName(row),
                        reason: 'include.variables=false',
                    })
                }
            }
            const copiedVariables = targetVarBySourceId.size

            // ── Secret references (by reference, never by value) ───────────
            const secretRefs = yield* EnvironmentCloneSecretReferenceRepository
            const sourceBindings = yield* secretRefs.listByEnvironment(
                source.id
            )
            let copiedSecretReferences = 0
            if (include.secretReferences) {
                const projectBindings =
                    yield* secretRefs.listByProject(projectId)
                const takenNames = new Set(
                    projectBindings.map((binding) => binding.name)
                )
                for (const binding of sourceBindings) {
                    const targetVariableId = targetVarBySourceId.get(
                        binding.variableId
                    )
                    if (targetVariableId === undefined) {
                        skipped.push({
                            kind: 'secretReference',
                            name: binding.name,
                            reason: !include.variables
                                ? 'the referenced variable was not copied (include.variables=false)'
                                : sourceRowById.has(binding.variableId)
                                  ? 'the referenced variable was not copied into the target environment'
                                  : 'the source binding is dangling (its variable no longer exists)',
                        })
                        continue
                    }
                    if (takenNames.has(binding.name)) {
                        skipped.push({
                            kind: 'secretReference',
                            name: binding.name,
                            reason: 'a secret reference with this name already exists in the project',
                        })
                        continue
                    }
                    const created = yield* refuse(
                        secretRefs.create({
                            projectId,
                            environmentId: target.id,
                            variableId: targetVariableId,
                            name: binding.name,
                            description: binding.description,
                            createdBy: requesterId,
                        })
                    ).pipe(Effect.result)
                    if (
                        created._tag === 'Failure' ||
                        created.success === null
                    ) {
                        skipped.push({
                            kind: 'secretReference',
                            name: binding.name,
                            reason: 'the secret reference could not be created in the target environment',
                        })
                        continue
                    }
                    takenNames.add(binding.name)
                    copiedSecretReferences += 1
                }
            } else {
                for (const binding of sourceBindings) {
                    skipped.push({
                        kind: 'secretReference',
                        name: binding.name,
                        reason: 'include.secretReferences=false',
                    })
                }
            }

            // ── Services (service↔environment links) ───────────────────────
            let copiedServices = 0
            if (include.services) {
                const targetServiceIds = new Set(
                    links
                        .filter((link) => link.environmentId === target.id)
                        .map((link) => link.serviceId)
                )
                for (const link of sourceLinks) {
                    const serviceName =
                        serviceNameById.get(link.serviceId) ?? link.serviceId
                    if (targetServiceIds.has(link.serviceId)) {
                        skipped.push({
                            kind: 'service',
                            name: serviceName,
                            reason: 'the service is already linked to the target environment',
                        })
                        continue
                    }
                    const serviceProject = yield* projects.findServiceProjectId(
                        link.serviceId
                    )
                    if (serviceProject !== projectId) {
                        skipped.push({
                            kind: 'service',
                            name: serviceName,
                            reason: 'the service no longer exists in this project',
                        })
                        continue
                    }
                    const upserted = yield* projects
                        .upsertServiceEnvironmentLink({
                            serviceId: link.serviceId,
                            environmentId: target.id,
                            isEnabled: link.isEnabled,
                            overrides: link.overrides ?? null,
                        })
                        .pipe(Effect.result)
                    if (upserted._tag === 'Failure') {
                        skipped.push({
                            kind: 'service',
                            name: serviceName,
                            reason: 'the service link could not be created in the target environment',
                        })
                        continue
                    }
                    targetServiceIds.add(link.serviceId)
                    copiedServices += 1
                }
            } else {
                for (const link of sourceLinks) {
                    skipped.push({
                        kind: 'service',
                        name:
                            serviceNameById.get(link.serviceId) ??
                            link.serviceId,
                        reason: 'include.services=false',
                    })
                }
            }

            yield* recordConfigRevision('environment', target.id, requesterId)

            return {
                environment: target,
                copied: {
                    config: include.config,
                    variables: copiedVariables,
                    secretReferences: copiedSecretReferences,
                    services: copiedServices,
                },
                skipped,
                warnings,
            } satisfies EnvironmentCloneManifestOutput
        })
    }
}

/** The service's public surface is exactly the implementation. */
export type EnvironmentCloneServiceShape = EnvironmentCloneServiceImpl

export class EnvironmentCloneService extends Context.Service<
    EnvironmentCloneService,
    EnvironmentCloneServiceShape
>()('project/EnvironmentCloneService') {
    static readonly live: EnvironmentCloneServiceShape =
        new EnvironmentCloneServiceImpl()
}
