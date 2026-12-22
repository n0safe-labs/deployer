'use client'

import { orpc } from '@/lib/orpc'

/**
 * The external-database connector domain endpoints.
 *
 * All procedures live under the composed bff `connectors` namespace and are
 * consumed by the `/connectors` screen.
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
