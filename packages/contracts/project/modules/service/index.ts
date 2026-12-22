import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'

import {
    serviceCatalogContract,
    serviceCatalogEntrySchema,
    serviceCatalogOutputSchema,
    serviceCatalogQuerySchema,
    type ServiceCatalogEntry,
    type ServiceCatalogQuery,
} from './catalog'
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
    serviceDraftsContract,
    serviceDraftsListContract,
    serviceDraftUpdateContract,
    serviceDraftPublishContract,
    serviceDraftDiscardContract,
    serviceDraftAdoptLegacyContract,
    serviceDraftUpdateInputSchema,
    serviceDraftListQuerySchema,
    serviceDraftListOutputSchema,
    serviceDraftViewShape,
    serviceDraftSetupSchema,
    serviceDraftPublishBodySchema,
    serviceDraftDiscardQuerySchema,
    serviceDraftDiscardOutputSchema,
    serviceDraftAdoptLegacyBodySchema,
    draftConflictDataSchema,
    draftNotReadyDataSchema,
    draftDomainErrorContracts,
    type ServiceDraftListOutput,
    type ServiceDraftListQuery,
    type ServiceDraftPublishBody,
    type ServiceDraftAdoptLegacyBody,
    type ServiceDraftUpdateInput,
    type DraftConflictData,
} from './drafts'
import {
    serviceDependenciesContract,
    serviceGetDependenciesContract,
    serviceDependencyGraphContract,
    serviceDependencyGraphOutputSchema,
    serviceAddDependencyContract,
    serviceDependencyAddBodySchema,
    serviceDependencyAddOutputSchema,
    serviceUpdateDependencyContract,
    serviceDependencyUpdateBodySchema,
    serviceDependencyUpdateOutputSchema,
    serviceDependenciesListOutputSchema,
    serviceRemoveDependencyContract,
    serviceDependencyTargetConfigSchema,
    serviceDependencyTargetModeSchema,
    defaultServiceDependencyTargetConfig,
    type ServiceDependencyTargetConfig,
} from './dependencies'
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
import { serviceVariablesImportContract } from './env-import-contracts'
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
        catalog: serviceCatalogContract,
        lifecycle: serviceLifecycleContract,
        dependencies: serviceDependenciesContract,
        streams: serviceStreamsContract,
        network: serviceNetworkContract,
        // DEPLOY-081: status (GET), create/rotate (POST) and revoke (DELETE) on one path.
        deployHook: serviceDeployHookRouter,
        settings: serviceSettingsContract,
        // E07 feature 3: .env dry-run import + bulk delete (preview/apply/delete).
        variablesImport: serviceVariablesImportContract,
        // H07: server-persisted drafts: list/update/publish/discard/adopt-legacy.
        drafts: serviceDraftsContract,
    })

export type ServiceContract = typeof serviceContract

export {
    serviceCrudContract,
    serviceCatalogContract,
    serviceCatalogEntrySchema,
    serviceCatalogOutputSchema,
    serviceCatalogQuerySchema,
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
    serviceDependencyAddBodySchema,
    serviceDependencyAddOutputSchema,
    serviceDependencyUpdateBodySchema,
    serviceDependencyUpdateOutputSchema,
    serviceDependenciesListOutputSchema,
    serviceDependencyGraphOutputSchema,
    serviceDependencyTargetConfigSchema,
    serviceDependencyTargetModeSchema,
    defaultServiceDependencyTargetConfig,
    serviceStreamsContract,
    serviceQueryStreamContract,
    serviceStreamEventTypeSchema,
    serviceStreamEventSchema,
    serviceStreamQueryFiltersSchema,
}

export {
    serviceDraftsContract,
    serviceDraftsListContract,
    serviceDraftUpdateContract,
    serviceDraftPublishContract,
    serviceDraftDiscardContract,
    serviceDraftAdoptLegacyContract,
    serviceDraftUpdateInputSchema,
    serviceDraftListQuerySchema,
    serviceDraftListOutputSchema,
    serviceDraftViewShape,
    serviceDraftSetupSchema,
    serviceDraftPublishBodySchema,
    serviceDraftDiscardQuerySchema,
    serviceDraftDiscardOutputSchema,
    serviceDraftAdoptLegacyBodySchema,
    draftConflictDataSchema,
    draftNotReadyDataSchema,
    draftDomainErrorContracts,
}

export type {
    ServiceDraftListOutput,
    ServiceDraftListQuery,
    ServiceDraftPublishBody,
    ServiceDraftAdoptLegacyBody,
    ServiceDraftUpdateInput,
    DraftConflictData,
}

export type {
    ServiceCatalogEntry,
    ServiceCatalogQuery,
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

export {
    serviceVariablesImportContract,
    serviceVariablesImportPreviewContract,
    serviceVariablesImportApplyContract,
    serviceVariablesDeletePreviewContract,
    serviceVariablesDeleteContract,
    envImportPreviewOutputSchema,
    envImportApplyOutputSchema,
    envImportDeletePreviewOutputSchema,
    envImportDeleteOutputSchema,
    envImportApplyBodySchema,
    envImportDeleteBodySchema,
    envImportTextSchema,
} from './env-import-contracts'

export type {
    EnvImportPreviewOutput,
    EnvImportApplyOutput,
    EnvImportDeletePreviewOutput,
    EnvImportDeleteOutput,
} from './env-import-contracts'

export {
    parseEnvImport,
    classifyEnvImportItems,
    envImportLooksSecret,
    isEnvImportMask,
    ENV_IMPORT_MASK_VALUES,
} from './env-import'

export type {
    EnvImportParsedItem,
    EnvImportParseResult,
    EnvImportInvalidLine,
    EnvImportItemState,
    EnvImportStoredLike,
    EnvImportClassifiedItem,
} from './env-import'

export type {
    ResolvedPreviewNode,
    PreviewResolutionKind,
    ServiceNetworkView,
    ServiceUpdateNetworkInput,
    ServiceProvisionDnsRecordInput,
}
