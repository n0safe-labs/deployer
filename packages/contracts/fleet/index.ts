// Public surface of @deployer/fleet-contracts.
//
// Owned by the fleet service: the service serves these procedures and
// nothing else, so the contract cannot drift from the implementation. The BFF
// composes this into its public router.

export * from './modules/cloud'
export * from './modules/cluster'
export * from './modules/events'
export * from './modules/git-providers'
export * from './modules/ingress'
export * from './modules/mesh'
export * from './modules/nodes'
export * from './modules/platform'
export * from './modules/provider-schema'
export * from './modules/previews'
export * from './modules/providers'
export * from './modules/reachability'
export * from './modules/secret'
export * from './modules/status-checks'
export * from './modules/failover-execution'
export * from './modules/node-telemetry'
export * from './modules/registry-mutations'
export * from './modules/acme-http01'
export * from './modules/cluster-setup'
export * from './modules/schema-compatibility'
export * from './modules/game-day-drills'
export * from './modules/drift-reconciliation'
export * from './modules/dr-replication'
export * from './modules/island-mode'
export * from './modules/build-members'

import { oc } from '@orpc/contract'

import { cloudContract } from './modules/cloud'
import { clusterContract } from './modules/cluster'
import { gitProvidersContract } from './modules/git-providers'
import { ingressContract } from './modules/ingress'
import { nodesContract } from './modules/nodes'
import { platformContract } from './modules/platform'
import { previewsContract } from './modules/previews'
import { providerSchemaContract } from './modules/provider-schema'
import { providersContract } from './modules/providers'
import { reachabilityContract } from './modules/reachability'
import { secretContract } from './modules/secret'
import { statusChecksContract } from './modules/status-checks'
import { failoverExecutionContract } from './modules/failover-execution'
import { nodeTelemetryContract } from './modules/node-telemetry'
import { registryMutationsContract } from './modules/registry-mutations'
import { acmeHttp01Contract } from './modules/acme-http01'
import { clusterSetupContract } from './modules/cluster-setup'
import { schemaCompatibilityContract } from './modules/schema-compatibility'
import { safeFaultDrillsContract } from './modules/game-day-drills'
import { driftReconciliationContract } from './modules/drift-reconciliation'
import { drReplicationContract } from './modules/dr-replication'
import { islandModeContract } from './modules/island-mode'
import { buildMembersContract } from './modules/build-members'

/**
 * The WHOLE fleet service, as one contract.
 *
 * ── WHY THIS EXISTS BESIDE THE PER-DOMAIN ROUTERS ───────────────────────────
 * A per-domain router (`userContract`, `analyticsContract`, …) is what the service
 * IMPLEMENTS. This is what a CLIENT binds: naming one contract for a service means a
 * caller cannot pair the wrong domain with the wrong service, and `BaseClient` can
 * hoist every procedure to the root from it.
 *
 * The keys are the namespaces the platform already uses, so a nested path
 * (`fleet.user.findById`) stays valid and matches the HTTP route.
 */
export const fleetServiceContract: {
    cloud: typeof cloudContract
    cluster: typeof clusterContract
    gitProviders: typeof gitProvidersContract
    ingress: typeof ingressContract
    nodes: typeof nodesContract
    platform: typeof platformContract
    providerSchema: typeof providerSchemaContract
    previews: typeof previewsContract
    providers: typeof providersContract
    reachability: typeof reachabilityContract
    secrets: typeof secretContract
    statusChecks: typeof statusChecksContract
    failoverExecution: typeof failoverExecutionContract
    nodeTelemetry: typeof nodeTelemetryContract
    registryMutations: typeof registryMutationsContract
    acmeHttp01: typeof acmeHttp01Contract
    clusterSetup: typeof clusterSetupContract
    schemaCompatibility: typeof schemaCompatibilityContract
    safeFaultDrills: typeof safeFaultDrillsContract
    driftReconciliation: typeof driftReconciliationContract
    drReplication: typeof drReplicationContract
    islandMode: typeof islandModeContract
    buildMembers: typeof buildMembersContract
} = oc.router({
    cloud: cloudContract,
    cluster: clusterContract,
    gitProviders: gitProvidersContract,
    ingress: ingressContract,
    nodes: nodesContract,
    platform: platformContract,
    providerSchema: providerSchemaContract,
    previews: previewsContract,
    providers: providersContract,
    reachability: reachabilityContract,
    secrets: secretContract,
    statusChecks: statusChecksContract,
    failoverExecution: failoverExecutionContract,
    nodeTelemetry: nodeTelemetryContract,
    registryMutations: registryMutationsContract,
    acmeHttp01: acmeHttp01Contract,
    clusterSetup: clusterSetupContract,
    schemaCompatibility: schemaCompatibilityContract,
    safeFaultDrills: safeFaultDrillsContract,
    driftReconciliation: driftReconciliationContract,
    drReplication: drReplicationContract,
    islandMode: islandModeContract,
    buildMembers: buildMembersContract,
})

export type FleetServiceContract = typeof fleetServiceContract
