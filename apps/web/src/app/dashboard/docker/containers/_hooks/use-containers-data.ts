'use client'

import { useCallback, useDeferredValue, useMemo, useState } from 'react'

import type { DockerContainer } from '@deployer/contracts-entities'

import {
    useDockerLiveContainers,
    useDockerLiveImages,
} from '@/domains/docker/use-docker-live'

import { useContainerLiveMetrics } from '../../_hooks/use-container-live-metrics'
import {
    applyLiveMetrics,
    imageRef,
    toContainerRow,
} from '../_utils/container-rows'

import type { ContainerRow } from '../_models/container-list.model'

/**
 * Live container inventory for this node: SSE-driven store reconciled from the
 * engine, projected to table rows, with the metrics writer's latest reading
 * overlaid on the rows that have one. Projection runs on a deferred value so a
 * burst of stream events never blocks interaction.
 */
export function useContainersData(): {
    rows: ContainerRow[]
    entityById: ReadonlyMap<string, DockerContainer>
    /** True until the first snapshot arrived (an empty node is NOT loading). */
    isLoading: boolean
    hasError: boolean
    /** The reason the engine could not be read (null while healthy). */
    error: Error | null
    /** When the last successful snapshot landed (null before the first). */
    lastSyncedAt: Date | null
    isRefreshing: boolean
    refetch: () => Promise<void>
} {
    const live = useDockerLiveContainers({ debounceMs: 200 })
    const images = useDockerLiveImages({ debounceMs: 500 })
    const metrics = useContainerLiveMetrics()
    const [isRefreshing, setIsRefreshing] = useState(false)

    const deferredContainers = useDeferredValue(live.data)
    const deferredImages = useDeferredValue(images.data)

    const rows = useMemo(() => {
        const refs = new Map(
            deferredImages.map((image) => [image.id, imageRef(image)])
        )
        return applyLiveMetrics(
            deferredContainers.map((container) =>
                toContainerRow(container, refs)
            ),
            metrics.byContainerId
        )
    }, [deferredContainers, deferredImages, metrics.byContainerId])

    const { refetch: refetchContainers } = live
    const { refetch: refetchImages } = images
    const refetch = useCallback(async () => {
        setIsRefreshing(true)
        try {
            await Promise.all([refetchContainers(), refetchImages()])
        } finally {
            setIsRefreshing(false)
        }
    }, [refetchContainers, refetchImages])

    return {
        rows,
        entityById: live.byId,
        isLoading:
            live.data.length === 0 &&
            live.lastSyncedAt === null &&
            live.status !== 'error',
        hasError: live.status === 'error',
        error: live.error,
        lastSyncedAt: live.lastSyncedAt,
        isRefreshing,
        refetch,
    }
}
