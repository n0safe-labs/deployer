import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    serviceCrudContract,
    serviceListContract,
    serviceListConfigSchemas,
    serviceFindByIdContract,
    serviceCreateInputSchema,
    serviceCreateContract,
    serviceUpdateInputSchema,
    serviceUpdateContract,
    serviceDeleteContract,
    serviceChildrenContract,
    serviceSubtreeContract,
    type ServiceListInput,
    type ServiceCreateInput,
    type ServiceUpdateInput,
} from './crud'
import {
    serviceSettingsContract,
    serviceSettingsExplainContract,
    serviceSettingsExplainSchema,
    serviceSettingsImpactContract,
    serviceSettingsImpactSchema,
    servicePromotionPolicyViewSchema,
    serviceSettingsPatchContract,
    serviceSettingsReadContract,
    serviceSettingsViewSchema,
    type ServicePromotionPolicyView,
} from './settings'
import {
    serviceCreateDeployHookContract,
    serviceDeployHookContract,
    serviceDeployHookRouter,
    serviceDeployHookStatusSchema,
    serviceRevokeDeployHookContract,
    type ServiceCreateDeployHookOutput,
    type ServiceDeployHookStatus,
} from './deploy-hook'
import {
    serviceDependenciesContract,
    serviceGetDependenciesContract,
    serviceDependencyGraphContract,
    serviceAddDependencyContract,
    serviceUpdateDependencyContract,
    serviceRemoveDependencyContract,
    serviceDependencyTargetConfigSchema,
    serviceDependencyTargetModeSchema,
    defaultServiceDependencyTargetConfig,
    type ServiceDependencyTargetConfig,
} from './dependencies'
import {
    serviceLifecycleContract,
    serviceToggleActiveContract,
    serviceDeletionImpactContract,
} from './lifecycle'
import {
    serviceNetworkContract,
    serviceGetNetworkContract,
    serviceUpdateNetworkContract,
    serviceProvisionDnsRecordContract,
    type ServiceNetworkView,
    type ServiceUpdateNetworkInput,
    type ServiceProvisionDnsRecordInput,
} from './network'
import {
    servicePreviewTopologyContract,
    previewTopologyResolveContract,
    resolvedPreviewNodeSchema,
    previewResolutionKindSchema,
    type ResolvedPreviewNode,
    type PreviewResolutionKind,
} from './preview-topology'
import {
    serviceStreamsContract,
    serviceQueryStreamContract,
    serviceStreamEventTypeSchema,
    serviceStreamEventSchema,
    serviceStreamQueryFiltersSchema,
    type ServiceStreamEvent,
    type ServiceStreamQueryInput,
} from './streams'

export const serviceContract = oc
    .meta(openapi({ tags: ['Service'], prefix: '/services' }))
    .router({
        crud: serviceCrudContract,
        lifecycle: serviceLifecycleContract,
        dependencies: serviceDependenciesContract,
        streams: serviceStreamsContract,
        network: serviceNetworkContract,
        // DEPLOY-081: status (GET), create/rotate (POST) and revoke (DELETE) on one path.
        deployHook: serviceDeployHookRouter,
        settings: serviceSettingsContract,
    })

export type ServiceContract = typeof serviceContract

export {
    serviceCrudContract,
    serviceListContract,
    serviceListConfigSchemas,
    serviceFindByIdContract,
    serviceCreateInputSchema,
    serviceCreateContract,
    serviceUpdateInputSchema,
    serviceUpdateContract,
    serviceDeleteContract,
    serviceLifecycleContract,
    serviceToggleActiveContract,
    serviceDeletionImpactContract,
    serviceChildrenContract,
    serviceSubtreeContract,
    serviceDependenciesContract,
    serviceGetDependenciesContract,
    serviceDependencyGraphContract,
    serviceAddDependencyContract,
    serviceUpdateDependencyContract,
    serviceRemoveDependencyContract,
    serviceDependencyTargetConfigSchema,
    serviceDependencyTargetModeSchema,
    defaultServiceDependencyTargetConfig,
    serviceStreamsContract,
    serviceQueryStreamContract,
    serviceStreamEventTypeSchema,
    serviceStreamEventSchema,
    serviceStreamQueryFiltersSchema,
}

export type {
    ServiceListInput,
    ServiceCreateInput,
    ServiceUpdateInput,
    ServiceStreamEvent,
    ServiceStreamQueryInput,
    ServiceDependencyTargetConfig,
}

export {
    servicePreviewTopologyContract,
    previewTopologyResolveContract,
    resolvedPreviewNodeSchema,
    previewResolutionKindSchema,
}

export {
    serviceNetworkContract,
    serviceGetNetworkContract,
    serviceUpdateNetworkContract,
    serviceProvisionDnsRecordContract,
}

export {
    serviceCreateDeployHookContract,
    serviceDeployHookContract,
    serviceSettingsContract,
    serviceSettingsReadContract,
    serviceSettingsPatchContract,
    serviceSettingsExplainContract,
    serviceSettingsViewSchema,
    serviceSettingsExplainSchema,
    serviceSettingsImpactContract,
    serviceSettingsImpactSchema,
    servicePromotionPolicyViewSchema,
    serviceDeployHookRouter,
    serviceDeployHookStatusSchema,
    serviceRevokeDeployHookContract,
}

export type {
    ServiceCreateDeployHookOutput,
    ServiceDeployHookStatus,
    ServicePromotionPolicyView,
}

export type {
    ResolvedPreviewNode,
    PreviewResolutionKind,
    ServiceNetworkView,
    ServiceUpdateNetworkInput,
    ServiceProvisionDnsRecordInput,
}
