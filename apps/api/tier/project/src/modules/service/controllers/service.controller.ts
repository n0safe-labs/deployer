import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessDeferred,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import {
    serviceContract,
    servicePreviewTopologyContract,
} from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import {
    DnsRecord,
    Project,
    Service,
} from '@project/core/access/project.resources'
import { requireProjectReads } from '@project/core/access/require-reads'
import {
    actorFromContext,
    isPlatformAdmin,
} from '@deployer/shared/core/utils/actor.utils'
import { ProjectStore } from '@project/modules/project/repositories/project.repository'

import { EnvImportService } from '../services/env-import/env-import.service'
import { ServiceNetworkService } from '../services/service-network/service-network.service'
import { ServiceSettingsService } from '../services/service-settings/service-settings.service'
import { ServiceService } from '../services/service/service.service'

/**
 * The service domain's oRPC surface.
 *
 * Every method binds a contract procedure, takes the actor from the context and
 * delegates to a service resolved from the module's Effect context. Rules live
 * in the service; this class only maps failures.
 */
@Controller()
export class ServiceController {
    // ========================================
    // CORE CRUD
    // ========================================

    @Implement(serviceContract.crud.list)
    list() {
        return procedure(serviceContract.crud.list)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the list is narrowed to the caller's projects in SQL; every returned service's project is read-checked"
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                const page = yield* services.listServices(
                    input.query,
                    actorFromContext(context)
                )
                yield* requireProjectReads(
                    page.data.map((service) => service.projectId)
                )
                return page
            })
    }

    @Implement(serviceContract.catalog)
    catalog() {
        return procedure(serviceContract.catalog)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the catalog is narrowed to the caller's projects in SQL; every returned service's project is read-checked"
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                const page = yield* services.catalogServices(
                    input.query,
                    actorFromContext(context)
                )
                yield* requireProjectReads(
                    page.items.map((service) => service.projectId)
                )
                return page
            })
    }

    @Implement(serviceContract.crud.findById)
    findById() {
        return procedure(serviceContract.crud.findById)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.getServiceById(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.crud.create)
    create() {
        return procedure(serviceContract.crud.create)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('create').on(input.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                const service = yield* services.createService(
                    input,
                    actorFromContext(context).userId
                )
                return { status: 201 as const, headers: {}, body: service }
            })
    }

    @Implement(serviceContract.crud.update)
    update() {
        return procedure(serviceContract.crud.update)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                const { id, ...data } = input
                return yield* services.updateService(
                    id,
                    data,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.crud.delete)
    delete() {
        return procedure(serviceContract.crud.delete)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('delete').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                yield* services.deleteService(
                    input.params.id,
                    actorFromContext(context).userId
                )
                return { success: true }
            })
    }

    // ========================================
    // DEPLOY HOOK (DEPLOY-081)
    // ========================================

    @Implement(serviceContract.deployHook.create)
    createDeployHook() {
        return procedure(serviceContract.deployHook.create)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.createDeployHook(
                    input.params.serviceId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.deployHook.status)
    deployHookStatus() {
        return procedure(serviceContract.deployHook.status)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.getDeployHookStatus(
                    input.params.serviceId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.deployHook.revoke)
    revokeDeployHook() {
        return procedure(serviceContract.deployHook.revoke)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.revokeDeployHook(
                    input.params.serviceId,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.crud.children)
    children() {
        return procedure(serviceContract.crud.children)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.listChildren(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.crud.subtree)
    subtree() {
        return procedure(serviceContract.crud.subtree)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.getSubtree(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    // ========================================
    // LIFECYCLE
    // ========================================

    @Implement(serviceContract.lifecycle.toggleActive)
    toggleActive() {
        return procedure(serviceContract.lifecycle.toggleActive)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.toggleActive(
                    input.params.id,
                    input.body.isActive,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.lifecycle.deletionImpact)
    deletionImpact() {
        return (
            procedure(serviceContract.lifecycle.deletionImpact)
                .use(requireAuth())
                // An IMPACT REPORT, not a deletion: it reads what removing the service would touch. Requiring the
                // destructive capability to preview a destructive action gates a read behind a write.
                .use(
                    accessRequired(({ input }) =>
                        Service.can('read').on(input.params.id)
                    )
                )
                .effect(function* ({ input, context }) {
                    const services = yield* ServiceService
                    return yield* services.getDeletionImpact(
                        input.params.id,
                        actorFromContext(context).userId
                    )
                })
        )
    }

    // ========================================
    // DEPENDENCIES
    // ========================================

    @Implement(serviceContract.dependencies.list)
    getDependencies() {
        return procedure(serviceContract.dependencies.list)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.getDependencies(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.dependencies.add)
    addDependency() {
        return procedure(serviceContract.dependencies.add)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.addDependency(
                    input.params.id,
                    input.body.dependsOnServiceId,
                    input.body.isRequired,
                    input.body.targetConfig,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.dependencies.graph)
    getDependencyGraph() {
        return procedure(serviceContract.dependencies.graph)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.getDependencyGraph(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.dependencies.update)
    updateDependency() {
        return procedure(serviceContract.dependencies.update)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.updateDependency(
                    input.params.id,
                    input.params.dependencyId,
                    input.body ?? {},
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.dependencies.remove)
    removeDependency() {
        return procedure(serviceContract.dependencies.remove)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                yield* services.removeDependency(
                    input.params.id,
                    input.params.dependencyId,
                    actorFromContext(context).userId
                )
                return { success: true }
            })
    }

    // ========================================
    // STREAMS
    // ========================================

    @Implement(serviceContract.streams.query)
    streamQuery() {
        return procedure(serviceContract.streams.query)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the stream is narrowed to the caller's projects; every service it can emit is read-checked"
                )
            )
            .effect(function* ({ input, context }) {
                const actor = actorFromContext(context)
                const services = yield* ServiceService
                const stream = yield* services.streamQueryEvents(
                    input.query,
                    actor
                )
                // Naming a service or a project in the query IS a read of it; an unfiltered stream is the caller's
                // own projects, so every project it can emit is checked.
                if (input.query.serviceId) {
                    yield* Service.require('read', input.query.serviceId)
                } else if (input.query.projectId) {
                    yield* Project.require('read', input.query.projectId)
                } else if (!isPlatformAdmin(actor.role)) {
                    yield* requireProjectReads(
                        yield* (yield* ProjectStore).findAccessibleProjectIds(
                            actor.userId
                        )
                    )
                } else {
                    yield* requireProjectReads([])
                }
                return stream
            })
    }

    // ========================================
    // PREVIEW TOPOLOGY
    // ========================================

    @Implement(servicePreviewTopologyContract.resolve)
    previewTopologyResolve() {
        return procedure(servicePreviewTopologyContract.resolve)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.resolvePreviewTopology(
                    input.params.serviceId,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    // ========================================
    // NETWORK CONFIGURATION (DNS provider + zone + records)
    // ========================================

    @Implement(serviceContract.network.get)
    networkGet() {
        return procedure(serviceContract.network.get)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const network = yield* ServiceNetworkService
                return yield* network.getNetwork(
                    input.params.id,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.network.update)
    networkUpdate() {
        return procedure(serviceContract.network.update)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const network = yield* ServiceNetworkService
                // Optional update body — coalesce to {}.
                return yield* network.updateNetwork(
                    input.params.id,
                    input.body ?? {},
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.network.provisionRecord)
    networkProvisionRecord() {
        return procedure(serviceContract.network.provisionRecord)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    DnsRecord.can('write').on(input.params.id)
                )
            )
            .effect(function* ({ input, context }) {
                const network = yield* ServiceNetworkService
                return yield* network.provisionDnsRecord(
                    input.params.id,
                    input.body,
                    actorFromContext(context).userId
                )
            })
    }

    // ========================================
    // SETTINGS
    // ========================================

    @Implement(serviceContract.settings.read)
    settingsRead() {
        return procedure(serviceContract.settings.read)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ context, input }) {
                const settings = yield* ServiceSettingsService
                return yield* settings.read(input.params.serviceId, {
                    environmentKind: input.query?.environmentKind ?? null,
                    requesterId: actorFromContext(context).userId,
                })
            })
    }

    @Implement(serviceContract.settings.patch)
    settingsPatch() {
        return procedure(serviceContract.settings.patch)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.serviceId)
                )
            )
            .effect(function* ({ context, input }) {
                const settings = yield* ServiceSettingsService
                return yield* settings.patch(input.params.serviceId, {
                    set: input.body.set,
                    unset: input.body.unset,
                    environmentKind: input.body.environmentKind ?? null,
                    requesterId: actorFromContext(context).userId,
                    ...(input.body.expectedEtag === undefined
                        ? {}
                        : { expectedEtag: input.body.expectedEtag }),
                })
            })
    }

    @Implement(serviceContract.settings.impact)
    settingsImpact() {
        return procedure(serviceContract.settings.impact)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.id)
                )
            )
            .effect(function* ({ input }) {
                const settings = yield* ServiceSettingsService
                return yield* settings.preview(input.params.id, {
                    set: input.body.set,
                    unset: input.body.unset,
                    environmentKind: input.body.environmentKind ?? null,
                })
            })
    }

    // ========================================
    // .env IMPORT + BULK DELETE (E07 feature 3)
    // ========================================

    @Implement(serviceContract.variablesImport.preview)
    previewVariablesImport() {
        return procedure(serviceContract.variablesImport.preview)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input }) {
                const envImport = yield* EnvImportService
                return yield* envImport.previewImport(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.body.text
                )
            })
    }

    @Implement(serviceContract.variablesImport.apply)
    applyVariablesImport() {
        return procedure(serviceContract.variablesImport.apply)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const envImport = yield* EnvImportService
                return yield* envImport.applyImport(
                    input.params.serviceId,
                    input.params.environmentId,
                    actorFromContext(context).userId,
                    input.body
                )
            })
    }

    @Implement(serviceContract.variablesImport.previewDelete)
    previewVariableDelete() {
        return procedure(serviceContract.variablesImport.previewDelete)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input }) {
                const envImport = yield* EnvImportService
                return yield* envImport.previewDelete(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.body.variableIds
                )
            })
    }

    @Implement(serviceContract.variablesImport.delete)
    deleteVariables() {
        return procedure(serviceContract.variablesImport.delete)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input }) {
                const envImport = yield* EnvImportService
                return yield* envImport.deleteVariables(
                    input.params.serviceId,
                    input.params.environmentId,
                    input.body.variableIds
                )
            })
    }

    @Implement(serviceContract.settings.explain)
    settingsExplain() {
        return procedure(serviceContract.settings.explain)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('read').on(input.params.serviceId)
                )
            )
            .effect(function* ({ input }) {
                const settings = yield* ServiceSettingsService
                return yield* settings.explain(
                    input.params.serviceId,
                    input.query.key,
                    {
                        environmentKind: input.query.environmentKind ?? null,
                    }
                )
            })
    }
}
