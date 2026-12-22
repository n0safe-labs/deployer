import { Context, Effect } from 'effect'

import type {
    projectChangeRoleInputSchema,
    projectDomainAddInputSchema,
    projectEnvironmentCreateInputSchema,
    projectEnvironmentUpdateInputSchema,
    projectInviteInputSchema,
    projectInvitationCreateInputSchema,
    projectOwnershipOfferInputSchema,
    projectCreateInputSchema,
    projectResourceConfigUpdateInputSchema,
    projectServiceCreateInputSchema,
    projectServiceDomainAttachInputSchema,
    projectServiceUpdateInputSchema,
    projectUpdateInputSchema,
    projectVariableCreateInputSchema,
    projectVariableRotateInputSchema,
    projectVariableUpdateInputSchema,
} from '@deployer/bff-contracts'
import { runtimeImpactContract } from '@deployer/runtime-contracts'

import type { ProjectClient } from '@/clients/project/project.client'
import { ServiceClients } from '@/clients/service-clients'
import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import {
    ProjectServiceNotFoundError,
    ProjectServiceSourceError,
    ProjectVariableScopeError,
} from '../projects.errors'
import { buildServiceCreate, hasServiceSource } from '../projects.mappers'

import type z from 'zod/v4'

type In<T extends z.ZodType> = z.output<T>

const ACK = { ok: true, message: null } as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Every Projects mutation.
 *
 * The owning service validates and enforces (the caller's credentials travel with
 * each call); this class forwards, reshapes the answer and holds no business rule.
 * The one rule it states is about its OWN input: a service source must carry the
 * field that source needs.
 */
class ProjectsWriteServiceImpl {
    createProject(input: In<typeof projectCreateInputSchema>) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const created = yield* projects.effect.project.create({
                name: input.name,
                description: input.description ?? null,
                baseDomain: input.baseDomain ?? null,
            })
            return { id: created.body.id, name: created.body.name }
        })
    }

    serviceSettings(serviceId: string, environmentKind?: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.service.settings.read({
                params: { serviceId },
                query: {
                    ...(environmentKind === undefined
                        ? {}
                        : { environmentKind }),
                },
            })
        })
    }

    patchServiceSettings(
        serviceId: string,
        input: {
            set: Record<string, unknown>
            unset: string[]
            environmentKind?: string
            expectedEtag?: string
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.service.settings.patch({
                params: { serviceId },
                body: {
                    set: input.set,
                    unset: input.unset,
                    ...(input.environmentKind === undefined
                        ? {}
                        : { environmentKind: input.environmentKind }),
                    ...(input.expectedEtag === undefined
                        ? {}
                        : { expectedEtag: input.expectedEtag }),
                },
            })
        })
    }

    /**
     * One report from TWO owners: the project tier decides what is blocked (registry
     * validation, group enforcement, etag) and the runtime resolves the real deployment
     * request for the workload diff. The runtime's items replace the project's when it can
     * answer; if it cannot (no repository URL, engine down), the project items stay and the
     * report says why.
     */
    previewServiceSettings(
        serviceId: string,
        input: {
            set: Record<string, unknown>
            unset: string[]
            environmentKind?: string
        }
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const report = yield* projects.effect.service.settings.impact({
                params: { id: serviceId },
                body: {
                    set: input.set,
                    unset: input.unset,
                    ...(input.environmentKind === undefined
                        ? {}
                        : { environmentKind: input.environmentKind }),
                },
            })

            const clients = yield* ServiceClients
            const runtime = clients.effectFor('runtime', runtimeImpactContract)
            const workload = yield* runtime
                .settingsImpact({
                    serviceId,
                    set: input.set,
                    unset: input.unset,
                })
                .pipe(
                    Effect.map((answer) => {
                        const notice: string | null = null
                        return { items: answer.items, notice }
                    }),
                    Effect.catch((error) =>
                        Effect.succeed({
                            items: report.items,
                            notice: `The runtime could not resolve the workload: ${String(error)}`,
                        })
                    )
                )

            return {
                ...report,
                items:
                    workload.items.length > 0 ? workload.items : report.items,
                notices:
                    workload.notice === null
                        ? report.notices
                        : [...report.notices, workload.notice],
            }
        })
    }

    explainServiceSetting(
        serviceId: string,
        key: string,
        environmentKind?: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.service.settings.explain({
                params: { serviceId },
                query: {
                    key,
                    ...(environmentKind === undefined
                        ? {}
                        : { environmentKind }),
                },
            })
        })
    }

    /** Save the project's service quota and resource defaults; the owner validates. */
    updateResourceConfig(
        projectId: string,
        input: In<typeof projectResourceConfigUpdateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.updateResourceConfig({
                params: { id: projectId },
                body: input,
            })
        })
    }

    updateProject(
        projectId: string,
        input: In<typeof projectUpdateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.update({
                id: projectId,
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.description === undefined
                    ? {}
                    : { description: input.description }),
                ...(input.baseDomain === undefined
                    ? {}
                    : { baseDomain: input.baseDomain }),
                // A timestamp archives and null restores; the service stamps the time itthis.
                ...(input.archived === undefined
                    ? {}
                    : {
                          archivedAt: input.archived
                              ? new Date().toISOString()
                              : null,
                      }),
            })
            return ACK
        })
    }

    removeProject(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.delete({ params: { id: projectId } })
            return ACK
        })
    }

    inviteMember(
        projectId: string,
        input: In<typeof projectInviteInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.inviteCollaborator({
                params: { id: projectId },
                body: { email: input.email, role: input.role },
            })
            return ACK
        })
    }

    changeMemberRole(
        projectId: string,
        userId: string,
        input: In<typeof projectChangeRoleInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.updateCollaborator({
                params: { id: projectId, userId },
                body: { role: input.role },
            })
            return ACK
        })
    }

    removeMember(projectId: string, userId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.removeCollaborator({
                params: { id: projectId, userId },
            })
            return ACK
        })
    }

    transfer(projectId: string, userId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.transferOwnership({
                params: { id: projectId },
                body: { userId },
            })
            return ACK
        })
    }

    // ── E02 lifecycle: invitations, ownership offers, archive/restore ──────
    // Each forwards the caller's credentials and returns the owner's answer
    // untouched; the project service decides who may do any of these.

    createInvitation(
        projectId: string,
        input: In<typeof projectInvitationCreateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.inviteCollaborator({
                params: { id: projectId },
                body: { email: input.email, role: input.role },
            })
        })
    }

    listInvitations(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.listInvitations({
                params: { id: projectId },
            })
        })
    }

    revokeInvitation(projectId: string, invitationId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.revokeInvitation({
                params: { id: projectId, invitationId },
            })
        })
    }

    previewInvitation(token: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.previewInvitation({
                params: { token },
            })
        })
    }

    acceptInvitation(token: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.acceptInvitation({
                params: { token },
            })
        })
    }

    previewTransfer(projectId: string, userId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.transferPreview({
                params: { id: projectId },
                query: { userId },
            })
        })
    }

    createTransferOffer(
        projectId: string,
        input: In<typeof projectOwnershipOfferInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.transferOwnership({
                params: { id: projectId },
                body: {
                    userId: input.userId,
                    ...(input.note === undefined ? {} : { note: input.note }),
                },
            })
        })
    }

    getTransferOffer(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.getTransferOffer({
                params: { id: projectId },
            })
        })
    }

    acceptTransfer(transferId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.acceptTransfer({
                params: { transferId },
            })
        })
    }

    declineTransfer(transferId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.declineTransfer({
                params: { transferId },
            })
        })
    }

    cancelTransfer(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.cancelTransfer({
                params: { id: projectId },
            })
        })
    }

    archiveProject(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.archiveProject({
                params: { id: projectId },
            })
        })
    }

    restoreProject(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            return yield* projects.effect.project.restoreProject({
                params: { id: projectId },
            })
        })
    }

    createEnvironment(
        projectId: string,
        input: In<typeof projectEnvironmentCreateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.createEnvironment({
                params: { id: projectId },
                body: {
                    name: input.name,
                    kind: input.kind,
                    ...(input.description === undefined
                        ? {}
                        : { description: input.description }),
                    ...(input.requireApproval === undefined
                        ? {}
                        : { requireApproval: input.requireApproval }),
                },
            })
            return ACK
        })
    }

    updateEnvironment(
        projectId: string,
        environmentId: string,
        input: In<typeof projectEnvironmentUpdateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.updateEnvironment({
                params: { id: projectId, environmentId },
                body: {
                    ...(input.active === undefined
                        ? {}
                        : { isActive: input.active }),
                    ...(input.requireApproval === undefined
                        ? {}
                        : { requireApproval: input.requireApproval }),
                },
            })
            return ACK
        })
    }

    removeEnvironment(projectId: string, environmentId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.deleteEnvironment({
                params: { id: projectId, environmentId },
            })
            return ACK
        })
    }

    createVariable(
        projectId: string,
        environmentId: string,
        input: In<typeof projectVariableCreateInputSchema>,
        serviceId: string | null = null
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.createEnvironmentVariable({
                params: { id: projectId, environmentId },
                body: {
                    key: input.key,
                    value: input.value,
                    isSecret: input.isSecret,
                    ...(serviceId === null ? {} : { serviceId }),
                    ...(input.description === undefined ||
                    input.description === ''
                        ? {}
                        : { description: input.description }),
                    isDynamic: input.isDynamic,
                    ...(input.template === undefined
                        ? {}
                        : { template: input.template }),
                },
            })
            return ACK
        })
    }

    updateVariable(
        projectId: string,
        environmentId: string,
        variableId: string,
        input: In<typeof projectVariableUpdateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.updateEnvironmentVariable({
                params: { id: projectId, environmentId, variableId },
                body: {
                    ...(input.key === undefined ? {} : { key: input.key }),
                    ...(input.value === undefined
                        ? {}
                        : { value: input.value }),
                    ...(input.isSecret === undefined
                        ? {}
                        : { isSecret: input.isSecret }),
                    ...(input.description === undefined
                        ? {}
                        : { description: input.description }),
                    // `template: null` is the "clear it" signal, so only an
                    // absent field is skipped.
                    ...(input.isDynamic === undefined
                        ? {}
                        : { isDynamic: input.isDynamic }),
                    ...(input.template === undefined
                        ? {}
                        : { template: input.template }),
                },
            })
            return ACK
        })
    }

    removeVariable(
        projectId: string,
        environmentId: string,
        variableId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.project.deleteEnvironmentVariable({
                params: { id: projectId, environmentId, variableId },
            })
            return ACK
        })
    }

    /** The project behind a service, or the typed not-found the screens already render. */
    private serviceProject(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            return service.projectId
        })
    }

    serviceVariableCreate(
        serviceId: string,
        environmentId: string,
        input: In<typeof projectVariableCreateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.serviceProject(serviceId)
            // The service tab ALWAYS writes a service-scoped row. That is what
            // stops a value entered here from reaching every sibling service.
            return yield* this.createVariable(
                projectId,
                environmentId,
                input,
                serviceId
            )
        })
    }

    serviceVariableUpdate(
        serviceId: string,
        environmentId: string,
        variableId: string,
        input: In<typeof projectVariableUpdateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.serviceProject(serviceId)
            const projects = yield* ProjectReadsPort
            const list =
                yield* projects.effect.project.listEnvironmentVariables({
                    params: { id: projectId, environmentId },
                })
            const row = list.variables.find(
                (variable) => variable.id === variableId
            )
            if (row?.serviceId !== serviceId) {
                return yield* new ProjectVariableScopeError({ variableId })
            }
            return yield* this.updateVariable(
                projectId,
                environmentId,
                variableId,
                input
            )
        })
    }

    serviceVariableRemove(
        serviceId: string,
        environmentId: string,
        variableId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.serviceProject(serviceId)
            const projects = yield* ProjectReadsPort
            const list =
                yield* projects.effect.project.listEnvironmentVariables({
                    params: { id: projectId, environmentId },
                })
            const row = list.variables.find(
                (variable) => variable.id === variableId
            )
            if (row?.serviceId !== serviceId) {
                return yield* new ProjectVariableScopeError({ variableId })
            }
            return yield* this.removeVariable(
                projectId,
                environmentId,
                variableId
            )
        })
    }

    /**
     * Rotate a service secret. Scope is proven the same way an update is: the
     * row must belong to THIS service, so a guessed variable id cannot rotate a
     * sibling's credential through this route.
     */
    serviceVariableRotate(
        serviceId: string,
        environmentId: string,
        variableId: string,
        input: In<typeof projectVariableRotateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projectId = yield* this.serviceProject(serviceId)
            const projects = yield* ProjectReadsPort
            const list =
                yield* projects.effect.project.listEnvironmentVariables({
                    params: { id: projectId, environmentId },
                })
            const row = list.variables.find(
                (variable) => variable.id === variableId
            )
            if (row?.serviceId !== serviceId) {
                return yield* new ProjectVariableScopeError({ variableId })
            }
            yield* projects.effect.project.rotateEnvironmentVariable({
                params: { id: projectId, environmentId, variableId },
                body: input,
            })
            return ACK
        })
    }

    createService(
        projectId: string,
        input: In<typeof projectServiceCreateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            // H07: a persisted draft may be saved before a source is ready;
            // the project owner validates config and publish refuses an empty source.
            if (input.draft === undefined && !hasServiceSource(input)) {
                return yield* new ProjectServiceSourceError({
                    source: input.source,
                })
            }
            const created = yield* projects.effect.service.crud.create(
                buildServiceCreate(projectId, input)
            )
            return { id: created.body.id, name: created.body.name }
        })
    }

    updateService(
        serviceId: string,
        input: In<typeof projectServiceUpdateInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const reads = yield* ScreenReadService
            // The two configs are JSON: a PATCH must be merged with what is stored, or a field the
            // screen did not send would be wiped. The owner validates the merged object.
            const touchesConfiguration =
                input.providerConfig !== undefined ||
                input.builderConfig !== undefined ||
                input.deploymentStrategy !== undefined ||
                input.builder !== undefined ||
                input.buildCommand !== undefined ||
                input.outputDir !== undefined ||
                input.indexFile !== undefined ||
                input.errorPage !== undefined ||
                input.buildImage !== undefined ||
                input.spaFallback !== undefined ||
                input.trailingSlash !== undefined ||
                input.cleanUrls !== undefined ||
                input.cacheControl !== undefined
            const current = touchesConfiguration
                ? yield* reads.findService(serviceId)
                : null
            type UpdateBody = Parameters<
                ProjectClient['effect']['service']['crud']['update']
            >[0]
            // The merged object is the stored config plus the patch; the owner validates it.
            const merged = (
                stored: unknown,
                patch: Record<string, unknown> | undefined
            ): Record<string, unknown> | undefined =>
                patch === undefined
                    ? undefined
                    : {
                          ...(isRecord(stored) ? stored : {}),
                          ...patch,
                      }
            // A rollout strategy is saved as service configuration (the resolver
            // applies the environment's override at deploy time, so one row can
            // still behave differently per environment).
            const strategyConfig =
                input.deploymentStrategy === undefined
                    ? undefined
                    : input.deploymentStrategy === null
                      ? { strategy: 'rolling' }
                      : {
                            strategy: input.deploymentStrategy.mode,
                            ...(input.deploymentStrategy
                                .progressDeadlineSeconds === undefined &&
                            input.deploymentStrategy.drainSeconds ===
                                undefined &&
                            input.deploymentStrategy.canaryPauseSeconds ===
                                undefined &&
                            input.deploymentStrategy.canaryWeight ===
                                undefined &&
                            input.deploymentStrategy.maxUnavailable ===
                                undefined &&
                            input.deploymentStrategy.maxSurge === undefined
                                ? {}
                                : {
                                      strategyOptions: {
                                          ...(input.deploymentStrategy
                                              .progressDeadlineSeconds ===
                                          undefined
                                              ? {}
                                              : {
                                                    progressDeadlineSeconds:
                                                        input.deploymentStrategy
                                                            .progressDeadlineSeconds,
                                                }),
                                          ...(input.deploymentStrategy
                                              .drainSeconds === undefined
                                              ? {}
                                              : {
                                                    drainSeconds:
                                                        input.deploymentStrategy
                                                            .drainSeconds,
                                                }),
                                          ...(input.deploymentStrategy
                                              .canaryPauseSeconds === undefined
                                              ? {}
                                              : {
                                                    canaryPauseSeconds:
                                                        input.deploymentStrategy
                                                            .canaryPauseSeconds,
                                                }),
                                          ...(input.deploymentStrategy
                                              .canaryWeight === undefined
                                              ? {}
                                              : {
                                                    canaryWeight:
                                                        input.deploymentStrategy
                                                            .canaryWeight,
                                                }),
                                          ...(input.deploymentStrategy
                                              .maxUnavailable === undefined
                                              ? {}
                                              : {
                                                    maxUnavailable:
                                                        input.deploymentStrategy
                                                            .maxUnavailable,
                                                }),
                                          ...(input.deploymentStrategy
                                              .maxSurge === undefined
                                              ? {}
                                              : {
                                                    maxSurge:
                                                        input.deploymentStrategy
                                                            .maxSurge,
                                                }),
                                      },
                                  }),
                            ...(input.deploymentStrategy.perEnvironment ===
                            undefined
                                ? {}
                                : {
                                      environmentStrategies:
                                          input.deploymentStrategy
                                              .perEnvironment,
                                  }),
                        }
            const builderFieldPatch: Record<string, unknown> =
                input.builder === undefined
                    ? {}
                    : input.builder === 'static'
                      ? {}
                      : {
                            ...(input.builder === 'dockerfile'
                                ? { dockerfilePath: 'Dockerfile' }
                                : {}),
                        }
            const staticFieldPatch: Record<string, unknown> = {
                ...(input.buildCommand === undefined ||
                input.buildCommand === null
                    ? {}
                    : { buildCommand: input.buildCommand }),
                ...(input.outputDir === undefined || input.outputDir === null
                    ? {}
                    : { outputDir: input.outputDir }),
                ...(input.indexFile === undefined || input.indexFile === null
                    ? {}
                    : { indexFile: input.indexFile }),
                ...(input.errorPage === undefined || input.errorPage === null
                    ? {}
                    : { errorPage: input.errorPage }),
                ...(input.buildImage === undefined || input.buildImage === null
                    ? {}
                    : { buildImage: input.buildImage }),
                ...(input.spaFallback === undefined ||
                input.spaFallback === null
                    ? {}
                    : { spaFallback: input.spaFallback }),
                ...(input.trailingSlash === undefined ||
                input.trailingSlash === null
                    ? {}
                    : { trailingSlash: input.trailingSlash }),
                ...(input.cleanUrls === undefined || input.cleanUrls === null
                    ? {}
                    : { cleanUrls: input.cleanUrls }),
                ...(input.cacheControl === undefined ||
                input.cacheControl === null
                    ? {}
                    : { cacheControl: input.cacheControl }),
            }
            const composeFieldPatch: Record<string, unknown> = {
                ...(input.composeFile === undefined ||
                input.composeFile === null
                    ? {}
                    : { composeFile: input.composeFile }),
                ...(input.composeProfiles === undefined ||
                input.composeProfiles === null
                    ? {}
                    : { profiles: [...input.composeProfiles] }),
            }
            const providerPatch =
                input.builder === 'dockerfile'
                    ? { ...builderFieldPatch, ...(input.providerConfig ?? {}) }
                    : input.providerConfig
            const providerConfig = merged(
                current?.providerConfig,
                providerPatch
            ) as UpdateBody['providerConfig']
            const builderSwitch = input.builder !== undefined
            // Switching builders starts from a fresh config for the target
            // runner: a manual key left behind (buildArgs, composeFile, …) is
            // rejected by the target schema.
            const builderDefaults: Record<string, unknown> = builderSwitch
                ? {
                      ...(strategyConfig ?? { strategy: 'rolling' }),
                      networkMode: 'bridge',
                      gracefulShutdownSeconds: 30,
                      ...(input.builder === 'static' ||
                      input.builder === 'auto' ||
                      input.builder === 'dockerfile'
                          ? {
                                args: [],
                                ports: [],
                                volumeMounts: [],
                                secretRefs: [],
                            }
                          : {}),
                      ...(input.builder === 'compose'
                          ? {
                                profiles: [],
                                environment: {},
                                declaredServices: [],
                            }
                          : {}),
                      ...(input.builder === 'nixpacks' ||
                      input.builder === 'railpack' ||
                      input.builder === 'buildpack'
                          ? { builder: input.builder }
                          : {}),
                  }
                : {}
            const builderPatch = {
                ...(input.builderConfig ?? {}),
                ...(strategyConfig ?? {}),
                ...staticFieldPatch,
                ...composeFieldPatch,
            }
            const hasBuilderPatch =
                builderSwitch ||
                input.builderConfig !== undefined ||
                strategyConfig !== undefined ||
                Object.keys(staticFieldPatch).length > 0 ||
                Object.keys(composeFieldPatch).length > 0
            // A PATCH that touches none of the builder config leaves it absent,
            // so the owner keeps the stored object instead of replacing it with {}.
            const builderConfig = hasBuilderPatch
                ? (merged(
                      builderSwitch ? builderDefaults : current?.builderConfig,
                      builderPatch
                  ) as UpdateBody['builderConfig'])
                : undefined
            // A `null` clears a field; a shallow JSON merge cannot delete a key,
            // so remove it from the merged object explicitly.
            if (builderConfig !== undefined && isRecord(builderConfig)) {
                for (const key of [
                    'buildCommand',
                    'outputDir',
                    'indexFile',
                    'errorPage',
                    'buildImage',
                    'spaFallback',
                    'trailingSlash',
                    'cleanUrls',
                    'cacheControl',
                    'composeFile',
                ] as const) {
                    if (input[key] === null)
                        Reflect.deleteProperty(builderConfig, key)
                }
                if (input.composeProfiles === null) {
                    Reflect.deleteProperty(builderConfig, 'profiles')
                }
            }
            yield* projects.effect.service.crud.update({
                id: serviceId,
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.description === undefined
                    ? {}
                    : { description: input.description }),
                ...(input.port === undefined ? {} : { port: input.port }),
                ...(input.healthCheckPath === undefined
                    ? {}
                    : { healthCheckPath: input.healthCheckPath }),
                ...(input.active === undefined
                    ? {}
                    : { isActive: input.active }),
                ...(providerConfig === undefined ? {} : { providerConfig }),
                ...(builderConfig === undefined ? {} : { builderConfig }),
                ...(input.replicas === undefined
                    ? {}
                    : { replicas: input.replicas }),
                ...(input.resourceLimits === undefined
                    ? {}
                    : { resourceLimits: input.resourceLimits }),
                ...(input.restartPolicy === undefined
                    ? {}
                    : { restartPolicy: input.restartPolicy }),
                ...(input.healthCheckInterval === undefined
                    ? {}
                    : { healthCheckInterval: input.healthCheckInterval }),
                ...(input.healthCheckTimeout === undefined
                    ? {}
                    : { healthCheckTimeout: input.healthCheckTimeout }),
                ...(input.healthCheckRetries === undefined
                    ? {}
                    : { healthCheckRetries: input.healthCheckRetries }),
                ...(input.healthCheckMethod === undefined
                    ? {}
                    : { healthCheckMethod: input.healthCheckMethod }),
                ...(input.healthCheckScheme === undefined
                    ? {}
                    : { healthCheckScheme: input.healthCheckScheme }),
                ...(input.healthCheckPort === undefined
                    ? {}
                    : { healthCheckPort: input.healthCheckPort }),
                ...(input.healthCheckStartPeriod === undefined
                    ? {}
                    : { healthCheckStartPeriod: input.healthCheckStartPeriod }),
                ...(input.healthCheckExpectedStatus === undefined
                    ? {}
                    : {
                          healthCheckExpectedStatus:
                              input.healthCheckExpectedStatus,
                      }),
                ...(input.healthCheckCommand === undefined
                    ? {}
                    : { healthCheckCommand: input.healthCheckCommand }),
                ...(input.sidecars === undefined
                    ? {}
                    : { sidecars: input.sidecars }),
                ...(input.configFiles === undefined
                    ? {}
                    : { configFiles: input.configFiles }),
                ...(input.patches === undefined
                    ? {}
                    : { patches: input.patches }),
                ...(input.processes === undefined
                    ? {}
                    : { processes: input.processes }),
                ...(input.portMappings === undefined
                    ? {}
                    : { portMappings: input.portMappings }),
                ...(input.builder === undefined
                    ? {}
                    : {
                          builderId:
                              input.builder === 'static'
                                  ? 'static'
                                  : input.builder === 'compose'
                                    ? 'compose'
                                    : 'manual',
                      }),
            })
            return ACK
        })
    }

    removeService(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.service.crud.delete({
                params: { id: serviceId },
            })
            return ACK
        })
    }

    addDomain(
        projectId: string,
        input: In<typeof projectDomainAddInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const added = yield* projects.effect.domain.addProjectDomain({
                params: { projectId },
                body: {
                    domain: input.domain.toLowerCase(),
                    verificationMethod: input.verificationMethod,
                    allowedSubdomains: [],
                    isPrimary: input.isPrimary,
                },
            })
            const { projectDomain } = added
            return {
                id: projectDomain.id,
                domain: projectDomain.domain,
                method: projectDomain.verificationInstructions.method,
                recordName: projectDomain.verificationInstructions.recordName,
                recordValue: projectDomain.verificationInstructions.recordValue,
                instructions:
                    projectDomain.verificationInstructions.instructions,
            }
        })
    }

    removeDomain(projectId: string, domainId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.domain.removeProjectDomain({
                params: { projectId, domainId },
            })
            return ACK
        })
    }

    verifyDomain(projectId: string, domainId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const result = yield* projects.effect.domain.verifyProjectDomain({
                params: { projectId, domainId },
                body: {},
            })
            return {
                verified: result.status === 'verified',
                message: result.message,
            }
        })
    }

    attachServiceDomain(
        serviceId: string,
        input: In<typeof projectServiceDomainAttachInputSchema>
    ) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const added = yield* projects.effect.domain.addServiceDomain({
                params: { serviceId },
                body: {
                    projectDomainId: input.projectDomainId,
                    subdomain:
                        input.subdomain === null || input.subdomain === ''
                            ? null
                            : input.subdomain,
                    basePath:
                        input.basePath === null || input.basePath === ''
                            ? null
                            : input.basePath,
                    isPrimary: input.isPrimary,
                    sslEnabled: true,
                    sslProvider: 'letsencrypt',
                },
            })
            return {
                id: added.mapping.id,
                url: added.fullUrl,
                warning: added.warning?.message ?? null,
            }
        })
    }

    detachServiceDomain(serviceId: string, mappingId: string) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            yield* projects.effect.domain.removeServiceDomain({
                params: { serviceId, mappingId },
            })
            return ACK
        })
    }
}

export type ProjectsWriteServiceShape = ProjectsWriteServiceImpl

export class ProjectsWriteService extends Context.Service<
    ProjectsWriteService,
    ProjectsWriteServiceShape
>()('bff/ProjectsWriteService') {
    static readonly live = ProjectsWriteServiceImpl
}
