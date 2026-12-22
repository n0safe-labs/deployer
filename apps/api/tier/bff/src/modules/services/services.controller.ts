import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import {
    promotionPolicyAuditFacts,
    recordPromotionPolicyChange,
    recordServiceVariableChange,
} from '../platform-audit/services/platform-audit.recorded-events'
import { ProjectsReadService } from '../projects/services/projects-read.service'
import { ProjectsWriteService } from '../projects/services/projects-write.service'

import { ServiceCatalogService } from './service-catalog.service'
import { ServiceComposeReviewService } from './service-compose-review.service'
import { ServiceHistoryService } from './service-history.service'
import { ServiceImportService } from './service-import.service'
import { ServiceListService } from './service-list.service'
import { ServicePortsService } from './service-ports.service'

const DELEGATED =
    'the project service decides what this caller may see or change; the BFF forwards the credentials'

const contract = bffContract.services

/** Services by id. The group behind a service is resolved here, never carried in the address. */
@Controller()
export class ServicesController {
    @Implement(contract.list)
    list() {
        return procedure(contract.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const services = yield* ServiceListService
                return yield* services.list(input.query)
            })
    }

    @Implement(contract.catalog)
    catalog() {
        return procedure(contract.catalog)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const catalog = yield* ServiceCatalogService
                return yield* catalog.read(input.query)
            })
    }

    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const reads = yield* ProjectsReadService
                return yield* reads.serviceById(input.params.serviceId)
            })
    }

    @Implement(contract.create)
    create() {
        return procedure(contract.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                const projects = yield* ProjectReadsPort
                const tree = yield* projects.effect.group.tree({})
                const byId = new Map(
                    tree.groups.map((group) => [group.id, group])
                )
                let group = byId.get(input.groupId)
                // eslint-disable-next-line @typescript-eslint/prefer-optional-chain -- `undefined` must exit the loop.
                while (group !== undefined && group.projectId === null) {
                    group =
                        group.parentId === null
                            ? undefined
                            : byId.get(group.parentId)
                }
                // eslint-disable-next-line @typescript-eslint/prefer-optional-chain -- `undefined` is not a null project.
                if (group === undefined || group.projectId === null) {
                    throw new Error(
                        'A service needs a group backed by a project.'
                    )
                }
                const { groupId: _groupId, ...body } = input
                const created = yield* writes.createService(
                    group.projectId,
                    body
                )
                yield* projects.effect.group.moveService({
                    serviceId: created.id,
                    groupId: input.groupId,
                })
                return created
            })
    }

    @Implement(contract.update)
    update() {
        return procedure(contract.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.updateService(
                    input.params.serviceId,
                    input.body ?? {}
                )
            })
    }

    @Implement(contract.remove)
    remove() {
        return procedure(contract.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.removeService(input.params.serviceId)
            })
    }

    @Implement(contract.environments)
    environments() {
        return procedure(contract.environments)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const reads = yield* ProjectsReadService
                return yield* reads.serviceEnvironments(input.params.serviceId)
            })
    }

    @Implement(contract.dependencies)
    dependencies() {
        return procedure(contract.dependencies)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.dependencies.list({
                    params: { id: input.params.serviceId },
                })
            })
    }

    @Implement(contract.dependencyGraph)
    dependencyGraph() {
        return procedure(contract.dependencyGraph)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.dependencies.graph({
                    params: { id: input.params.serviceId },
                })
            })
    }

    @Implement(contract.addDependency)
    addDependency() {
        return procedure(contract.addDependency)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.dependencies.add({
                    params: { id: input.params.serviceId },
                    body: input.body,
                })
            })
    }

    @Implement(contract.updateDependency)
    updateDependency() {
        return procedure(contract.updateDependency)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.dependencies.update({
                    params: {
                        id: input.params.serviceId,
                        dependencyId: input.params.dependencyId,
                    },
                    body: input.body ?? {},
                })
            })
    }

    @Implement(contract.removeDependency)
    removeDependency() {
        return procedure(contract.removeDependency)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                yield* projects.effect.service.dependencies.remove({
                    params: {
                        id: input.params.serviceId,
                        dependencyId: input.params.dependencyId,
                    },
                })
                return { success: true }
            })
    }

    @Implement(contract.variables)
    variables() {
        return procedure(contract.variables)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const reads = yield* ProjectsReadService
                return yield* reads.serviceVariables(
                    input.params.serviceId,
                    input.params.environmentId
                )
            })
    }

    @Implement(contract.createVariable)
    createVariable() {
        return procedure(contract.createVariable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* ProjectsWriteService
                const { user } = context.auth.requireAuth()
                const result = yield* writes.serviceVariableCreate(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.body
                )
                yield* recordServiceVariableChange({
                    kind: 'create',
                    serviceId: input.params.serviceId,
                    key: input.body.key,
                    method: 'POST',
                    path: `/services/${input.params.serviceId}/environments/${input.params.environmentId}/variables`,
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                })
                return result
            })
    }

    @Implement(contract.updateVariable)
    updateVariable() {
        return procedure(contract.updateVariable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* ProjectsWriteService
                const { user } = context.auth.requireAuth()
                const result = yield* writes.serviceVariableUpdate(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.params.variableId,
                    input.body ?? {}
                )
                yield* recordServiceVariableChange({
                    kind: 'update',
                    serviceId: input.params.serviceId,
                    variableId: input.params.variableId,
                    key: input.body?.key ?? null,
                    method: 'PATCH',
                    path: `/services/${input.params.serviceId}/environments/${input.params.environmentId}/variables/${input.params.variableId}`,
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                })
                return result
            })
    }

    @Implement(contract.rotateVariable)
    rotateVariable() {
        return procedure(contract.rotateVariable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* ProjectsWriteService
                const { user } = context.auth.requireAuth()
                const result = yield* writes.serviceVariableRotate(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.params.variableId,
                    input.body
                )
                yield* recordServiceVariableChange({
                    kind: 'rotate',
                    serviceId: input.params.serviceId,
                    variableId: input.params.variableId,
                    method: 'POST',
                    path: `/services/${input.params.serviceId}/environments/${input.params.environmentId}/variables/${input.params.variableId}/rotate`,
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                })
                return result
            })
    }

    @Implement(contract.removeVariable)
    removeVariable() {
        return procedure(contract.removeVariable)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* ProjectsWriteService
                const { user } = context.auth.requireAuth()
                const result = yield* writes.serviceVariableRemove(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.params.variableId
                )
                yield* recordServiceVariableChange({
                    kind: 'delete',
                    serviceId: input.params.serviceId,
                    variableId: input.params.variableId,
                    method: 'DELETE',
                    path: `/services/${input.params.serviceId}/environments/${input.params.environmentId}/variables/${input.params.variableId}`,
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                })
                return result
            })
    }

    // `.env` dry-run import + bulk delete (E07 feature 3): passthrough to the
    // project service, which owns the grammar, the comparison and the one
    // transaction. Previews write nothing; apply/delete refuse whole.
    @Implement(contract.previewVariablesImport)
    previewVariablesImport() {
        return procedure(contract.previewVariablesImport)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.variablesImport.preview({
                    params: {
                        serviceId: input.params.serviceId,
                        environmentId: input.params.environmentId,
                    },
                    body: { text: input.body.text },
                })
            })
    }

    @Implement(contract.applyVariablesImport)
    applyVariablesImport() {
        return procedure(contract.applyVariablesImport)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const projects = yield* ProjectReadsPort
                const { user } = context.auth.requireAuth()
                const result =
                    yield* projects.effect.service.variablesImport.apply({
                        params: {
                            serviceId: input.params.serviceId,
                            environmentId: input.params.environmentId,
                        },
                        body: input.body,
                    })
                yield* recordServiceVariableChange({
                    kind: 'update',
                    serviceId: input.params.serviceId,
                    method: 'POST',
                    path: `/services/${input.params.serviceId}/environments/${input.params.environmentId}/variables/import/apply`,
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                })
                return result
            })
    }

    @Implement(contract.previewVariableDelete)
    previewVariableDelete() {
        return procedure(contract.previewVariableDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.variablesImport.previewDelete(
                    {
                        params: {
                            serviceId: input.params.serviceId,
                            environmentId: input.params.environmentId,
                        },
                        body: input.body,
                    }
                )
            })
    }

    @Implement(contract.deleteVariables)
    deleteVariables() {
        return procedure(contract.deleteVariables)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const projects = yield* ProjectReadsPort
                const { user } = context.auth.requireAuth()
                const result =
                    yield* projects.effect.service.variablesImport.delete({
                        params: {
                            serviceId: input.params.serviceId,
                            environmentId: input.params.environmentId,
                        },
                        body: input.body,
                    })
                for (const variableId of input.body.variableIds) {
                    yield* recordServiceVariableChange({
                        kind: 'delete',
                        serviceId: input.params.serviceId,
                        variableId,
                        method: 'POST',
                        path: `/services/${input.params.serviceId}/environments/${input.params.environmentId}/variables/delete`,
                        actorUserId: user.id,
                        actorLabel: user.name.trim() || user.email || user.id,
                    })
                }
                return result
            })
    }

    @Implement(contract.attachDomain)
    attachDomain() {
        return procedure(contract.attachDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.attachServiceDomain(
                    input.params.serviceId,
                    input.body
                )
            })
    }

    @Implement(contract.detachDomain)
    detachDomain() {
        return procedure(contract.detachDomain)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.detachServiceDomain(
                    input.params.serviceId,
                    input.params.mappingId
                )
            })
    }

    @Implement(contract.settings)
    settings() {
        return procedure(contract.settings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.serviceSettings(
                    input.params.serviceId,
                    input.query?.environmentKind
                )
            })
    }

    @Implement(contract.patchSettings)
    patchSettings() {
        return procedure(contract.patchSettings)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const writes = yield* ProjectsWriteService
                const result = yield* writes.patchServiceSettings(
                    input.params.serviceId,
                    {
                        set: input.body.set,
                        unset: input.body.unset,
                        ...(input.body.environmentKind === undefined
                            ? {}
                            : { environmentKind: input.body.environmentKind }),
                        ...(input.body.expectedEtag === undefined
                            ? {}
                            : { expectedEtag: input.body.expectedEtag }),
                    }
                )
                if (
                    promotionPolicyAuditFacts(
                        input.body.set,
                        input.body.unset
                    ) !== null
                ) {
                    const { user } = context.auth.requireAuth()
                    yield* recordPromotionPolicyChange({
                        serviceId: input.params.serviceId,
                        actorUserId: user.id,
                        actorLabel: user.name.trim() || user.email || user.id,
                        set: input.body.set,
                        unset: input.body.unset,
                        path: `/services/${input.params.serviceId}/settings`,
                    })
                }
                return result
            })
    }

    @Implement(contract.settingsImpact)
    settingsImpact() {
        return procedure(contract.settingsImpact)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.previewServiceSettings(input.params.id, {
                    set: input.body.set,
                    unset: input.body.unset,
                    ...(input.body.environmentKind === undefined
                        ? {}
                        : { environmentKind: input.body.environmentKind }),
                })
            })
    }

    @Implement(contract.explainSetting)
    explainSetting() {
        return procedure(contract.explainSetting)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const writes = yield* ProjectsWriteService
                return yield* writes.explainServiceSetting(
                    input.params.serviceId,
                    input.query.key,
                    input.query.environmentKind
                )
            })
    }

    // ── ports: declared on the service row, detected on its containers ──────────

    @Implement(contract.servicePorts)
    servicePorts() {
        return procedure(contract.servicePorts)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ports = yield* ServicePortsService
                return yield* ports.servicePorts(input.params.serviceId)
            })
    }

    @Implement(contract.servicePortProcesses)
    servicePortProcesses() {
        return procedure(contract.servicePortProcesses)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const ports = yield* ServicePortsService
                return yield* ports.servicePortProcesses(
                    input.params.serviceId,
                    input.query.containerPort,
                    input.query.protocol
                )
            })
    }

    // ── history: revisions, drift, manifest and the deploy hook ─────────────────

    @Implement(contract.historyRevisions)
    historyRevisions() {
        return procedure(contract.historyRevisions)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.revisions(
                    input.params.serviceId,
                    input.query.limit
                )
            })
    }

    @Implement(contract.revisionDiff)
    revisionDiff() {
        return procedure(contract.revisionDiff)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.revisionDiff(
                    input.params.serviceId,
                    input.params.revisionId
                )
            })
    }

    @Implement(contract.restoreRevisionPreview)
    restoreRevisionPreview() {
        return procedure(contract.restoreRevisionPreview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.restorePreview(
                    input.params.serviceId,
                    input.params.revisionId
                )
            })
    }

    @Implement(contract.restoreRevision)
    restoreRevision() {
        return procedure(contract.restoreRevision)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.restoreRevision(
                    input.params.serviceId,
                    input.params.revisionId
                )
            })
    }

    @Implement(contract.historyDrift)
    historyDrift() {
        return procedure(contract.historyDrift)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.drift(
                    input.params.serviceId,
                    input.query?.environmentId
                )
            })
    }

    @Implement(contract.manifest)
    manifest() {
        return procedure(contract.manifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.manifestForService(input.params.serviceId)
            })
    }

    @Implement(contract.previewManifest)
    previewManifest() {
        return procedure(contract.previewManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.previewManifestForService(
                    input.params.serviceId,
                    input.body.text
                )
            })
    }

    @Implement(contract.applyManifest)
    applyManifest() {
        return procedure(contract.applyManifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.applyManifestForService(
                    input.params.serviceId,
                    input.body.text,
                    input.body.expectedPlanHash
                )
            })
    }

    @Implement(contract.deployHook)
    deployHook() {
        return procedure(contract.deployHook)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.deployHook(input.params.serviceId)
            })
    }

    @Implement(contract.createDeployHook)
    createDeployHook() {
        return procedure(contract.createDeployHook)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.createDeployHook(input.params.serviceId)
            })
    }

    @Implement(contract.revokeDeployHook)
    revokeDeployHook() {
        return procedure(contract.revokeDeployHook)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const history = yield* ServiceHistoryService
                return yield* history.revokeDeployHook(input.params.serviceId)
            })
    }

    @Implement(contract.composeReview.get)
    composeReviewGet() {
        return procedure(contract.composeReview.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const review = yield* ServiceComposeReviewService
                return yield* review.get(input.params.serviceId)
            })
    }

    @Implement(contract.composeReview.plan)
    composeReviewPlan() {
        return procedure(contract.composeReview.plan)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const review = yield* ServiceComposeReviewService
                return yield* review.plan(input.params.serviceId, input.body)
            })
    }

    @Implement(contract.composeReview.apply)
    composeReviewApply() {
        return procedure(contract.composeReview.apply)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const review = yield* ServiceComposeReviewService
                return yield* review.apply(input.params.serviceId, input.body)
            })
    }

    @Implement(contract.importConfig.preview)
    importPreview() {
        return procedure(contract.importConfig.preview)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ServiceImportService
                return yield* service.preview(input)
            })
    }

    @Implement(contract.importConfig.apply)
    importApply() {
        return procedure(contract.importConfig.apply)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ServiceImportService
                return yield* service.apply(input)
            })
    }

    @Implement(contract.importConfig.live)
    importLive() {
        return procedure(contract.importConfig.live)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const service = yield* ServiceImportService
                return yield* service.live(input)
            })
    }

    // ── H07: server-persisted service drafts ────────────────────────────────

    @Implement(contract.drafts.list)
    listDrafts() {
        return procedure(contract.drafts.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.drafts.list({
                    query: input.query,
                })
            })
    }

    @Implement(contract.drafts.update)
    updateDraft() {
        return procedure(contract.drafts.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.drafts.update({
                    params: input.params,
                    body: input.body,
                })
            })
    }

    @Implement(contract.drafts.publish)
    publishDraft() {
        return procedure(contract.drafts.publish)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.drafts.publish({
                    params: input.params,
                    body: input.body,
                })
            })
    }

    @Implement(contract.drafts.discard)
    discardDraft() {
        return procedure(contract.drafts.discard)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.drafts.discard({
                    params: input.params,
                    query: input.query,
                })
            })
    }

    @Implement(contract.drafts.adoptLegacy)
    adoptLegacyDraft() {
        return procedure(contract.drafts.adoptLegacy)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const projects = yield* ProjectReadsPort
                return yield* projects.effect.service.drafts.adoptLegacy(input)
            })
    }
}
