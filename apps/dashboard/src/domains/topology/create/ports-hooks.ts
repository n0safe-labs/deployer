'use client'

import { keepPreviousData } from '@tanstack/react-query'

import type { ServicePortProtocol } from '@deployer/bff-contracts'

import { useQuery } from '@/lib/query/tanstack'

import { topologyEndpoints } from '../endpoints'

/**
 * The real reads of the service Ports tab.
 *
 * Both answer from the BFF: declared ports from the service row, detected ports
 * from the runtime's containers. There is no sample fallback — a source that did
 * not answer is named in the payload's `notChecked` / `denied`, and the screen
 * says so instead of drawing a plausible port.
 */

export function useServicePorts(
    serviceId: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...topologyEndpoints.servicePorts.queryOptions({
            input: { params: { serviceId } },
        }),
        placeholderData: keepPreviousData,
        enabled: options.enabled ?? serviceId !== '',
    })
}

export function useServicePortProcesses(
    serviceId: string,
    containerPort: number | null,
    protocol: ServicePortProtocol,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...topologyEndpoints.servicePortProcesses.queryOptions({
            input: {
                params: { serviceId },
                query: { containerPort: containerPort ?? 1, protocol },
            },
        }),
        placeholderData: keepPreviousData,
        enabled:
            (options.enabled ?? true) &&
            serviceId !== '' &&
            containerPort !== null,
    })
}
