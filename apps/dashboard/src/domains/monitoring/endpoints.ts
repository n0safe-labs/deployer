'use client'

import { monitorsOrpc } from './client'

/**
 * Flat alias record for every `monitors.*` procedure.
 *
 * Wired through the domain client above; the primary can replace the aliases
 * with `orpc.monitors.*` after adding `monitorsContract` to
 * `packages/contracts/bff/index.ts` and regenerating the BFF snapshot/SDK.
 */
export const heartbeatMonitorEndpoints = {
    list: monitorsOrpc.list,
    get: monitorsOrpc.get,
    create: monitorsOrpc.create,
    update: monitorsOrpc.update,
    delete: monitorsOrpc.delete,
    pause: monitorsOrpc.pause,
    resume: monitorsOrpc.resume,
    revoke: monitorsOrpc.revoke,
    rotateToken: monitorsOrpc.rotateToken,
    history: monitorsOrpc.history,
    timeline: monitorsOrpc.timeline,
    status: monitorsOrpc.status,
} as const

export type HeartbeatMonitorEndpoints = typeof heartbeatMonitorEndpoints
