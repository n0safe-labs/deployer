'use client'

import { notFound } from 'next/navigation'
import { useCallback } from 'react'

import {
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
} from '@n0safe-labs/ui/components/shadcn/tabs'
import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { PageFrame } from '@/components/dashboard'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { useDockerLiveContainers } from '@/domains/docker/use-docker-live'
import {
    AuthDashboardDockerContainers,
    AuthDashboardDockerContainersContainerId,
} from '@/routes'
import { useParams, usePush } from '@/routes/hooks'

import { DockerCopyableId } from '../../_components/docker-copy-button'
import { useContainerInspect } from '../../_hooks/use-container-inspect'
import {
    containerDetailSearchSchema,
    isContainerTab,
} from '../_models/container-tab'
import { isLive, toContainerRow } from '../_utils/container-rows'

import { ContainerDetailActions } from './_components/container-detail-actions'
import { ContainerExecTab } from './_components/container-exec-tab'
import { ContainerFilesTab } from './_components/container-files-tab'
import { ContainerInspectTab } from './_components/container-inspect-tab'
import { ContainerLogsTab } from './_components/container-logs-tab'
import { ContainerOverviewTab } from './_components/container-overview-tab'

/**
 * One container: identity, output, shell, files, and the full inspect record.
 * Five tabs, all in `?tab=`, replacing the 13-tab modal that had no URL. The
 * container comes from the live store; its inspect record is a second read.
 * Unknown ids are a 404, not an empty shell.
 */
export function ContainerDetailView() {
    const params = useParams(AuthDashboardDockerContainersContainerId)
    const containerId = params.containerId
    const [query, setQuery] = useSafeQueryParamStatesFromZod(
        containerDetailSearchSchema,
        { history: 'push' }
    )
    const pushList = usePush(AuthDashboardDockerContainers)

    const live = useDockerLiveContainers({ debounceMs: 300 })
    const container = live.byId.get(containerId) ?? null
    const { detail, inspectDetail, isDetailLoading, inspectQuery } =
        useContainerInspect({ id: containerId, container })

    const { refetch: refetchLive } = live
    const { refetch: refetchInspect } = inspectQuery
    const refetchAll = useCallback(async () => {
        await Promise.all([refetchLive(), refetchInspect()])
    }, [refetchLive, refetchInspect])

    if (!detail) {
        if (isDetailLoading || live.lastSyncedAt === null)
            return (
                <PageFrame
                    template="detail"
                    eyebrow="Container"
                    title="Container"
                    shape="detail"
                />
            )
        if (inspectQuery.error)
            return (
                <PageFrame template="detail" eyebrow="Container" title="Container">
                    <PageError
                        title="Could not read this container"
                        message="The engine did not answer the inspect read. Retry keeps the current page."
                        details={inspectQuery.error.message}
                        onRetry={() => {
                            void refetchInspect()
                        }}
                    />
                </PageFrame>
            )
        notFound()
    }

    const row = toContainerRow(detail)
    const liveContainer = isLive(detail)

    return (
        <PageFrame
            template="detail"
            eyebrow="Container"
            title={detail.name}
            chips={[
                <Status
                    key="state"
                    model="container"
                    value={detail.status}
                    size="sm"
                />,
                detail.health === 'none' ? null : (
                    <Status
                        key="health"
                        model="containerHealth"
                        value={detail.health}
                        size="sm"
                    />
                ),
            ]}
            description={
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <DockerCopyableId
                        value={detail.id}
                        short={detail.id.slice(0, 12)}
                        label="container ID"
                    />
                    <span className="font-mono text-xs break-all">
                        {row.image}
                    </span>
                    <span>
                        Updated <Time iso={detail.updatedAt} />
                    </span>
                </span>
            }
            actions={
                <ContainerDetailActions
                    row={row}
                    onSettled={refetchAll}
                    onRemoved={() => {
                        pushList({})
                    }}
                />
            }
        >
            <Tabs
                value={query.tab}
                onValueChange={(value) => {
                    if (isContainerTab(value)) setQuery({ tab: value })
                }}
            >
                <div className="overflow-x-auto">
                    <TabsList variant="line" aria-label="Container sections">
                        <TabsTrigger value="overview">Overview</TabsTrigger>
                        <TabsTrigger value="logs">Logs</TabsTrigger>
                        <TabsTrigger value="exec">Command runner</TabsTrigger>
                        <TabsTrigger value="files">Files</TabsTrigger>
                        <TabsTrigger value="inspect">Inspect</TabsTrigger>
                    </TabsList>
                </div>
                <TabsContent value="overview" className="pt-4">
                    <ContainerOverviewTab
                        detail={detail}
                        inspectDetail={inspectDetail}
                        inspectLoading={inspectQuery.isLoading}
                    />
                </TabsContent>
                <TabsContent value="logs" className="pt-4">
                    <ContainerLogsTab
                        id={detail.id}
                        detail={detail}
                        isLive={liveContainer}
                    />
                </TabsContent>
                <TabsContent value="exec" className="pt-4">
                    <ContainerExecTab
                        id={detail.id}
                        isLive={liveContainer}
                        inspectDetail={inspectDetail}
                    />
                </TabsContent>
                <TabsContent value="files" className="pt-4">
                    <ContainerFilesTab
                        id={detail.id}
                        inspectDetail={inspectDetail}
                    />
                </TabsContent>
                <TabsContent value="inspect" className="pt-4">
                    <ContainerInspectTab
                        detail={detail}
                        inspectDetail={inspectDetail}
                        inspectLoading={inspectQuery.isLoading}
                        inspectError={inspectQuery.error}
                        onRetry={() => {
                            void refetchInspect()
                        }}
                    />
                </TabsContent>
            </Tabs>
        </PageFrame>
    )
}
