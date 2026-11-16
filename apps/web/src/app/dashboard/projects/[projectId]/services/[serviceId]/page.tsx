'use client'

import { ArrowLeft, ArrowRight, Activity, GitBranch } from 'lucide-react'
import { useParams, useRouter } from 'next/navigation'
import { useMemo } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { ENV_NAMES } from '@deployer/contracts-common'

import { StatusBadge } from '@/components/dashboard'
import { EmptyState } from '@/components/dashboard'
import { PageSkeleton } from '@/components/dashboard/Skeletons'
import { useDeploymentList } from '@/domains/deployment/hooks'
import {
    useProject,
    useProjectServiceEnvironmentLinks,
} from '@/domains/project/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useService, useServiceDependencies } from '@/domains/service/hooks'
import {
    AuthDashboardProjectsProjectIdServicesServiceId,
    AuthDashboardProjectsProjectIdServicesServiceIdDeployments,
    AuthDashboardProjectsProjectIdDeployments,
} from '@/routes'

import { RelativeTime } from '../../../_components/workload/RelativeTime'
import { ServiceUrl } from '../../../_components/workload/ServiceUrl'
import { InlineError } from '../../../_components/workload/WorkloadStates'
import { DEPLOYMENT_COPY } from '../../../_utils/deployment-states'
import { deriveServiceStatus } from '../../../_utils/service-status'
import { NO_PUBLIC_URL, serviceUrl } from '../../../_utils/service-url'

import { useServiceEnv } from './_hooks/use-service-env'
import { filterByEnvironment } from './_utils/service-header'

/** Known fields we read from the service entity + its effective config. */
interface ServiceFields {
    id: string
    name?: string
    type?: string
    runnerType?: string
    providerId?: string
    description?: string
    isActive?: boolean
    port?: number | null
    effectiveConfig?: {
        port?: number | null
        resourceLimits?: {
            memory?: string
            cpu?: string
            storage?: string
        } | null
        environmentVariables?: Record<string, string> | null
        healthCheck?: {
            path?: string | null
            interval?: number | null
            timeout?: number | null
            retries?: number | null
        } | null
        customDomains?: string[] | null
    } | null
    network?: {
        visibility?: 'private' | 'public'
    } | null
    updatedAt?: string
}

interface DepRecord {
    id?: string
    serviceId?: string
    dependsOnServiceId?: string
    name?: string
    type?: string
    isRequired?: boolean
}

interface SubDepsNode {
    serviceId: string
    serviceName?: string
    serviceType?: string
    dependencies?: DepRecord[]
    children?: SubDepsNode[]
}

/**
 * Service Overview — the lean status dashboard.
 *
 * Deliberately minimal: a status band, a sub-service chip row (when this
 * service is a parent), and recent deployments. Everything heavy (replicas,
 * dependency graph, env vars editor, resources) lives in its own tab.
 */
export default function DashboardServiceOverviewPage() {
    const params = useParams<{ projectId: string; serviceId: string }>()
    const projectId = params.projectId
    const serviceId = params.serviceId
    const router = useRouter()

    const { data: projectData, isLoading: projectLoading } =
        useProject(projectId)
    const { data: serviceData, isLoading: serviceLoading } =
        useService(serviceId)
    const { data: envLinksData } = useProjectServiceEnvironmentLinks(projectId)
    const { data: depsData } = useServiceDependencies(serviceId)
    const { data: ingressData } = useIngress()
    const { env } = useServiceEnv()
    const {
        data: deploymentsData,
        isLoading: deploymentsLoading,
        error: deploymentsError,
        refetch: refetchDeployments,
    } = useDeploymentList({
        query: {
            filter: {
                serviceId: { operator: 'eq' as const, value: serviceId },
            },
            limit: 20,
            offset: 0,
        },
    })

    // Sub-service detection — a service with a parentId is a sub-service and
    // gets the special sub-service banner.
    const isSubService = Boolean(
        (serviceData as unknown as { parentId?: string | null } | undefined)
            ?.parentId
    )
    const parentId =
        (serviceData as unknown as { parentId?: string | null } | undefined)
            ?.parentId ?? undefined
    const { data: parentData } = useService(parentId ?? '')

    // Namespace-aware deps: own edges + sub-service edges (each sub-service is a
    // namespace for everything below it). Only the sub-services matter for the
    // overview chip row; the own-edge list lives in the configuration tab.
    const subServices = useMemo(() => {
        const d = depsData as unknown as
            | { dependencies?: DepRecord[]; subServices?: SubDepsNode[] }
            | DepRecord[]
            | undefined
        if (Array.isArray(d)) return [] as SubDepsNode[]
        return d?.subServices ?? []
    }, [depsData])

    const flatSubServices = useMemo(() => {
        const out: SubDepsNode[] = []
        const walk = (nodes: SubDepsNode[]) => {
            for (const n of nodes) {
                out.push(n)
                walk(n.children ?? [])
            }
        }
        walk(subServices)
        return out
    }, [subServices])

    const recentDeployments = useMemo(() => {
        const d = deploymentsData as unknown as
            | {
                  data?: {
                      id?: string
                      status?: string
                      environment?: string
                      createdAt?: string
                      domainUrl?: string | null
                  }[]
              }
            | undefined
        const rows = (d?.data ?? []) as {
            id: string
            status?: string
            environment?: string
            createdAt?: string
            domainUrl?: string | null
        }[]
        return filterByEnvironment(rows, env)
    }, [deploymentsData, env])

    /**
     * Environment membership lives on the `service_environments` link rows — the
     * service entity has no `enabledEnvironments` field, so the previous
     * `?? ENV_NAMES` fallback read a phantom property and claimed every service
     * ran in all four environments.
     */
    const enabledEnvs = useMemo(
        () =>
            (envLinksData?.links ?? [])
                .filter(
                    (link) => link.serviceId === serviceId && link.isEnabled
                )
                .map((link) => link.environmentName)
                .filter((name) =>
                    (ENV_NAMES as readonly string[]).includes(name)
                ),
        [envLinksData, serviceId]
    )

    if (projectLoading || serviceLoading) {
        return (
            <PageSkeleton
                label="Loading service"
                blocks={2}
                withStrip={false}
            />
        )
    }

    if (!projectData || !serviceData) {
        return (
            <InlineError
                title="Service not found"
                error={
                    new Error(
                        'The service or its project does not exist or has been deleted.'
                    )
                }
            />
        )
    }

    const s = serviceData as ServiceFields
    const ec = s.effectiveConfig ?? null
    const parentName = (parentData as unknown as { name?: string } | undefined)
        ?.name
    const serviceStatus = deriveServiceStatus({
        deployments: recentDeployments,
        deploymentsLoaded: !deploymentsLoading,
        serviceActive: s.isActive,
    })
    const projectName = (
        projectData as unknown as { name?: string } | undefined
    )?.name
    /**
     * The URL of the newest run: its recorded `domainUrl`, else the lane host
     * derived from the ingress read model. `getIngress` is admin-scoped on some
     * deployments, so an unloaded read model yields the explicit no-URL state.
     */
    const laneUrl = serviceUrl({
        serviceName: s.name,
        projectName,
        visibility: s.network?.visibility,
        lanes: ingressData?.domains,
    })
    const newestDomainUrl = recentDeployments[0]?.domainUrl
    const hasAnyRun = (deploymentsData?.data ?? []).length > 0
    const noRunsYet = !deploymentsLoading && !hasAnyRun
    const publicUrl = newestDomainUrl
        ? serviceUrl({ domainUrl: newestDomainUrl })
        : noRunsYet
          ? {
                url: null,
                reason: `${NO_PUBLIC_URL} — this service has not been deployed yet.`,
            }
          : laneUrl

    return (
        <div className="space-y-6">
            {/* ── Sub-service hero (special view marker) ── */}
            {isSubService && (
                <SubServiceBanner
                    parentId={parentId ?? ''}
                    parentName={parentName}
                    projectId={projectId}
                    serviceName={s.name}
                />
            )}

            {/* ── Status band ── */}
            <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                <CardHeader className="pb-3">
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Activity className="text-muted-foreground size-4" />{' '}
                        Status
                        {isSubService ? (
                            <Badge variant="secondary" className="text-xs">
                                sub-service
                            </Badge>
                        ) : null}
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge
                            status={serviceStatus.status}
                            title={serviceStatus.reason}
                        />
                        {serviceStatus.status === 'unknown' && (
                            <span className="text-muted-foreground text-xs">
                                {serviceStatus.reason}
                            </span>
                        )}
                        {s.type && <Badge variant="outline">{s.type}</Badge>}
                        {s.runnerType && s.runnerType !== s.type && (
                            <Badge variant="outline">{s.runnerType}</Badge>
                        )}
                        {(ec?.port ?? s.port) ? (
                            <Badge variant="outline">
                                port {ec?.port ?? s.port}
                            </Badge>
                        ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {enabledEnvs.length === 0 ? (
                            <span className="text-muted-foreground text-sm">
                                Not enabled in any environment yet.
                            </span>
                        ) : (
                            enabledEnvs.map((env) => (
                                <Badge
                                    key={env}
                                    variant="secondary"
                                    className="gap-1 capitalize"
                                >
                                    {env}
                                </Badge>
                            ))
                        )}
                    </div>
                    {ec?.healthCheck?.path ? (
                        <p className="text-muted-foreground text-xs">
                            Health check:{' '}
                            <code className="font-mono">
                                {ec.healthCheck.path}
                            </code>{' '}
                            · {ec.healthCheck.interval ?? '—'}s interval ·{' '}
                            {ec.healthCheck.timeout ?? '—'}s timeout
                        </p>
                    ) : (
                        <p className="text-muted-foreground text-xs">
                            No health check configured.
                        </p>
                    )}
                    <p className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-muted-foreground">URL</span>
                        <ServiceUrl state={publicUrl} />
                    </p>
                </CardContent>
            </Card>

            {/* ── Sub-services chips (only when this service is a parent) ── */}
            {flatSubServices.length > 0 && (
                <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                    <CardHeader className="pb-2">
                        <CardTitle className="flex items-center gap-2 text-sm">
                            <GitBranch className="text-muted-foreground size-4" />{' '}
                            Sub-services
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Children of this service — first-class, inherit
                            config unless overridden.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <div className="flex flex-wrap gap-1.5">
                            {flatSubServices.map((node) => (
                                <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                    key={node.serviceId}
                                    projectId={projectId}
                                    serviceId={node.serviceId}
                                >
                                    <Badge
                                        variant="secondary"
                                        className="gap-1 text-xs"
                                    >
                                        <GitBranch className="size-3" />
                                        {node.serviceName ?? node.serviceId}
                                        {node.dependencies &&
                                        node.dependencies.length > 0
                                            ? ` · ${String(node.dependencies.length)} dep${node.dependencies.length === 1 ? '' : 's'}`
                                            : ''}
                                    </Badge>
                                </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                            ))}
                        </div>
                    </CardContent>
                </Card>
            )}

            {/* ── Recent deployments (activity pulse) ── */}
            <Card className="border-border/60 bg-card/40 backdrop-blur-xl">
                <CardHeader className="flex flex-row items-center justify-between">
                    <div>
                        <CardTitle className="text-sm">
                            Recent deployments
                        </CardTitle>
                        <CardDescription className="text-xs">
                            Latest activity for this service.
                        </CardDescription>
                    </div>
                    <Button asChild size="sm" variant="ghost" className="gap-1">
                        <AuthDashboardProjectsProjectIdServicesServiceIdDeployments.Link
                            projectId={projectId}
                            serviceId={serviceId}
                        >
                            All deployments <ArrowRight className="size-3" />
                        </AuthDashboardProjectsProjectIdServicesServiceIdDeployments.Link>
                    </Button>
                </CardHeader>
                <CardContent>
                    {deploymentsError ? (
                        <InlineError
                            title="Could not load deployments"
                            error={deploymentsError}
                            onRetry={() => void refetchDeployments()}
                        />
                    ) : deploymentsLoading ? (
                        <div className="space-y-1.5">
                            <Skeleton className="h-9 w-full rounded-md" />
                            <Skeleton className="h-9 w-full rounded-md" />
                            <Skeleton className="h-9 w-full rounded-md" />
                        </div>
                    ) : recentDeployments.length === 0 ? (
                        <EmptyState
                            icon={Activity}
                            title={
                                hasAnyRun
                                    ? `No deployments in ${env}`
                                    : DEPLOYMENT_COPY.nothingDeployed.title
                            }
                            description={
                                hasAnyRun
                                    ? 'Switch the environment above, or deploy this service to it.'
                                    : DEPLOYMENT_COPY.nothingDeployed.description
                            }
                            action={
                                hasAnyRun
                                    ? undefined
                                    : {
                                          label: DEPLOYMENT_COPY.nothingDeployed
                                              .action,
                                          onClick: () => {
                                              router.push(
                                                  AuthDashboardProjectsProjectIdDeployments(
                                                      { projectId }
                                                  )
                                              )
                                          },
                                      }
                            }
                            compact
                        />
                    ) : (
                        <div className="space-y-1.5">
                            {recentDeployments.map((dep) => (
                                <div
                                    key={dep.id}
                                    className="bg-background/40 flex flex-wrap items-center gap-2.5 rounded-md border px-3 py-2 text-sm"
                                >
                                    <StatusBadge
                                        status={dep.status ?? 'unknown'}
                                    />
                                    <Badge
                                        variant="outline"
                                        className="capitalize"
                                    >
                                        {dep.environment ??
                                            'unknown environment'}
                                    </Badge>
                                    <RelativeTime
                                        value={dep.createdAt}
                                        className="text-muted-foreground ml-auto tabular-nums"
                                    />
                                </div>
                            ))}
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}

/**
 * Sub-service hero banner — the "special view" marker for sub-services.
 */
function SubServiceBanner({
    parentId,
    parentName,
    projectId,
    serviceName,
}: {
    parentId: string
    parentName?: string
    projectId: string
    serviceName?: string
}) {
    return (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/6 p-4 backdrop-blur-xl">
            <div className="flex flex-wrap items-center gap-3">
                <Badge
                    variant="secondary"
                    className="gap-1.5 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                >
                    <GitBranch className="size-3" />
                    Sub-service
                </Badge>
                <p className="text-muted-foreground text-sm">
                    <span className="text-foreground font-medium">
                        {serviceName ?? 'This service'}
                    </span>{' '}
                    is a sub-service — it inherits its parent&apos;s
                    configuration (environment variables, resources, health
                    check) unless overridden here.
                </p>
                {parentId ? (
                    <AuthDashboardProjectsProjectIdServicesServiceId.Link
                        projectId={projectId}
                        serviceId={parentId}
                        className="border-border/60 bg-background/40 text-muted-foreground hover:bg-background/70 hover:text-foreground ml-auto inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors"
                    >
                        <ArrowLeft className="size-3" />
                        Parent: {parentName ?? 'service'}
                    </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                ) : null}
            </div>
        </div>
    )
}
