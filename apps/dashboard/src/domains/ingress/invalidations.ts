'use client'

import { defineInvalidations } from '@/lib/query/invalidation/invalidation'

import { ingressEndpoints } from './endpoints'

/**
 * Every ingress write used to invalidate the whole `ingress` namespace:
 * the middleware list, a definition and its values, the chains, the
 * routes, the kinds catalogue, the compiled lane documents and the
 * snapshots. That full read set is declared per mutation here.
 * `preview` and `chainsPreview` deliberately have no entry: they are
 * computations whose answer is shown in place, never stored reads.
 */
export const ingressInvalidations = defineInvalidations(ingressEndpoints, {
    create: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    update: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    remove: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    upsertValue: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    deleteValue: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    chainsCreate: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    chainsUpdate: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    chainsRemove: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    routesCreate: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    routesUpdate: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    routesRemove: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
    publish: ({ keys }) => [
        keys.kinds(),
        keys.list(),
        keys.values(),
        keys.chainsList(),
        keys.routesList(),
        keys.compiled(),
        keys.snapshots(),
    ],
})
