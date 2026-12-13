'use client'

/**
 * The real reads behind the service Health and Components tabs.
 *
 * Both answer from the BFF: the declared check/processes/ports from the service row, the
 * observed containers and deployment outcomes from the runtime. There is no sample fallback.
 * A source that did not answer is named in `notChecked` / `denied`; `historyStored` says
 * whether the probe store answered, and a failed read is never drawn from a seed.
 */

import { keepPreviousData } from '@tanstack/react-query'

import { useQuery } from '@/lib/query/tanstack'

import { serviceConfigEndpoints } from '../endpoints'

/** The declared check, current container health and recent deployment outcomes. */
export function useServiceHealth(serviceId: string) {
    return useQuery({
        ...serviceConfigEndpoints.health.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}

/** The processes, port mappings and containers of the service. */
export function useServiceComponents(serviceId: string) {
    return useQuery({
        ...serviceConfigEndpoints.components.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: serviceId !== '',
    })
}
