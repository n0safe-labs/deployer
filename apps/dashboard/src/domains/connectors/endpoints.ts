'use client'

import { orpc } from '@/lib/orpc'

/**
 * The external-database connector domain endpoints.
 *
 * The `connectors` namespace is added to the composed bff contract by primary
 * integration (see H08 integration notes); until then this module references
 * the future `orpc.connectors` surface and is not mounted by a route.
 */
export const connectorsEndpoints = {
    list: orpc.connectors.list,
    get: orpc.connectors.get,
    create: orpc.connectors.create,
    update: orpc.connectors.update,
    delete: orpc.connectors.delete,
    test: orpc.connectors.test,
    query: orpc.connectors.query,
    history: orpc.connectors.history,
} as const

export type ConnectorsEndpoints = typeof connectorsEndpoints
