export {
    githubProviderConfigSchema,
    gitlabProviderConfigSchema,
    giteaProviderConfigSchema,
    bitbucketProviderConfigSchema,
    artifactBundleProviderConfigSchema,
    containerRegistryProviderConfigSchema,
    manualProviderConfigSchema,
    providerConfigSchemaById,
    serviceProviderConfigUnionSchema,
} from './provider-config.schema'

export {
    IMAGE_AUTO_UPDATE_DEFAULT_INTERVAL_SECONDS,
    IMAGE_AUTO_UPDATE_MAX_INTERVAL_SECONDS,
    IMAGE_AUTO_UPDATE_MIN_INTERVAL_SECONDS,
    PREBUILT_IMAGE_PROVIDER_IDS,
    imageAutoUpdateActionSchema,
    imageAutoUpdatePolicySchema,
    imageAutoUpdateStatusSchema,
    normalizeImageAutoUpdatePolicy,
    prebuiltImageOf,
} from './image-auto-update.schema'

export type {
    ImageAutoUpdateAction,
    ImageAutoUpdatePolicy,
    ImageAutoUpdateStatus,
} from './image-auto-update.schema'

export {
    kubernetesRunnerConfigSchema,
    manualRunnerConfigSchema,
    orchestratorRunnerConfigSchema,
    orchestratorSubServiceSchema,
    workerRuntimeRunnerConfigSchema,
    nomadRunnerConfigSchema,
    staticRunnerConfigSchema,
    runnerConfigSchemaById,
    serviceRunnerConfigUnionSchema,
} from './runner-config.schema'

export {
    mockEngineSchema,
    mockServiceConfigSchema,
    implementedContractSchema,
} from './mock-config.schema'

export {
    SERVICE_RUNNER_BUILD_FIELDS,
    buildConfigFields,
    buildConfigDraft,
} from './runner-config-fields'

export type {
    BuildConfigField,
    BuildConfigFieldKind,
} from './runner-config-fields'

export {
    SERVICE_PROCESS_ROLES,
    serviceProcessRoleSchema,
    serviceProcessSchema,
    serviceProcessesSchema,
    servicePortMappingSchema,
    servicePortMappingsSchema,
    serviceTopologyIssues,
} from './process.schema'

export type {
    ServiceProcess,
    ServiceProcessRole,
    ServicePortMapping,
    ServiceTopologyIssue,
} from './process.schema'

export {
    SERVICE_PATCH_MAX_BYTES,
    SERVICE_PATCH_MAX_COUNT,
    SERVICE_PATCH_MAX_PATH_LENGTH,
    SERVICE_PATCH_TOTAL_MAX_BYTES,
    servicePatchPathIssue,
    servicePatchPathSchema,
    servicePatchSchema,
    servicePatchIssues,
    servicePatchesInputSchema,
    servicePatchesSchema,
} from './patch.schema'

export type { ServicePatch, ServicePatchIssue } from './patch.schema'

export {
    POD_PRIMARY_CONTAINER_NAME,
    SERVICE_CONFIG_FILE_MAX_BYTES,
    serviceSidecarNameSchema,
    serviceSidecarSchema,
    serviceSidecarsSchema,
    serviceConfigFileSchema,
    serviceConfigFilesSchema,
    servicePodIssues,
} from './pod.schema'

export type {
    ServicePodIssue,
    ServiceSidecar,
    ServiceConfigFile,
} from './pod.schema'

// Provider-backed network config (shared with project/network.schema.ts)
export {
    serviceNetworkConfigSchema,
    projectNetworkConfigSchema,
    networkDnsRecordTypeSchema,
    defaultProjectNetworkConfig,
    defaultServiceNetworkConfig,
} from '../project/network.schema'

export type {
    ServiceNetworkConfig,
    ProjectNetworkConfig,
} from '../project/network.schema'

export {
    envVariableScopeSchema,
    serviceStateSchema,
    serviceDraftIntentSchema,
    serviceDraftSetupSchema,
    serviceDraftViewShape,
    serviceSchema,
    serviceObjectShape,
    serviceEffectiveConfigSchema,
    serviceWithEffectiveConfigSchema,
} from './service.schema'

export type {
    EnvVariableScope,
    ServiceState,
    ServiceDraftIntent,
    ServiceDraftSetup,
    Service,
    ServiceEffectiveConfig,
    ServiceWithEffectiveConfig,
} from './service.schema'
