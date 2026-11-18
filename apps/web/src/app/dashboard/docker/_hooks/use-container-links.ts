'use client'

import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import type { DockerContainerLinks } from '@deployer/contracts-entities'

import { dockerEndpoints } from '@/domains/docker/endpoints'

/**
 * Deployment/service/project behind one container, from the `linked` read.
 * The endpoint returns a page of containers with their links, so the row is
 * picked by id. `links` is null both while loading and when nothing is linked.
 */
export function useContainerLinks({
    id,
    serviceId,
    enabled,
}: {
    id: string
    serviceId: string | null | undefined
    enabled: boolean
}): {
    links: DockerContainerLinks | null
    isLoading: boolean
    error: Error | null
} {
    const query = useQuery({
        ...dockerEndpoints.containers.linked.queryOptions({
            input: {
                query: {
                    limit: 100,
                    offset: 0,
                    include: 'deployment.service.project',
                    ...(serviceId && serviceId !== 'unknown'
                        ? {
                              filter: {
                                  serviceId: {
                                      operator: 'eq' as const,
                                      value: serviceId,
                                  },
                              },
                          }
                        : {}),
                },
            },
        }),
        enabled,
    })

    const entity = useMemo(
        () => query.data?.data.find((item) => item.id === id) ?? null,
        [id, query.data]
    )

    return {
        links: entity?.links ?? null,
        isLoading: query.isLoading,
        error: query.error,
    }
}
