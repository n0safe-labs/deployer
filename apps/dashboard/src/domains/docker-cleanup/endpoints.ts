'use client'

import { orpc } from '@/lib/orpc'

/** The docker-cleanup oRPC procedures, flat by operation. */
export const dockerCleanupEndpoints = {
    policy: orpc.dockerCleanup.policy,
    updatePolicy: orpc.dockerCleanup.updatePolicy,
    status: orpc.dockerCleanup.status,
    run: orpc.dockerCleanup.run,
    runs: orpc.dockerCleanup.runs,
    runDetail: orpc.dockerCleanup.runDetail,
} as const

export type DockerCleanupEndpoints = typeof dockerCleanupEndpoints
