'use client'

import { edgeOrpc } from './client'

/**
 * The edge-function oRPC procedures, flat by operation.
 *
 * `edgeOrpc` is created from the subpath `edgeContract` client, so every
 * procedure — reads and writes alike — already exists as a TanStack Query
 * util (`queryOptions`/`mutationOptions`/`key`/`call`); this record only
 * aliases them under the domain's own names.
 */
export const edgeEndpoints = {
    list: edgeOrpc.list,
    get: edgeOrpc.get,
    create: edgeOrpc.create,
    update: edgeOrpc.update,
    delete: edgeOrpc.delete,
    versions: edgeOrpc.versions,
    deploy: edgeOrpc.deploy,
    rollback: edgeOrpc.rollback,
    deployments: edgeOrpc.deployments,
} as const

export type EdgeEndpoints = typeof edgeEndpoints
