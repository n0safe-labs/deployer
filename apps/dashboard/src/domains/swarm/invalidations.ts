import { defineInvalidations } from '@/lib/query/invalidation/invalidation'
import { orpc } from '@/lib/orpc'

import { swarmEndpoints } from './endpoints'

/** Every swarm-data write moves the network scope the list reads from. */
const NETWORK_KEYS = () => [orpc.network.key()]

export const swarmInvalidations = defineInvalidations(swarmEndpoints, {
    swarmDataCreate: NETWORK_KEYS,
    swarmDataRotate: NETWORK_KEYS,
    swarmDataRemove: NETWORK_KEYS,
    swarmDataMount: NETWORK_KEYS,
    swarmDataUnmount: NETWORK_KEYS,
})
