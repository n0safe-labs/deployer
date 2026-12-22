'use client'

import { orpc } from '@/lib/orpc'

/** The logs domain's oRPC endpoints, flat-aliased. Read-only: no mutations. */
export const logsEndpoints = {
    explore: orpc.logs.explore,
    stream: orpc.logs.stream,
    projectsList: orpc.projects.list,
} as const

export type LogsEndpoints = typeof logsEndpoints
