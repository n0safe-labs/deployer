'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat alias record for every operation the fleet hooks (hooks,
 * kubernetes-hooks, mesh-hooks, provision-hooks, swarm-hooks) call.
 * The `kubernetes*`, `mesh*`, `network*` and `provisioning*` keys keep
 * their namespace prefix so the flat record stays collision-free.
 */
export const fleetEndpoints = {
    overview: orpc.fleet.overview,
    node: orpc.fleet.node,
    admissions: orpc.fleet.admissions,
    membership: orpc.fleet.membership,
    containers: orpc.fleet.containers,
    containerLogs: orpc.fleet.containerLogs,
    images: orpc.fleet.images,
    volumes: orpc.fleet.volumes,
    activity: orpc.fleet.activity,
    activityStream: orpc.fleet.activityStream,
    nodeEvacuation: orpc.fleet.nodeEvacuation,
    changeNode: orpc.fleet.changeNode,
    updateNode: orpc.fleet.updateNode,
    setCapacity: orpc.fleet.setCapacity,
    saveAllocation: orpc.fleet.saveAllocation,
    deleteAllocation: orpc.fleet.deleteAllocation,
    resolveAdmission: orpc.fleet.resolveAdmission,
    issueJoinToken: orpc.fleet.issueJoinToken,
    revokeJoinToken: orpc.fleet.revokeJoinToken,
    issueGuest: orpc.fleet.issueGuest,
    revokeGuest: orpc.fleet.revokeGuest,
    retryOverlay: orpc.fleet.retryOverlay,
    containerAction: orpc.fleet.containerAction,
    removeVolume: orpc.fleet.removeVolume,
    pullImage: orpc.fleet.pullImage,
    pruneImages: orpc.fleet.pruneImages,
    triggerNodeEvacuation: orpc.fleet.triggerNodeEvacuation,
    swarmServices: orpc.fleet.swarmServices,
    swarmService: orpc.fleet.swarmService,
    swarmNetworks: orpc.fleet.swarmNetworks,
    swarmEvents: orpc.fleet.swarmEvents,
    scaleSwarmService: orpc.fleet.scaleSwarmService,
    rollbackSwarmService: orpc.fleet.rollbackSwarmService,
    removeSwarmService: orpc.fleet.removeSwarmService,
    kubernetesList: orpc.kubernetes.list,
    kubernetesCreate: orpc.kubernetes.create,
    kubernetesUpdate: orpc.kubernetes.update,
    kubernetesRemove: orpc.kubernetes.remove,
    kubernetesProbe: orpc.kubernetes.probe,
    meshPeers: orpc.mesh.peers,
    meshLocal: orpc.mesh.local,
    meshLookup: orpc.mesh.lookup,
    meshTopologyStream: orpc.mesh.topologyStream,
    networkReachability: orpc.network.reachability,
    networkProbeReachability: orpc.network.probeReachability,
    networkSetReachabilityConfig: orpc.network.setReachabilityConfig,
    provisioningOverview: orpc.provisioning.overview,
    provisioningOptions: orpc.provisioning.options,
    provisioningCreateAccount: orpc.provisioning.createAccount,
    provisioningUpdateAccount: orpc.provisioning.updateAccount,
    provisioningDeleteAccount: orpc.provisioning.deleteAccount,
    provisioningValidateAccount: orpc.provisioning.validateAccount,
    provisioningCreateServer: orpc.provisioning.createServer,
    provisioningDestroyServer: orpc.provisioning.destroyServer,
    provisioningReconcile: orpc.provisioning.reconcile,
} as const

export type FleetEndpoints = typeof fleetEndpoints
