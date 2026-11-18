'use client'

import { useMemo, useState } from 'react'

import { PageSkeleton } from '@/components/dashboard/Skeletons'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useDockerContainerList } from '@/domains/docker/hooks'
import { AuthDashboardProjectsProjectIdServicesServiceIdLogs } from '@/routes'
import { useParams } from '@/routes/hooks'

import {
    InlineError,
    SectionHeading,
} from '../../../../_components/workload/WorkloadStates'

import { ServiceEventsTab } from './_components/service-events-tab'
import { ServiceOutputTab } from './_components/service-output-tab'
import {
    serviceContainersInput,
    serviceDeploymentsInput,
} from './_utils/log-queries'

import type {
    DeploymentLite,
    DockerContainerLite,
} from './_utils/service-activity'
import type { ReactNode } from 'react'

type LogsTab = 'output' | 'events'

/**
 * Service → Logs.
 *
 * `Output` is the real thing (container stdout/stderr and the latest run's
 * build log). `Events` keeps the platform's status timeline, which used to be
 * the only pane here and was easily mistaken for process output.
 */
export function DashboardServiceLogsView() {
    const params = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdLogs
    )
    const projectId = params.projectId
    const serviceId = params.serviceId
    const [tab, setTab] = useState<LogsTab>('output')

    const {
        data: deploymentData,
        isLoading: deploymentLoading,
        error: deploymentError,
        refetch: refetchDeployments,
    } = useDeploymentList(serviceDeploymentsInput(serviceId))
    const {
        data: containerData,
        isLoading: containerLoading,
        error: containerError,
        refetch: refetchContainers,
    } = useDockerContainerList(serviceContainersInput(projectId, serviceId))

    const containers = useMemo(
        () =>
            ((containerData?.data ?? []) as DockerContainerLite[])
                .filter(
                    (container) =>
                        container.projectId === projectId &&
                        container.serviceId === serviceId
                )
                .sort((left, right) => left.name.localeCompare(right.name)),
        [containerData?.data, projectId, serviceId]
    )

    const deployments = useMemo(
        () =>
            ((deploymentData?.data ?? []) as DeploymentLite[]).filter(
                (deployment) => deployment.serviceId === serviceId
            ),
        [deploymentData?.data, serviceId]
    )

    if (deploymentLoading || containerLoading) {
        return (
            <PageSkeleton
                label="Loading service logs"
                blocks={1}
                withStrip={false}
            />
        )
    }

    if (deploymentError) {
        return (
            <InlineError
                title="Could not load service logs"
                error={deploymentError}
                onRetry={() => void refetchDeployments()}
            />
        )
    }

    return (
        <div className="space-y-5">
            <SectionHeading
                title="Logs"
                description="Process output from the service's replicas, and the build log of its latest deployment."
            />

            <div
                role="tablist"
                aria-label="Log source"
                className="border-border/60 flex items-center gap-1 border-b"
            >
                <TabButton
                    active={tab === 'output'}
                    onClick={() => {
                        setTab('output')
                    }}
                >
                    Output
                </TabButton>
                <TabButton
                    active={tab === 'events'}
                    onClick={() => {
                        setTab('events')
                    }}
                >
                    Events
                </TabButton>
            </div>

            {tab === 'output' ? (
                <ServiceOutputTab
                    containers={containers}
                    deployments={deployments}
                    containersLoading={containerLoading}
                    containersError={containerError}
                    onRetryContainers={() => {
                        void refetchContainers()
                    }}
                />
            ) : (
                <ServiceEventsTab />
            )}
        </div>
    )
}

function TabButton({
    active,
    onClick,
    children,
}: {
    active: boolean
    onClick: () => void
    children: ReactNode
}) {
    return (
        <button
            type="button"
            role="tab"
            aria-selected={active}
            onClick={onClick}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                active
                    ? 'border-primary text-foreground'
                    : 'text-muted-foreground hover:text-foreground border-transparent'
            }`}
        >
            {children}
        </button>
    )
}
