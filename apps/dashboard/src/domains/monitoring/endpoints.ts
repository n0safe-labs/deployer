'use client'

import { orpc } from '@/lib/orpc'

/**
 * Flat alias record for every `monitors.*` procedure.
 *
 * All procedures live under the composed bff `monitors` namespace and are
 * consumed by the `/monitoring/heartbeats` screen.
 */
export const heartbeatMonitorEndpoints = {
    list: orpc.monitors.list,
    get: orpc.monitors.get,
    create: orpc.monitors.create,
    update: orpc.monitors.update,
    delete: orpc.monitors.delete,
    pause: orpc.monitors.pause,
    resume: orpc.monitors.resume,
    revoke: orpc.monitors.revoke,
    rotateToken: orpc.monitors.rotateToken,
    history: orpc.monitors.history,
    timeline: orpc.monitors.timeline,
    status: orpc.monitors.status,
} as const

export type HeartbeatMonitorEndpoints = typeof heartbeatMonitorEndpoints
