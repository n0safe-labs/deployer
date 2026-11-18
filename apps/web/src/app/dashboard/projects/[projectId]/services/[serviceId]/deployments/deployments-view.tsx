'use client'

import { Rocket, Search } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Fragment, useMemo, useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import {
    EmptyState,
    EnvironmentBadge,
    FilteredEmptyState,
    StatusBadge,
} from '@/components/dashboard'
import { useNow } from '@/components/dashboard/use-now'
import { useDeployment, useDeploymentList } from '@/domains/deployment/hooks'
import { useDockerContainerList } from '@/domains/docker/hooks'
import { useProject, useProjectEnvironments } from '@/domains/project/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useService } from '@/domains/service/hooks'
import { cn } from '@/lib/utils'
import { AuthDashboardProjectsProjectIdDeployments } from '@/routes'
import { AuthDashboardProjectsProjectIdServicesServiceIdDeployments } from '@/routes'
import { useParams, usePush } from '@/routes/hooks'

import { IdChip } from '../../../../_components/workload/CopyButton'
import { RedeployNeededBadge } from '../../../../_components/workload/RedeployNeededBadge'
import { RelativeTime } from '../../../../_components/workload/RelativeTime'
import { ServiceUrl } from '../../../../_components/workload/ServiceUrl'
import {
    ListLoading,
    InlineError,
    SectionHeading,
} from '../../../../_components/workload/WorkloadStates'
import {
    filterDeployments,
    hasActiveFilters,
    sortDeployments,
    type StatusFilter,
} from '../../../../_utils/deployment-list'
import {
    DEPLOYMENT_COPY,
    failureNotice,
    isPreviewDeployment,
    previewRowState,
    splitDeploymentGroups,
} from '../../../../_utils/deployment-states'
import {
    PAUSED_ENVIRONMENT,
    isEnvironmentPaused,
} from '../../../../_utils/environment-deployability'
import { deriveRedeployNeed } from '../../../../_utils/redeploy-needed'
import {
    NO_PUBLIC_URL,
    serviceUrl,
    type ServiceUrlState,
} from '../../../../_utils/service-url'
import {
    deploymentDurationMs,
    deploymentStartedAt,
    formatDuration,
} from '../../../../_utils/workload'
import { useServiceEnv } from '../_hooks/use-service-env'

import { DeploymentDetail } from './_components/deployment-detail'

/**
 * This service's containers on this host. Filtering server-side means a busy
 * host cannot push its replicas out of a global window.
 */
export function containersInput(projectId: string, serviceId: string) {
    return {
        query: {
            limit: 500,
            offset: 0,
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
                serviceId: { operator: 'eq' as const, value: serviceId },
            },
        },
    }
}

/**
 * Service deployments: the runs of ONE service, and for the selected run its real
 * build/deploy output plus the containers currently serving that environment.
 */
export function DashboardServiceDeploymentsView() {
    const params = useParams(
        AuthDashboardProjectsProjectIdServicesServiceIdDeployments
    )
    const projectId = params.projectId
    const serviceId = params.serviceId
    const pushDeployments = usePush(AuthDashboardProjectsProjectIdDeployments)
    const router = useRouter()
    const pathname = usePathname()
    const searchParams = useSearchParams()
    const selectedId = searchParams.get('deploymentId')
    const now = useNow(30_000)

    const [search, setSearch] = useState('')
    const [status, setStatus] = useState<StatusFilter>('all')
    const { env: environment, setEnv: setEnvironment } = useServiceEnv()

    const deploymentsQuery = useDeploymentList({
        query: {
            filter: {
                serviceId: { operator: 'eq' as const, value: serviceId },
            },
            limit: 100,
            offset: 0,
        },
    })
    const containersQuery = useDockerContainerList(
        containersInput(projectId, serviceId)
    )
    const { data: projectEnvsData } = useProjectEnvironments(projectId)
    const { data: serviceData } = useService(serviceId)
    const { data: projectData } = useProject(projectId)
    const {
        data: ingressData,
        isLoading: ingressLoading,
        isError: ingressError,
    } = useIngress()

    /**
     * The lane fallback needs the service, project and ingress reads. While any
     * is missing, a null lane URL means "not known yet", not "no route".
     */
    const routeDataMissing =
        ingressLoading ||
        ingressError ||
        serviceData === undefined ||
        projectData === undefined

    /** The service's lane URL: the fallback for a run that recorded no domain. */
    const laneUrl: ServiceUrlState = serviceUrl({
        serviceName: (serviceData as { name?: string } | undefined)?.name,
        projectName: (projectData as { name?: string } | undefined)?.name,
        visibility: (
            serviceData as
                | { network?: { visibility?: 'private' | 'public' } | null }
                | undefined
        )?.network?.visibility,
        lanes: ingressData?.domains,
    })

    const deployments = useMemo(
        () => deploymentsQuery.data?.data ?? [],
        [deploymentsQuery.data]
    )
    const noName = (): string => ''
    const filters = { search, status, environment }
    const rows = useMemo(
        () =>
            sortDeployments(
                filterDeployments(
                    deployments,
                    { search, status, environment },
                    noName
                ),
                'newest',
                noName
            ),
        [deployments, search, status, environment]
    )
    const environments = useMemo(
        () => Array.from(new Set(deployments.map((d) => d.environment))).sort(),
        [deployments]
    )
    const redeploy = deriveRedeployNeed({
        service: serviceData,
        deployments,
        deploymentsLoaded: !deploymentsQuery.isLoading,
    })

    /** Pause state by the legacy environment name each deployment records. */
    const envByName = useMemo(
        () =>
            new Map(
                (projectEnvsData?.environments ?? []).map((env) => [
                    env.name,
                    env,
                ])
            ),
        [projectEnvsData]
    )

    // Preview runs are grouped after the regular environments and labelled, so a
    // PR preview is never mistaken for a production/staging run.
    const groups = useMemo(() => splitDeploymentGroups(rows), [rows])
    const orderedRows = useMemo(
        () => [...groups.standard, ...groups.previews],
        [groups]
    )

    // Selection is the URL. With no id, the newest run is a convenience only;
    // with an id, there is never a fallback to a different run.
    const selectedInWindow = useMemo(
        () =>
            selectedId === null
                ? null
                : (deployments.find((d) => d.id === selectedId) ?? null),
        [deployments, selectedId]
    )
    // A run from an older window than this service's newest 100 is still
    // addressable: Details carries its id, so fetch that one explicitly.
    const selectedQuery = useDeployment(selectedId ?? '', {
        enabled: selectedId !== null && selectedInWindow === null,
    })
    const fetchedSelection =
        selectedQuery.data?.serviceId === serviceId ? selectedQuery.data : null
    const selected =
        selectedInWindow ??
        fetchedSelection ??
        (selectedId === null ? (rows[0] ?? null) : null)
    const rollbackPool = useMemo(
        () =>
            selected === null || deployments.some((d) => d.id === selected.id)
                ? deployments
                : [...deployments, selected],
        [deployments, selected]
    )
    const selectDeployment = (id: string) => {
        const next = new URLSearchParams(searchParams.toString())
        next.set('deploymentId', id)
        router.replace(`${pathname}?${next.toString()}`, { scroll: false })
    }
    const clearSelection = () => {
        const next = new URLSearchParams(searchParams.toString())
        next.delete('deploymentId')
        const query = next.toString()
        router.replace(query ? `${pathname}?${query}` : pathname, {
            scroll: false,
        })
    }
    const failure = selected ? failureNotice(selected, deployments) : null
    /**
     * A run that did not succeed has no route on the lanes, so it may only use
     * the URL it recorded itself — never the service's live lane host.
     */
    const selectedUrlFallback: ServiceUrlState =
        selected?.status === 'success'
            ? laneUrl
            : {
                  url: null,
                  reason: `${NO_PUBLIC_URL} — this run did not succeed, so the ingress lanes do not route to it.`,
              }
    const replicas = useMemo(
        () =>
            (containersQuery.data?.data ?? []).filter(
                (c) =>
                    c.projectId === projectId &&
                    c.serviceId === serviceId &&
                    (selected === null ||
                        c.environment === selected.environment)
            ),
        [containersQuery.data, projectId, serviceId, selected]
    )

    const clear = () => {
        setSearch('')
        setStatus('all')
        setEnvironment('all')
    }

    return (
        <div className="space-y-5">
            <SectionHeading
                title="Deployments"
                description="Every run of this service. Pick one to read its build and deploy output and see the containers serving it."
            />

            {deploymentsQuery.isError ? (
                <InlineError
                    title="Could not load deployments"
                    error={deploymentsQuery.error}
                    onRetry={() => void deploymentsQuery.refetch()}
                />
            ) : null}
            {containersQuery.isError ? (
                <InlineError
                    title="Could not load containers"
                    error={containersQuery.error}
                    onRetry={() => void containersQuery.refetch()}
                />
            ) : null}

            {deploymentsQuery.isLoading ? (
                <ListLoading
                    label="Loading deployments"
                    waitingOn="this service’s deployment history"
                    columns={5}
                />
            ) : deploymentsQuery.isError ? null : deployments.length === 0 ? (
                <EmptyState
                    icon={Rocket}
                    title={DEPLOYMENT_COPY.nothingDeployed.title}
                    description={DEPLOYMENT_COPY.nothingDeployed.description}
                    action={{
                        label: DEPLOYMENT_COPY.nothingDeployed.action,
                        onClick: () => {
                            pushDeployments({ projectId })
                        },
                    }}
                />
            ) : (
                <>
                    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                        <Card>
                            <CardHeader>
                                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                                    Runs
                                    <RedeployNeededBadge report={redeploy} />
                                </CardTitle>
                                <CardDescription>
                                    {rows.length} of {deployments.length} shown
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <div className="relative min-w-44 flex-1">
                                        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                                        <Input
                                            value={search}
                                            onChange={(e) => {
                                                setSearch(e.target.value)
                                            }}
                                            placeholder="Search id or initiator"
                                            className="pl-9"
                                            aria-label="Search deployments"
                                        />
                                    </div>
                                    <Select
                                        value={status}
                                        onValueChange={(v) => {
                                            setStatus(v as StatusFilter)
                                        }}
                                    >
                                        <SelectTrigger
                                            className="w-36"
                                            aria-label="Filter by status"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">
                                                All statuses
                                            </SelectItem>
                                            <SelectItem value="in-progress">
                                                In progress
                                            </SelectItem>
                                            <SelectItem value="success">
                                                Succeeded
                                            </SelectItem>
                                            <SelectItem value="failed">
                                                Failed
                                            </SelectItem>
                                            <SelectItem value="cancelled">
                                                Cancelled
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <Select
                                        value={environment}
                                        onValueChange={setEnvironment}
                                    >
                                        <SelectTrigger
                                            className="w-40"
                                            aria-label="Filter by environment"
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">
                                                All environments
                                            </SelectItem>
                                            {environments.map((env) => (
                                                <SelectItem
                                                    key={env}
                                                    value={env}
                                                    className="capitalize"
                                                >
                                                    {env}
                                                    {isEnvironmentPaused(
                                                        envByName.get(env)
                                                    )
                                                        ? ` · ${PAUSED_ENVIRONMENT.badge}`
                                                        : ''}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {hasActiveFilters(filters) ? (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={clear}
                                        >
                                            Clear filters
                                        </Button>
                                    ) : null}
                                </div>

                                {rows.length === 0 ? (
                                    <FilteredEmptyState
                                        label="No run matches these filters."
                                        onClear={clear}
                                    />
                                ) : (
                                    <div className="overflow-x-auto rounded-lg border">
                                        <Table>
                                            <TableHeader className="bg-card sticky top-0">
                                                <TableRow>
                                                    <TableHead>
                                                        Status
                                                    </TableHead>
                                                    <TableHead>
                                                        Environment
                                                    </TableHead>
                                                    <TableHead>
                                                        Started
                                                    </TableHead>
                                                    <TableHead className="text-right">
                                                        Duration
                                                    </TableHead>
                                                    <TableHead>Run</TableHead>
                                                    <TableHead className="text-right">
                                                        Details
                                                    </TableHead>
                                                </TableRow>
                                            </TableHeader>
                                            <TableBody>
                                                {orderedRows.map((d, index) => {
                                                    const isSelected =
                                                        selected?.id === d.id
                                                    const isPreview =
                                                        isPreviewDeployment(d)
                                                    const previewState =
                                                        isPreview
                                                            ? previewRowState(
                                                                  d,
                                                                  deployments
                                                              )
                                                            : null
                                                    const showPreviewHeader =
                                                        isPreview &&
                                                        index ===
                                                            groups.standard
                                                                .length &&
                                                        groups.previews.length >
                                                            0
                                                    return (
                                                        <Fragment key={d.id}>
                                                            {showPreviewHeader ? (
                                                                <TableRow className="bg-muted/30 hover:bg-muted/30">
                                                                    <TableCell
                                                                        colSpan={
                                                                            6
                                                                        }
                                                                        className="py-2"
                                                                    >
                                                                        <p className="text-sm font-medium">
                                                                            {
                                                                                DEPLOYMENT_COPY
                                                                                    .previews
                                                                                    .groupTitle
                                                                            }{' '}
                                                                            <span className="text-muted-foreground font-normal">
                                                                                (
                                                                                {
                                                                                    groups
                                                                                        .previews
                                                                                        .length
                                                                                }
                                                                                )
                                                                            </span>
                                                                        </p>
                                                                        <p className="text-muted-foreground text-xs">
                                                                            {
                                                                                DEPLOYMENT_COPY
                                                                                    .previews
                                                                                    .groupHint
                                                                            }
                                                                        </p>
                                                                    </TableCell>
                                                                </TableRow>
                                                            ) : null}
                                                            <TableRow
                                                                data-state={
                                                                    isSelected
                                                                        ? 'selected'
                                                                        : undefined
                                                                }
                                                                className={cn(
                                                                    'hover:bg-muted/40',
                                                                    isSelected &&
                                                                        'bg-primary/5'
                                                                )}
                                                            >
                                                                <TableCell>
                                                                    <span className="inline-flex flex-wrap items-center gap-1">
                                                                        <StatusBadge
                                                                            status={
                                                                                d.status
                                                                            }
                                                                        />
                                                                        {previewState ===
                                                                        'removed' ? (
                                                                            <Badge
                                                                                variant="outline"
                                                                                className="text-[10px]"
                                                                                title={
                                                                                    DEPLOYMENT_COPY
                                                                                        .previews
                                                                                        .removedHint
                                                                                }
                                                                            >
                                                                                {
                                                                                    DEPLOYMENT_COPY
                                                                                        .previews
                                                                                        .removed
                                                                                }
                                                                            </Badge>
                                                                        ) : null}
                                                                    </span>
                                                                </TableCell>
                                                                <TableCell>
                                                                    <span className="inline-flex flex-wrap items-center gap-1.5">
                                                                        <EnvironmentBadge
                                                                            environment={
                                                                                d.environment
                                                                            }
                                                                        />
                                                                        {isEnvironmentPaused(
                                                                            envByName.get(
                                                                                d.environment
                                                                            )
                                                                        ) ? (
                                                                            <Badge
                                                                                variant="secondary"
                                                                                className="text-[10px]"
                                                                                title={
                                                                                    PAUSED_ENVIRONMENT.reason
                                                                                }
                                                                            >
                                                                                {
                                                                                    PAUSED_ENVIRONMENT.badge
                                                                                }
                                                                            </Badge>
                                                                        ) : null}
                                                                    </span>
                                                                </TableCell>
                                                                <TableCell>
                                                                    <RelativeTime
                                                                        value={deploymentStartedAt(
                                                                            d
                                                                        )}
                                                                        className="text-muted-foreground text-sm"
                                                                    />
                                                                </TableCell>
                                                                <TableCell className="text-right text-sm tabular-nums">
                                                                    {formatDuration(
                                                                        deploymentDurationMs(
                                                                            d,
                                                                            d.status,
                                                                            now
                                                                        )
                                                                    )}
                                                                </TableCell>
                                                                <TableCell>
                                                                    <IdChip
                                                                        id={
                                                                            d.id
                                                                        }
                                                                        label="Copy deployment id"
                                                                    />
                                                                    {d.domainUrl ? (
                                                                        <div className="mt-1">
                                                                            <ServiceUrl
                                                                                state={serviceUrl(
                                                                                    {
                                                                                        domainUrl:
                                                                                            d.domainUrl,
                                                                                    }
                                                                                )}
                                                                            />
                                                                        </div>
                                                                    ) : null}
                                                                </TableCell>
                                                                <TableCell className="text-right">
                                                                    <Button
                                                                        size="sm"
                                                                        variant={
                                                                            isSelected
                                                                                ? 'secondary'
                                                                                : 'outline'
                                                                        }
                                                                        aria-pressed={
                                                                            isSelected
                                                                        }
                                                                        onClick={() => {
                                                                            if (
                                                                                !isSelected
                                                                            ) {
                                                                                selectDeployment(
                                                                                    d.id
                                                                                )
                                                                            }
                                                                        }}
                                                                    >
                                                                        {isSelected
                                                                            ? 'Shown'
                                                                            : 'View'}
                                                                    </Button>
                                                                </TableCell>
                                                            </TableRow>
                                                        </Fragment>
                                                    )
                                                })}
                                            </TableBody>
                                        </Table>
                                    </div>
                                )}
                            </CardContent>
                        </Card>

                        <Card>
                            <CardHeader>
                                <CardTitle className="text-base">
                                    Run details
                                </CardTitle>
                                <CardDescription>
                                    {selected
                                        ? 'Output and containers of the selected run.'
                                        : 'No run selected.'}
                                </CardDescription>
                            </CardHeader>
                            <CardContent>
                                {selected ? (
                                    <DeploymentDetail
                                        key={selected.id}
                                        deployment={selected}
                                        replicas={replicas}
                                        projectId={projectId}
                                        serviceId={serviceId}
                                        serviceName={
                                            (
                                                serviceData as
                                                    | { name?: string }
                                                    | undefined
                                            )?.name
                                        }
                                        now={now}
                                        previousLiveNote={failure?.description}
                                        laneUrl={selectedUrlFallback}
                                        replicasUnknown={
                                            containersQuery.isLoading ||
                                            containersQuery.isError
                                        }
                                        routeDataMissing={routeDataMissing}
                                        allDeployments={rollbackPool}
                                    />
                                ) : selectedId !== null ? (
                                    selectedQuery.isError ? (
                                        <InlineError
                                            title="Could not load this run"
                                            error={selectedQuery.error}
                                            onRetry={() => {
                                                void selectedQuery.refetch()
                                            }}
                                            action={
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={clearSelection}
                                                >
                                                    Clear selection
                                                </Button>
                                            }
                                        />
                                    ) : selectedQuery.isLoading ? (
                                        <p
                                            role="status"
                                            className="text-muted-foreground text-sm"
                                        >
                                            Loading run {selectedId.slice(0, 8)}
                                            …
                                        </p>
                                    ) : (
                                        <EmptyState
                                            icon={Rocket}
                                            title="Run not found"
                                            description="This run is not in this service’s history. Clear the selection to return to the list."
                                            action={{
                                                label: 'Clear selection',
                                                onClick: clearSelection,
                                            }}
                                            compact
                                        />
                                    )
                                ) : (
                                    <EmptyState
                                        icon={Rocket}
                                        title="No run to show"
                                        description="Clear the filters to see this service’s runs."
                                        compact
                                    />
                                )}
                            </CardContent>
                        </Card>
                    </div>
                </>
            )}
        </div>
    )
}
