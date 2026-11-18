'use client'

import { useParams, useSelectedLayoutSegment } from 'next/navigation'
import { useMemo } from 'react'

import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import { PageHeader } from '@/components/dashboard'
import { EmptyState } from '@/components/dashboard/EmptyState'
import { PageBody } from '@/components/dashboard/PageBody'
import { PageError } from '@/components/dashboard/PageStates'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useDockerContainerList } from '@/domains/docker/hooks'
import {
    useProject,
    useProjectServiceEnvironmentLinks,
} from '@/domains/project/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useService } from '@/domains/service/hooks'
import {
    useIsProjectViewer,
    useProjectCan,
} from '@/lib/access/project-permissions'
import { getErrorMessage, isDefinedORPCError } from '@/lib/orpc/typed-errors'
import { AuthDashboardProjects } from '@/routes'

import { RedeployNeededBadge } from '../../../../_components/workload/RedeployNeededBadge'
import { ServiceUrl } from '../../../../_components/workload/ServiceUrl'
import { deriveRedeployNeed } from '../../../../_utils/redeploy-needed'
import { serviceUrl } from '../../../../_utils/service-url'
import { useServiceEnv } from '../_hooks/use-service-env'
import {
    commitLabel,
    deploymentStatusOf,
    enabledServiceEnvironments,
    filterByEnvironment,
    newestDeployment,
    replicaState,
    summarizeReplicas,
} from '../_utils/service-header'
import { serviceSectionFromSegment } from '../_utils/service-section'

import { ServiceActions } from './service-actions'
import { ServiceDetailSkeleton } from './service-detail-skeleton'
import { ServiceScopeChip } from './service-scope-chip'
import { ServiceSectionNav } from './service-section-nav'

import type { ReactNode } from 'react'

/** A middot between two facts of the evidence line. Never a colour separator. */
function Sep() {
    return (
        <span aria-hidden className="text-border">
            ·
        </span>
    )
}

/**
 * ServiceDetailLayoutInner — the run-sheet masthead for one service.
 *
 * One title line (name plus at most one chip), one evidence line, one action
 * cluster, then exactly three route tabs. The masthead states each fact once:
 * sub-service is the eyebrow word, active is the switch in the overflow, and the
 * environment is the scope chip on the two tabs that read it. Nothing here
 * derives a second answer from a window of runs that the Overview re-derives.
 */
export function ServiceDetailLayoutInner({
    children,
}: {
    children: ReactNode
}) {
    const params = useParams<{ projectId: string; serviceId: string }>()
    const projectId = params.projectId
    const serviceId = params.serviceId
    const segment = useSelectedLayoutSegment()

    const {
        data: projectData,
        isLoading: projectLoading,
        error: projectError,
        refetch: refetchProject,
    } = useProject(projectId)
    const {
        data: serviceData,
        isLoading: serviceLoading,
        error: serviceError,
        refetch: refetchService,
    } = useService(serviceId)
    /**
     * The newest runs only: a success older than this window stays invisible,
     * which hides the redeploy chip rather than guessing (`redeploy-needed.ts`).
     */
    const { data: deploymentsData, isLoading: deploymentsLoading } =
        useDeploymentList({
            query: {
                filter: {
                    serviceId: { operator: 'eq' as const, value: serviceId },
                },
                limit: 20,
                offset: 0,
            },
        })
    const { data: envLinksData } = useProjectServiceEnvironmentLinks(projectId)
    const { data: ingressData } = useIngress()
    /**
     * Replicas are scoped by the SERVER to this service. The previous 500-row
     * global window filtered in the browser made replica health a property of
     * an arbitrary page of containers.
     */
    const containers = useDockerContainerList({
        query: {
            limit: 100,
            offset: 0,
            filter: { serviceId: { operator: 'eq', value: serviceId } },
        },
    })
    const { env, setEnv } = useServiceEnv()
    const canUpdateService = useProjectCan(projectId, 'service:update')
    const isViewer = useIsProjectViewer(projectId)

    const allDeployments = useMemo(
        () => deploymentsData?.data ?? [],
        [deploymentsData]
    )
    const scopedDeployments = useMemo(
        () => filterByEnvironment(allDeployments, env),
        [allDeployments, env]
    )
    const newest = newestDeployment(scopedDeployments)
    const environments = useMemo(
        () => enabledServiceEnvironments(envLinksData?.links ?? [], serviceId),
        [envLinksData, serviceId]
    )
    const replicas = useMemo(
        () =>
            (containers.data?.data ?? []).filter(
                (container) =>
                    env === 'all' || container.environment === env
            ),
        [containers.data, env]
    )
    const replicaHealth = useMemo(
        () => summarizeReplicas(replicas),
        [replicas]
    )

    const active = serviceSectionFromSegment(segment)
    const isLoading = projectLoading || serviceLoading

    if (isLoading) return <ServiceDetailSkeleton />

    const loadError = projectError ?? serviceError
    if (loadError) {
        return (
            <PageBody>
                <PageError
                    title="Could not load this service"
                    message={
                        isDefinedORPCError(loadError)
                            ? getErrorMessage(
                                  loadError,
                                  'An unexpected error occurred.'
                              )
                            : 'An unexpected error occurred.'
                    }
                    autoFocusRetry
                    onRetry={() => {
                        void refetchProject()
                        void refetchService()
                    }}
                />
            </PageBody>
        )
    }

    if (!projectData || !serviceData) {
        return (
            <PageBody>
                <EmptyState
                    title="Service not found"
                    reason="The service or its project does not exist, or you do not have access to it."
                    action={{
                        label: 'Back to projects',
                        href: AuthDashboardProjects(),
                    }}
                />
            </PageBody>
        )
    }

    const service = serviceData
    const serviceName = service.name
    const isActive = service.isActive
    const isSubService = service.parentId !== null
    const redeploy = deriveRedeployNeed({
        service: serviceData,
        deployments: deploymentsData?.data,
        deploymentsLoaded: !deploymentsLoading,
    })
    const publicUrl = serviceUrl({
        serviceName: service.name,
        projectName: projectData.name,
        visibility: service.network?.visibility,
        lanes: ingressData?.domains,
        domainUrl: newest?.domainUrl ?? undefined,
    })
    const commit = commitLabel(newest)
    const lamp = replicaState(replicaHealth)
    const runStatus = deploymentStatusOf(newest?.status)

    return (
        <div className="space-y-6">
            <PageBody>
                <PageHeader
                    eyebrow={isSubService ? 'Sub-service' : 'Service'}
                    title={serviceName}
                    chips={[
                        <RedeployNeededBadge
                            key="redeploy"
                            report={redeploy}
                        />,
                    ]}
                    description={
                        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs tabular-nums">
                            {lamp !== null ? (
                                <Status
                                    model="serviceLifecycle"
                                    value={lamp}
                                    form="inline"
                                    size="sm"
                                    title="From the replicas this node reports; replicas on other nodes are not visible to this API yet."
                                />
                            ) : runStatus !== null ? (
                                <Status
                                    model="deployment"
                                    value={runStatus}
                                    form="inline"
                                    size="sm"
                                    title="The newest run in this scope; container state is not the source here."
                                />
                            ) : (
                                <span className="text-muted-foreground">
                                    Not deployed yet
                                </span>
                            )}
                            <Sep />
                            <span className="text-muted-foreground">
                                {containers.isLoading
                                    ? 'replicas loading…'
                                    : replicaHealth.total === 0
                                      ? 'no replica reported here'
                                      : `${String(replicaHealth.healthy)}/${String(replicaHealth.total)} healthy`}
                            </span>
                            {commit === null ? null : (
                                <>
                                    <Sep />
                                    <code className="font-mono text-xs">
                                        {commit}
                                    </code>
                                </>
                            )}
                            <Sep />
                            <ServiceUrl state={publicUrl} />
                            <Sep />
                            <span className="text-muted-foreground">
                                {deploymentsLoading ? (
                                    'last deploy loading…'
                                ) : newest === null ? (
                                    `no run in ${env === 'all' ? 'any environment' : env}`
                                ) : (
                                    <>
                                        <Time iso={newest.createdAt} />
                                        {newest.triggeredBy === null
                                            ? ''
                                            : ` by ${newest.triggeredBy}`}
                                    </>
                                )}
                            </span>
                        </span>
                    }
                    actions={
                        <>
                            {active === 'overview' || active === 'logs' ? (
                                <ServiceScopeChip
                                    environments={environments}
                                    value={env}
                                    onChange={setEnv}
                                />
                            ) : null}
                            <ServiceActions
                                projectId={projectId}
                                serviceId={serviceId}
                                serviceName={serviceName}
                                providerId={service.providerId}
                                providerConfig={service.providerConfig}
                                deployments={scopedDeployments}
                                selectedEnv={env}
                                isActive={isActive}
                                replicaCount={replicaHealth.total}
                                canToggleActive={canUpdateService}
                                connectionUrl={publicUrl.url}
                            />
                        </>
                    }
                />
                <ServiceSectionNav
                    projectId={projectId}
                    serviceId={serviceId}
                    active={active}
                />
            </PageBody>

            {isViewer ? (
                <PageBody>
                    <ProjectViewerNote />
                </PageBody>
            ) : null}

            {children}
        </div>
    )
}
