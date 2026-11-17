import { defineInvalidations } from '@/domains/shared/helpers'

import { clusterEndpoints } from './endpoints'

export const clusterInvalidations = defineInvalidations(clusterEndpoints, {
    updateNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
    drainNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
    activateNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
    pauseNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
    promoteNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
    demoteNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
    removeNode: ({ keys }) => [
        keys.listNodes({ input: { includeDown: false } }),
        keys.listNodes({ input: { includeDown: true } }),
        keys.getMaster({ input: {} }),
    ],
})
