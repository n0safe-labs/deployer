'use client'

/**
 * The real reads behind the service Health and Components tabs.
 *
 * Both answer from the BFF: the declared check/processes/ports from the service row, the
 * observed containers and deployment outcomes from the runtime. There is no sample fallback.
 * A source that did not answer is named in `notChecked` / `denied`, and history that the
 * platform does not store is reported as such by the payload, never drawn from a seed.
 */

import { keepPreviousData } from '@tanstack/react-query'

import { orpc } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/** The declared check, current container health and recent deployment outcomes. */
export function useServiceHealth(serviceId: string) {
    return useQuery({
        ...orpc.serviceHealth.health.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}

/** The processes, port mappings and containers of the service. */
export function useServiceComponents(serviceId: string) {
    return useQuery({
        ...orpc.serviceHealth.components.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}
