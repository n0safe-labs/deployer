// Public surface of @deployer/runtime-contracts.
//
// Owned by the runtime service: the service serves these procedures and
// nothing else, so the contract cannot drift from the implementation. The BFF
// composes this into its public router.

export * from './modules/deployment'
export * from './modules/metering'
export * from './modules/log-drains'
export * from './modules/docker'
export * from './modules/database'
export * from './modules/backups'
export * from './modules/backup-destination'
export * from './modules/backup-destinations'
export * from './modules/build-servers'
export * from './modules/builds'
export * from './modules/observability'
export * from './modules/logs'
export * from './modules/schedule'
export * from './modules/storage'
export * from './modules/preview'
export * from './modules/dev-sessions'
export * from './modules/registry'
export * from './modules/requests'
export * from './modules/webhooks'
export * from './modules/secrets-providers'
export * from './modules/kubernetes-clusters'
export * from './modules/automation'
export * from './modules/secret-rotation'
export * from './modules/edge'
export * from './modules/cdn'
export * from './modules/runtime-app/governance'
export * from './modules/schedule-executors'
export * from './modules/platform-db-pitr'
export * from './modules/build-sandbox'
export * from './modules/engine-broker'

import { oc } from '@orpc/contract'

import { runbookContract } from './modules/automation'
import { platformDbBackupContract } from './modules/backups'
import { backupDestinationAdapterContract } from './modules/backup-destinations'
import { buildServerContract } from './modules/build-servers'
import { buildsContract } from './modules/builds'
import { cdnContract } from './modules/cdn'
import {
    deploymentContract,
    deploymentSettingsImpactContract,
    releaseSafetyContract,
    serviceVolumeContract,
} from './modules/deployment'
import { platformPitrContract } from './modules/platform-db-pitr'
import { buildSandboxContract } from './modules/build-sandbox'
import { devSessionsContract } from './modules/dev-sessions'
import { dockerContract } from './modules/docker'
import { edgeFunctionContract } from './modules/edge'
import { kubernetesClusterContract } from './modules/kubernetes-clusters'
import { logDrainContract } from './modules/log-drains'
import { logsContract } from './modules/logs'
import { meteringContract } from './modules/metering'
import { observabilityContract } from './modules/observability'
import {
    embeddedRegistryContract,
    projectRegistryContract,
} from './modules/registry'
import { requestsContract } from './modules/requests'
import {
    runtimeGovernanceContract,
    runtimeQuotaPolicyResolutionContract,
} from './modules/runtime-app/governance'
import { scheduleContract } from './modules/schedule'
import { scheduleExecutorsContract } from './modules/schedule-executors/contracts'
import { composeStacksContract } from './modules/docker/stacks/contracts'
import { secretRotationContract } from './modules/secret-rotation'
import {
    platformSecretsContract,
    secretsProviderContract,
} from './modules/secrets-providers'
import { storageProductContract } from './modules/storage'
import { webhookContract } from './modules/webhooks'

/**
 * The WHOLE runtime service, as one contract.
 *
 * ── WHY THIS EXISTS BESIDE THE PER-DOMAIN ROUTERS ───────────────────────────
 * A per-domain router (`userContract`, `analyticsContract`, …) is what the service
 * IMPLEMENTS. This is what a CLIENT binds: naming one contract for a service means a
 * caller cannot pair the wrong domain with the wrong service, and `BaseClient` can
 * hoist every procedure to the root from it.
 *
 * The keys are the namespaces the platform already uses, so a nested path
 * (`runtime.user.findById`) stays valid and matches the HTTP route.
 */
// An explicit annotation: the inferred router type crossed TS7056 once the deployment
// contract grew. The annotation keeps both namespaces typed without serialising the whole
// inference.
export const runtimeContract: {
    deployment: typeof deploymentContract
    metering: typeof meteringContract
    logDrains: typeof logDrainContract
    serviceVolumes: typeof serviceVolumeContract
    backups: typeof platformDbBackupContract
    backupDestinationAdapters: typeof backupDestinationAdapterContract
    buildServers: typeof buildServerContract
    builds: typeof buildsContract
    devSessions: typeof devSessionsContract
    projectRegistry: typeof projectRegistryContract
    requests: typeof requestsContract
    webhooks: typeof webhookContract
    secretsProviders: typeof secretsProviderContract
    platformSecrets: typeof platformSecretsContract
    docker: typeof dockerContract
    observability: typeof observabilityContract
    logs: typeof logsContract
    schedules: typeof scheduleContract
    storageProducts: typeof storageProductContract
    registry: typeof embeddedRegistryContract
    kubernetesClusters: typeof kubernetesClusterContract
    runbooks: typeof runbookContract
    secretRotation: typeof secretRotationContract
    edgeFunctions: typeof edgeFunctionContract
    cdn: typeof cdnContract
    runtimeGovernance: typeof runtimeGovernanceContract
    quotaPolicyResolution: typeof runtimeQuotaPolicyResolutionContract
    scheduleExecutors: typeof scheduleExecutorsContract
    stacks: typeof composeStacksContract
    platformPitr: typeof platformPitrContract
    releaseSafety: typeof releaseSafetyContract
    buildSandbox: typeof buildSandboxContract
} = oc.router({
    deployment: deploymentContract,
    metering: meteringContract,
    logDrains: logDrainContract,
    serviceVolumes: serviceVolumeContract,
    backups: platformDbBackupContract,
    backupDestinationAdapters: backupDestinationAdapterContract,
    buildServers: buildServerContract,
    builds: buildsContract,
    devSessions: devSessionsContract,
    projectRegistry: projectRegistryContract,
    requests: requestsContract,
    webhooks: webhookContract,
    secretsProviders: secretsProviderContract,
    platformSecrets: platformSecretsContract,
    docker: dockerContract,
    observability: observabilityContract,
    logs: logsContract,
    schedules: scheduleContract,
    storageProducts: storageProductContract,
    registry: embeddedRegistryContract,
    kubernetesClusters: kubernetesClusterContract,
    runbooks: runbookContract,
    secretRotation: secretRotationContract,
    edgeFunctions: edgeFunctionContract,
    cdn: cdnContract,
    runtimeGovernance: runtimeGovernanceContract,
    quotaPolicyResolution: runtimeQuotaPolicyResolutionContract,
    scheduleExecutors: scheduleExecutorsContract,
    stacks: composeStacksContract,
    platformPitr: platformPitrContract,
    releaseSafety: releaseSafetyContract,
    buildSandbox: buildSandboxContract,
})

/** A tiny router for clients that bind one procedure (the full router hits TS7056). */
export const runtimeImpactContract = oc.router({
    settingsImpact: deploymentSettingsImpactContract,
})

export type RuntimeContract = typeof runtimeContract
