'use client'

import { useMemo } from 'react'

import { EmptyState, PageFrame, ScopeLabel } from '@/components/dashboard'
import {
    useDockerContainerList,
    useDockerImageList,
    useDockerRuntimeActivityList,
    useDockerRuntimeSseState,
} from '@/domains/docker/hooks'
import { useDockerLiveRefetch } from '@/domains/docker/use-docker-live'
import { AuthDashboardDockerContainers } from '@/routes'

import { useDockerNode } from './_components/docker-node-context'
import { AttentionBand } from './_components/overview/attention-band'
import { EngineStatusBand } from './_components/overview/engine-status-band'
import { EventTailBand } from './_components/overview/event-tail-band'
import { PressureBand } from './_components/overview/pressure-band'
import { WorkloadsBand } from './_components/overview/workloads-band'
import {
    DOCKER_OVERVIEW_IMAGES_INPUT,
    DOCKER_OVERVIEW_LIST_INPUT,
    deriveAttention,
    deriveWorkloads,
    summarizeImages,
} from './_utils/overview'

const TITLE = 'Docker engine'
const DESCRIPTION =
    "The engine serving this dashboard: whether the daemon answers, what it stores, what needs attention and what it is running."

const CONTAINER_LIVE_EVENTS = [
    'create',
    'update',
    'destroy',
    'die',
    'start',
    'stop',
    'restart',
    'kill',
    'pause',
    'unpause',
    'rename',
    'attach',
    'detach',
] as const

/** Same frame, no header bones: the title is painted before the reads land. */
export function DockerSkeleton() {
    return (
        <PageFrame
            template="overview"
            eyebrow="Node engine"
            title={TITLE}
            description={DESCRIPTION}
            shape="detail"
            rows={3}
        />
    )
}

/**
 * `/dashboard/docker` — five bands read top-down: is the daemon alive, is there
 * disk headroom, what needs attention, what is running, what just happened.
 *
 * Two inventory reads feed it (containers, images) plus the event tail. The
 * engine's own version/disk are not exposed by the API yet, so those fields
 * render `—` with a reason instead of a derived number.
 */
export function DockerView() {
    const { nodeName } = useDockerNode()
    const containerQuery = useDockerContainerList(DOCKER_OVERVIEW_LIST_INPUT)
    const imageQuery = useDockerImageList(DOCKER_OVERVIEW_IMAGES_INPUT)
    const activityQuery = useDockerRuntimeActivityList({
        query: { limit: 5, offset: 0 },
    })
    const { status: streamStatus } = useDockerRuntimeSseState()

    useDockerLiveRefetch({
        on: { container: [...CONTAINER_LIVE_EVENTS] },
        onData: () => {
            void containerQuery.refetch()
            void imageQuery.refetch()
        },
        debounceMs: 1000,
    })

    const containers = useMemo(
        () => containerQuery.data?.data ?? [],
        [containerQuery.data]
    )
    const images = useMemo(
        () => imageQuery.data?.data ?? [],
        [imageQuery.data]
    )
    const events = useMemo(
        () => activityQuery.data?.data ?? [],
        [activityQuery.data]
    )

    const attention = useMemo(() => deriveAttention(containers), [containers])
    const workloads = useMemo(() => deriveWorkloads(containers), [containers])
    const pressure = useMemo(
        () => summarizeImages(images, imageQuery.data?.meta.total),
        [imageQuery.data]
    )

    const readError = containerQuery.error
    const lastReadAt =
        containerQuery.dataUpdatedAt > 0 ? containerQuery.dataUpdatedAt : null
    // "Empty" is only a claim a successful read can make.
    const inventoryLoaded = !readError && containerQuery.data !== undefined
    const inventoryEmpty = inventoryLoaded && containers.length === 0

    return (
        <PageFrame
            template="overview"
            eyebrow="Node engine"
            title={TITLE}
            description={DESCRIPTION}
            chips={[<ScopeLabel key="node" scope="node" nodeName={nodeName} />]}
        >
            <EngineStatusBand
                nodeName={nodeName}
                containerTotal={containerQuery.data?.meta.total ?? null}
                lastReadAt={lastReadAt}
                streamStatus={streamStatus}
                readError={readError}
                onRetry={() => {
                    void containerQuery.refetch()
                }}
                isRetrying={containerQuery.isFetching}
            />

            {inventoryEmpty ? (
                <EmptyState
                    title="No containers on this node"
                    reason="Containers appear once a deployment runs on this engine."
                    action={{
                        label: 'All containers',
                        href: AuthDashboardDockerContainers(),
                    }}
                />
            ) : null}

            {inventoryLoaded && !inventoryEmpty ? (
                <>
                    <PressureBand pressure={pressure} />
                    <AttentionBand rows={attention} />
                    <WorkloadsBand rows={workloads} />
                    <EventTailBand
                        events={events}
                        total={activityQuery.data?.meta.total ?? events.length}
                    />
                </>
            ) : null}
        </PageFrame>
    )
}
