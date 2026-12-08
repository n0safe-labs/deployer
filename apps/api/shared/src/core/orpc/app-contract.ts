/**
 * The full API contract, composed from its modules.
 *
 * the per-service contract packages deliberately do not export a combined
 * router: the inferred type of a 23-module router exceeds TypeScript's
 * declaration serialization limit (TS7056), so it cannot live in a package
 * that emits declarations. Applications compose it locally instead — this file is the
 * single composition point for `apps/api`, and apps never emit declarations,
 * so the type is never serialized.
 *
 * Keep the entry list in sync with `packages/contracts/api/modules/index.ts`.
 */

import { oc } from '@orpc/contract'

import { bffTemplateContract, setupContract } from '@deployer/bff-contracts'
import {
    providerSchemaContract,
    nodesContract,
    reachabilityContract,
    providersContract,
    meshContract,
    clusterContract,
    platformContract,
} from '@deployer/fleet-contracts'
import { healthContract } from '@deployer/health-contracts'
import {
    userContract,
    pushContract,
    analyticsContract,
} from '@deployer/identity-contracts'
import {
    domainContract,
    projectContract,
    serviceContract,
    servicePreviewTopologyContract,
} from '@deployer/project-contracts'
import {
    databaseContract,
    deploymentContract,
    dockerContract,
} from '@deployer/runtime-contracts'

export const appContract = oc.router({
    user: userContract,
    health: healthContract,
    push: pushContract,
    domain: domainContract,
    project: projectContract,
    service: serviceContract,
    servicePreviewTopology: servicePreviewTopologyContract,
    database: databaseContract,
    deployment: deploymentContract,
    analytics: analyticsContract,
    providerSchema: providerSchemaContract,
    template: bffTemplateContract,
    docker: dockerContract,
    setup: setupContract,
    // Node-scoped surface: fleet servers, per-node allocations, admission.
    nodes: nodesContract,
    reachability: reachabilityContract,
    providers: providersContract,
    // Public mesh surface: info + management endpoints. The mesh-to-mesh
    // transport endpoints (meshInternalContract) are intentionally NOT here —
    // they are only callable inside the mesh.
    mesh: meshContract,
    // API-centric platform surface: web app-instance registration/heartbeat
    // plus operator management of the managed web app.
    platform: platformContract,
    // Swarm cluster surface: snapshot, fleet inventory, master, node labels.
    cluster: clusterContract,
    // The resource-dispatcher catch-all (POST /mesh/:entityKey/:methodName)
    // remains reachable via the MeshResourceController. It is NOT part of the
    // public app contract either — the cross-node caller uses it directly.
})

export type AppContract = typeof appContract
