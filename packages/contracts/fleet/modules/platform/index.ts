import { oc } from '@orpc/contract'

import {
    registerAppInstanceContract,
    heartbeatAppInstanceContract,
    listAppInstancesContract,
    revokeAppInstanceContract,
    rotateAppInstanceContract,
    getManagedWebStateContract,
    getManagedWebAccessContract,
    toggleManagedWebContract,
    restartManagedWebContract,
    setManagedWebOriginContract,
    enableManagedWebTunnelContract,
    disableManagedWebTunnelContract,
} from './platform.contract'

export * from './platform.contract'

/**
 * Platform contract group — api-centric deployment surface.
 * Ops carry their full paths (no prefix here to avoid duplication).
 */
export const platformContract = oc.router({
    registerAppInstance: registerAppInstanceContract,
    heartbeatAppInstance: heartbeatAppInstanceContract,
    listAppInstances: listAppInstancesContract,
    revokeAppInstance: revokeAppInstanceContract,
    rotateAppInstance: rotateAppInstanceContract,
    getManagedWebState: getManagedWebStateContract,
    getManagedWebAccess: getManagedWebAccessContract,
    toggleManagedWeb: toggleManagedWebContract,
    restartManagedWeb: restartManagedWebContract,
    setManagedWebOrigin: setManagedWebOriginContract,
    enableManagedWebTunnel: enableManagedWebTunnelContract,
    disableManagedWebTunnel: disableManagedWebTunnelContract,
})

export type PlatformContract = typeof platformContract
