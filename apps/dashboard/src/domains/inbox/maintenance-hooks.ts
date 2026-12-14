'use client'

import type { AttentionMaintenanceOverview } from '@deployer/bff-contracts/modules/attention'

import { useQuery } from '@/lib/query/tanstack'

import { maintenanceOrpc } from './maintenance-client'

export interface MaintenanceOverviewParams {
    serviceId?: string
    projectId?: string
}

/**
 * Active maintenance windows and the suppression policy, for the inbox strip
 * and a service page. No interval: it reads on open/focus, never on a timer.
 */
export function useMaintenanceOverview(params: MaintenanceOverviewParams = {}) {
    return useQuery({
        ...maintenanceOrpc.overview.queryOptions({
            input: {
                query: {
                    ...(params.serviceId === undefined
                        ? {}
                        : { serviceId: params.serviceId }),
                    ...(params.projectId === undefined
                        ? {}
                        : { projectId: params.projectId }),
                },
            },
        }),
    })
}

/** The windows currently in force, as the server answered (no client clock logic). */
export function activeWindows(overview: AttentionMaintenanceOverview) {
    return overview.windows
}
