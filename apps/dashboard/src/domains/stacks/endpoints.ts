'use client'

import { orpc } from '@/lib/orpc'

/** The compose stack procedures, flat by operation. */
export const stacksEndpoints = {
    list: orpc.stacks.list,
    get: orpc.stacks.get,
    create: orpc.stacks.create,
    adopt: orpc.stacks.adopt,
    update: orpc.stacks.update,
    up: orpc.stacks.up,
    down: orpc.stacks.down,
    redeploy: orpc.stacks.redeploy,
    status: orpc.stacks.status,
    logs: orpc.stacks.logs,
    operations: orpc.stacks.operations,
    gitSync: orpc.stacks.gitSync,
} as const

export type StacksEndpoints = typeof stacksEndpoints
