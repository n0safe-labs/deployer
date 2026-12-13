'use client'

import { orpc } from '@/lib/orpc'

/** Flat alias record for every operation the ingress hooks call. */
export const ingressEndpoints = {
    kinds: orpc.ingress.kinds,
    list: orpc.ingress.list,
    values: orpc.ingress.values,
    create: orpc.ingress.create,
    update: orpc.ingress.update,
    remove: orpc.ingress.remove,
    upsertValue: orpc.ingress.upsertValue,
    deleteValue: orpc.ingress.deleteValue,
    preview: orpc.ingress.preview,
    chainsList: orpc.ingress.chains.list,
    chainsCreate: orpc.ingress.chains.create,
    chainsUpdate: orpc.ingress.chains.update,
    chainsRemove: orpc.ingress.chains.remove,
    chainsPreview: orpc.ingress.chains.preview,
    routesList: orpc.ingress.routes.list,
    routesCreate: orpc.ingress.routes.create,
    routesUpdate: orpc.ingress.routes.update,
    routesRemove: orpc.ingress.routes.remove,
    compiled: orpc.ingress.compiled,
    snapshots: orpc.ingress.snapshots,
    publish: orpc.ingress.publish,
} as const

export type IngressEndpoints = typeof ingressEndpoints
