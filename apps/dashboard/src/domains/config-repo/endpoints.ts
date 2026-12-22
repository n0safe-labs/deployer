'use client'

import { orpc } from '@/lib/orpc'

/** Flat alias record for every `configRepo.*` procedure the screen calls. */
export const configRepoEndpoints = {
    connections: orpc.configRepo.connections,
    connect: orpc.configRepo.connect,
    disconnect: orpc.configRepo.disconnect,
    status: orpc.configRepo.status,
    drift: orpc.configRepo.drift,
    plan: orpc.configRepo.plan,
    apply: orpc.configRepo.apply,
    rollback: orpc.configRepo.rollback,
    history: orpc.configRepo.history,
    managed: orpc.configRepo.managed,
    sync: orpc.configRepo.sync,
    publishPreview: orpc.configRepo.publishPreview,
    publish: orpc.configRepo.publish,
} as const

export type ConfigRepoEndpoints = typeof configRepoEndpoints
