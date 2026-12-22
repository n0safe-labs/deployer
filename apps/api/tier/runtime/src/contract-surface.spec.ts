import { readdirSync } from 'node:fs'
import path from 'node:path'

import { oc } from '@orpc/contract'
import { describe, expect, it } from 'vitest'

import {
    buildSandboxContract,
    buildServerContract,
    buildsContract,
    databaseContract,
    runtimeGovernanceContract,
    runtimeQuotaPolicyResolutionContract,
    deploymentContract,
    deploymentPeerContract,
    devSessionsContract,
    embeddedRegistryContract,
    kubernetesClusterContract,
    logDrainContract,
    logsContract,
    meteringContract,
    platformDbBackupContract,
    platformPitrContract,
    previewGatewayStateContract,
    previewGatewayWakeContract,
    projectRegistryContract,
    runtimeImpactContract,
    runbookContract,
    secretRotationContract,
    edgeFunctionContract,
    cdnContract,
    dockerContract,
    observabilityContract,
    releaseSafetyContract,
    scheduleContract,
    scheduleExecutorsContract,
    serviceVolumeContract,
} from '@deployer/runtime-contracts'
import { composeStacksContract } from '@deployer/runtime-contracts/modules/docker/stacks/contracts'
import { runtimeDomainAppContract } from '@deployer/runtime-app-contracts'
import { databaseBranchContract } from '@deployer/runtime-contracts/modules/database/branching'
import { backupDestinationAdapterContract } from '@deployer/runtime-contracts/modules/backup-destinations'
import { requestsContract } from '@deployer/runtime-contracts/modules/requests'
import {
    platformSecretsContract,
    secretsProviderContract,
} from '@deployer/runtime-contracts/modules/secrets-providers'
import { storageBucketContract } from '@deployer/runtime-contracts/modules/storage-buckets'
import { storageProductContract } from '@deployer/runtime-contracts/modules/storage'
import { webhookContract } from '@deployer/runtime-contracts/modules/webhooks'
import {
    collectControllerRoutes,
    collectContractRoutes,
    routeKey,
} from '@deployer/shared/e2e-harness/contract-surface'

/**
 * The runtime service serves its contract — every procedure, and nothing else.
 *
 * See `apps/api/tier/project/src/contract-surface.spec.ts` for why the contract is
 * composed here and why the gap list shrinks in both directions.
 */
const contract = oc.router({
    buildSandbox: buildSandboxContract,
    buildServers: buildServerContract,
    builds: buildsContract,
    devSessions: devSessionsContract,
    projectRegistry: projectRegistryContract,
    deployment: deploymentContract,
    metering: meteringContract,
    logDrains: logDrainContract,
    logs: logsContract,
    docker: dockerContract,
    database: databaseContract,
    databaseBranches: databaseBranchContract,
    observability: observabilityContract,
    schedules: scheduleContract,
    registry: embeddedRegistryContract,
    kubernetesClusters: kubernetesClusterContract,
    runbooks: runbookContract,
    secretRotation: secretRotationContract,
    edgeFunctions: edgeFunctionContract,
    cdn: cdnContract,
    deploymentPeer: deploymentPeerContract,
    serviceVolumes: serviceVolumeContract,
    backups: platformDbBackupContract,
    platformPitr: platformPitrContract,
    releaseSafety: releaseSafetyContract,
    backupDestinationAdapters: backupDestinationAdapterContract,
    previewGatewayState: previewGatewayStateContract,
    previewGatewayWake: previewGatewayWakeContract,
    settingsImpact: runtimeImpactContract,
    requests: requestsContract,
    webhooks: webhookContract,
    secretsProviders: secretsProviderContract,
    platformSecrets: platformSecretsContract,
    runtimeAppDomain: runtimeDomainAppContract,
    storageBuckets: storageBucketContract,
    storageProducts: storageProductContract,
    runtimeGovernance: runtimeGovernanceContract,
    runtimeQuotaPolicyResolution: runtimeQuotaPolicyResolutionContract,
    scheduleExecutors: scheduleExecutorsContract,
    stacks: composeStacksContract,
})

/** Procedures the contract promises and this service does not implement yet. */
const KNOWN_GAPS: readonly string[] = []

/** Routes the service serves with no contract yet. Each entry is a decision with a reason. */
const KNOWN_UNCONTRACTED: readonly string[] = [
    // H04: public signed webhook receiver (raw bytes, plain Nest route).
    'POST /app-webhooks/inbound/{}',
    // H04: node-signed gateway app-instance token verifier.
    'POST /app/v1/runtime/gateway/app-instance/verify',
    // H08: OTLP/HTTP trace ingestion plain route (OTLP exporters, not oRPC).
    'POST /observability/otlp/v1/traces',
]

const controllerFiles = (
    readdirSync(import.meta.dirname, { recursive: true }) as string[]
).filter((file) => file.endsWith('.controller.ts'))

// `import.meta.glob` is Vite-only; Bun's test runtime does not transform it.
const controllers = (
    await Promise.all(
        controllerFiles.map(
            (file) => import(path.join(import.meta.dirname, file))
        )
    )
)
    .flatMap((module) => Object.values(module))
    .filter(
        (value): value is { readonly prototype: object } =>
            typeof value === 'function'
    )

const served = new Set(collectControllerRoutes(controllers).map(routeKey))
const promised = new Map(
    collectContractRoutes(contract).map((route) => [
        routeKey(route),
        route.name,
    ])
)

describe('the runtime service contract surface', () => {
    it('really walked both sides', () => {
        expect(controllers.length).toBeGreaterThan(2)
        expect(promised.size).toBeGreaterThan(80)
    })

    it('implements every contracted procedure, except the listed gaps', () => {
        const missing = [...promised]
            .filter(([key]) => !served.has(key))
            .map(([key, name]) => `${key} (${name})`)
            .sort()

        expect(
            missing,
            'a contracted procedure with no @Implement answers 404'
        ).toEqual([...KNOWN_GAPS].sort())
    })

    it('serves no route the contract does not declare', () => {
        const extra = [...served].filter((key) => !promised.has(key)).sort()

        expect(
            extra,
            'a served route the contract dropped: its client can no longer reach it'
        ).toEqual([...KNOWN_UNCONTRACTED].sort())
    })
})
