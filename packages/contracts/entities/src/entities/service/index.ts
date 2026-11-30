export {
    githubProviderConfigSchema,
    gitlabProviderConfigSchema,
    bitbucketProviderConfigSchema,
    artifactBundleProviderConfigSchema,
    containerRegistryProviderConfigSchema,
    manualProviderConfigSchema,
    providerConfigSchemaById,
    serviceProviderConfigUnionSchema,
} from './provider-config.schema'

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
    serviceSchema,
    serviceObjectShape,
    serviceEffectiveConfigSchema,
    serviceWithEffectiveConfigSchema,
} from './service.schema'

export type {
    EnvVariableScope,
    Service,
    ServiceEffectiveConfig,
    ServiceWithEffectiveConfig,
} from './service.schema'
