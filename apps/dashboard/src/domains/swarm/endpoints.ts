import { orpc } from '@/lib/orpc'

/**
 * The swarm domain's oRPC endpoints, flat-aliased.
 *
 * Two roots serve it: `fleet.imageScan` / `fleet.imageScanHistory` for the
 * image-scan screen (`hooks.ts`) and `network.*SwarmData` for the
 * secrets/configs screen (`swarm-data-hooks.ts`). `imageScan` is a streamed
 * procedure: it is aliased for its `.call` (the subscription the panel
 * subscribes to manually), not for query/mutation options.
 */
export const swarmEndpoints = {
    imageScan: orpc.fleet.imageScan,
    imageScanHistory: orpc.fleet.imageScanHistory,
    swarmData: orpc.network.swarmData,
    swarmDataCreate: orpc.network.createSwarmData,
    swarmDataRotate: orpc.network.rotateSwarmData,
    swarmDataRemove: orpc.network.removeSwarmData,
    swarmDataMount: orpc.network.mountSwarmData,
    swarmDataUnmount: orpc.network.unmountSwarmData,
} as const

export type SwarmEndpoints = typeof swarmEndpoints
