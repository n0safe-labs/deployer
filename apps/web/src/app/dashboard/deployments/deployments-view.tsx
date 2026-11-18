'use client'

import { Columns3, RefreshCw, Rocket, Search, Star } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import {
    DropdownMenu,
    DropdownMenuCheckboxItem,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import {
    PageFrame,
    PageHeader,
    ScopeLabel,
    EmptyState,
    FilteredEmptyState,
    StatStrip,
    StatStripItem,
    Freshness,
} from '@/components/dashboard'
import { usePersistedViewState } from '@/components/dashboard/persisted-state'
import { useNow } from '@/components/dashboard/use-now'
import {
    useCancelDeployment,
    useDeploymentListSuspense,
    useRetryDeployment,
    useRollbackDeployment,
} from '@/domains/deployment/hooks'
import { useNodeScope } from '@/domains/node/node-context'
import { useServiceList } from '@/domains/service/hooks'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { formatDateTime } from '@/lib/format/date'
import { AuthDashboardProjects } from '@/routes'
import { usePush } from '@/routes/hooks'

import {
    errorReason,
    InlineError,
} from '../projects/_components/workload/WorkloadStates'
import {
    ROLLBACK_NO_TARGET,
    cancelDialogCopy,
    restartToastCopy,
    rollbackToastCopy,
} from '../projects/_utils/deploy-action-copy'
import {
    filterDeployments,
    hasActiveFilters,
    sortDeployments,
} from '../projects/_utils/deployment-list'
import { shortId } from '../projects/_utils/deployment-states'
import { resolveRollbackTarget } from '../projects/_utils/rollback'
import { summarizeDeployments } from '../projects/_utils/workload'

import {
    DeploymentsTable,
    type ServiceRef,
} from './_components/deployments-table'
import {
    DEPLOYMENT_COLUMNS,
    DEPLOYMENT_COLUMN_LABELS,
    DEPLOYMENT_VIEW_DEFAULTS,
    deploymentViewFilters,
    isDeploymentViewCustomized,
    visibleDeploymentColumns,
    type DeploymentColumn,
} from './_models/deployment-view-state'

const WINDOW = 100

export function DeploymentsSkeleton() {
    return (
        <PageFrame
            eyebrow="Workloads"
            title="Deployments"
            description="Every deployment run across the mesh, newest first. Open a run to inspect logs and act on it."
        />
    )
}

export function DeploymentsView() {
    const pushProjects = usePush(AuthDashboardProjects)
    const { nodeId, isNodeSelected } = useNodeScope()
    const now = useNow(30_000)
    const { data: session } = useSession()

    // Filters, visible columns and starred runs survive a reload, per user.
    const { view, setView, resetView } = usePersistedViewState({
        scope: 'deployments',
        userId: session?.user.id,
        defaults: DEPLOYMENT_VIEW_DEFAULTS,
    })
    const { search, status, environment, sort, favouritesOnly } = useMemo(
        () => deploymentViewFilters(view),
        [view]
    )
    const visibleColumns = useMemo(() => visibleDeploymentColumns(view), [view])
    const favourites = useMemo(
        () => new Set(view.favourites),
        [view.favourites]
    )
    const setFilter = (patch: Record<string, string>) => {
        setView({ filters: { ...view.filters, ...patch } })
    }
    const toggleFavourite = (id: string) => {
        setView({
            favourites: favourites.has(id)
                ? view.favourites.filter((fav) => fav !== id)
                : [...view.favourites, id],
        })
    }
    const toggleColumn = (column: DeploymentColumn) => {
        const isVisible = visibleColumns.includes(column)
        if (isVisible && visibleColumns.length === 1) return
        const next = isVisible
            ? visibleColumns.filter((c) => c !== column)
            : DEPLOYMENT_COLUMNS.filter(
                  (c) => visibleColumns.includes(c) || c === column
              )
        // An all-column selection is stored as "defaults", not as a custom view.
        setView({
            columns: next.length === DEPLOYMENT_COLUMNS.length ? [] : [...next],
        })
    }

    const deploymentInput = useMemo(
        () => ({
            query: {
                ...(nodeId
                    ? {
                          filter: {
                              nodeId: {
                                  operator: 'eq' as const,
                                  value: nodeId,
                              },
                          },
                      }
                    : {}),
                limit: WINDOW,
                offset: 0,
            },
        }),
        [nodeId]
    )
    const deploymentsQuery = useDeploymentListSuspense(deploymentInput)
    const servicesQuery = useServiceList({ query: { limit: 100, offset: 0 } })
    const retryDeployment = useRetryDeployment()
    const cancelDeployment = useCancelDeployment()
    const rollbackDeployment = useRollbackDeployment()
    const [cancelId, setCancelId] = useState<string | null>(null)
    const [rollbackId, setRollbackId] = useState<string | null>(null)

    const deployments = useMemo(
        () => deploymentsQuery.data.data,
        [deploymentsQuery.data]
    )
    const services = useMemo(
        () =>
            new Map<string, ServiceRef>(
                (servicesQuery.data?.data ?? []).map((s) => [
                    s.id,
                    { name: s.name, projectId: s.projectId },
                ])
            ),
        [servicesQuery.data]
    )
    const serviceName = useMemo(
        () => (id: string) => services.get(id)?.name ?? '',
        [services]
    )

    const filters = { search, status, environment }
    const rows = useMemo(() => {
        const matched = filterDeployments(
            deployments,
            { search, status, environment },
            serviceName
        )
        const starred = favouritesOnly
            ? matched.filter((row) => favourites.has(row.id))
            : matched
        return sortDeployments(starred, sort, serviceName)
    }, [
        deployments,
        search,
        status,
        environment,
        sort,
        favouritesOnly,
        favourites,
        serviceName,
    ])
    const summary = useMemo(
        () => summarizeDeployments(deployments),
        [deployments]
    )
    const rollbackable = useMemo(
        () =>
            new Set(
                deployments
                    .filter(
                        (row) =>
                            row.status === 'success' &&
                            resolveRollbackTarget(deployments, row.id) !== null
                    )
                    .map((row) => row.id)
            ),
        [deployments]
    )
    const cancelRow = useMemo(
        () => deployments.find((row) => row.id === cancelId) ?? null,
        [deployments, cancelId]
    )
    const rollbackTarget = useMemo(
        () => resolveRollbackTarget(deployments, rollbackId),
        [deployments, rollbackId]
    )
    const actionPending =
        retryDeployment.isPending ||
        cancelDeployment.isPending ||
        rollbackDeployment.isPending
    // The mesh-wide list is not scoped to one project, so it gates on the
    // platform capabilities; the project pages gate on the project role. The
    // API refuses either way.
    const canRetryDeployment = useCan('deployment:create')
    const canCancelDeployment = useCan('deployment:cancel')
    const canRollbackDeployment = useCan('deployment:rollback')
    const permissions = {
        retry: canRetryDeployment,
        cancel: canCancelDeployment,
        rollback: canRollbackDeployment,
    }

    const handleRetry = (id: string) => {
        retryDeployment.mutate(
            { params: { id } },
            {
                onSuccess: (data) => {
                    const copy = restartToastCopy({
                        id: data.retryDeploymentId,
                    })
                    toast.success(copy.title, {
                        description: copy.description,
                    })
                },
                onError: (err) => {
                    toast.error('Could not retry this deployment', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    const handleCancel = () => {
        if (cancelId === null) return
        const copy = cancelDialogCopy({
            id: cancelId,
            status: cancelRow?.status ?? 'pending',
        })
        cancelDeployment.mutate(
            { params: { id: cancelId } },
            {
                onSuccess: () => {
                    toast.success('Deployment cancelled', {
                        description: copy.description,
                    })
                    setCancelId(null)
                },
                onError: (err) => {
                    toast.error('Could not cancel this deployment', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    const handleRollback = () => {
        if (rollbackId === null || rollbackTarget === null) return
        const copy = rollbackToastCopy({ restoredId: rollbackTarget.id })
        rollbackDeployment.mutate(
            {
                params: { id: rollbackId },
                body: { targetDeploymentId: rollbackTarget.id },
            },
            {
                onSuccess: () => {
                    toast.success(copy.title, {
                        description: copy.description,
                    })
                    setRollbackId(null)
                },
                onError: (err) => {
                    toast.error('Could not roll back', {
                        description: errorReason(err),
                    })
                },
            }
        )
    }

    const clearFilters = () => {
        setView({ filters: DEPLOYMENT_VIEW_DEFAULTS.filters })
    }
    const filtered = hasActiveFilters(filters) || favouritesOnly
    const scopeText = isNodeSelected ? 'on this node' : 'across the mesh'
    const windowFull = deployments.length >= WINDOW

    return (
        <div className="space-y-5">
            <PageHeader
                eyebrow="Workloads"
                title="Deployments"
                description={`Every deployment run ${scopeText}, newest first. Open a run to inspect logs and act on it.`}
                badge={<ScopeLabel scope={isNodeSelected ? 'node' : 'mesh'} />}
                actions={
                    <>
                        <Freshness
                            dataUpdatedAt={deploymentsQuery.dataUpdatedAt}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => void deploymentsQuery.refetch()}
                            disabled={deploymentsQuery.isFetching}
                        >
                            <RefreshCw
                                className={`mr-1.5 size-4 ${deploymentsQuery.isFetching ? 'animate-spin motion-reduce:animate-none' : ''}`}
                            />
                            Refresh
                        </Button>
                        <Button asChild variant="outline">
                            <AuthDashboardProjects.Link>
                                Projects
                            </AuthDashboardProjects.Link>
                        </Button>
                    </>
                }
            />

            {servicesQuery.isError ? (
                <InlineError
                    title="Service names could not be loaded"
                    error={servicesQuery.error}
                    onRetry={() => void servicesQuery.refetch()}
                />
            ) : null}

            {deployments.length === 0 ? (
                <EmptyState
                    icon={Rocket}
                    title={
                        isNodeSelected
                            ? 'No deployments on this node yet'
                            : 'No deployments yet'
                    }
                    description={
                        isNodeSelected
                            ? 'Nothing has been deployed to this node. Switch the scope to All nodes to see the rest of the mesh.'
                            : 'Deployments appear here once a service is deployed. Open a project, pick a service and choose Deploy.'
                    }
                    action={{
                        label: 'Go to projects',
                        onClick: () => {
                            pushProjects({})
                        },
                    }}
                />
            ) : (
                <>
                    <StatStrip>
                        <StatStripItem
                            label="Runs"
                            value={summary.total}
                            hint={
                                windowFull
                                    ? `first ${String(WINDOW)} only`
                                    : undefined
                            }
                        />
                        <StatStripItem
                            label="Succeeded"
                            value={summary.success}
                            tone={summary.success > 0 ? 'live' : undefined}
                        />
                        <StatStripItem
                            label="Failed"
                            value={summary.failed}
                            tone={summary.failed > 0 ? 'danger' : undefined}
                        />
                        <StatStripItem
                            label="In progress"
                            value={summary.inProgress}
                            tone={summary.inProgress > 0 ? 'busy' : undefined}
                        />
                        <StatStripItem
                            label="Success rate"
                            value={
                                summary.successRate === null
                                    ? undefined
                                    : `${String(summary.successRate)}%`
                            }
                            hint={
                                summary.successRate === null
                                    ? 'no finished runs yet'
                                    : 'of finished runs'
                            }
                        />
                    </StatStrip>

                    <Card>
                        <CardHeader>
                            <CardTitle>Runs</CardTitle>
                            <CardDescription>
                                {windowFull
                                    ? `Showing ${String(rows.length)} matching of the first ${String(WINDOW)} runs — older runs are not loaded.`
                                    : `${String(rows.length)} of ${String(deployments.length)} shown.`}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative min-w-52 flex-1 md:max-w-sm">
                                    <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                                    <Input
                                        value={search}
                                        onChange={(event) => {
                                            setFilter({
                                                search: event.target.value,
                                            })
                                        }}
                                        placeholder="Search service, initiator or id"
                                        className="pl-9"
                                        aria-label="Search deployments"
                                    />
                                </div>
                                <Select
                                    value={status}
                                    onValueChange={(v) => {
                                        setFilter({ status: v })
                                    }}
                                >
                                    <SelectTrigger
                                        className="w-40"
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
                                    onValueChange={(v) => {
                                        setFilter({ environment: v })
                                    }}
                                >
                                    <SelectTrigger
                                        className="w-44"
                                        aria-label="Filter by environment"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">
                                            All environments
                                        </SelectItem>
                                        <SelectItem value="production">
                                            Production
                                        </SelectItem>
                                        <SelectItem value="staging">
                                            Staging
                                        </SelectItem>
                                        <SelectItem value="preview">
                                            Preview
                                        </SelectItem>
                                        <SelectItem value="development">
                                            Development
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                                <Select
                                    value={sort}
                                    onValueChange={(v) => {
                                        setFilter({ sort: v })
                                    }}
                                >
                                    <SelectTrigger
                                        className="w-44"
                                        aria-label="Sort deployments"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="newest">
                                            Newest first
                                        </SelectItem>
                                        <SelectItem value="oldest">
                                            Oldest first
                                        </SelectItem>
                                        <SelectItem value="service">
                                            Service (A–Z)
                                        </SelectItem>
                                        <SelectItem value="status">
                                            Status
                                        </SelectItem>
                                        <SelectItem value="environment">
                                            Environment
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                                {filtered ? (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={clearFilters}
                                    >
                                        Clear filters
                                    </Button>
                                ) : null}
                                <Button
                                    type="button"
                                    variant={
                                        favouritesOnly ? 'secondary' : 'ghost'
                                    }
                                    size="sm"
                                    aria-pressed={favouritesOnly}
                                    onClick={() => {
                                        setFilter({
                                            favouritesOnly: favouritesOnly
                                                ? 'false'
                                                : 'true',
                                        })
                                    }}
                                >
                                    <Star
                                        className={`mr-1.5 size-3.5 ${favouritesOnly ? 'fill-current' : ''}`}
                                    />
                                    Starred
                                </Button>
                                <DropdownMenu>
                                    <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" size="sm">
                                            <Columns3 className="mr-1.5 size-4" />
                                            Columns
                                        </Button>
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end">
                                        <DropdownMenuLabel>
                                            Visible columns
                                        </DropdownMenuLabel>
                                        <DropdownMenuSeparator />
                                        {DEPLOYMENT_COLUMNS.map((column) => (
                                            <DropdownMenuCheckboxItem
                                                key={column}
                                                checked={visibleColumns.includes(
                                                    column
                                                )}
                                                onSelect={(event) => {
                                                    event.preventDefault()
                                                }}
                                                onCheckedChange={() => {
                                                    toggleColumn(column)
                                                }}
                                            >
                                                {
                                                    DEPLOYMENT_COLUMN_LABELS[
                                                        column
                                                    ]
                                                }
                                            </DropdownMenuCheckboxItem>
                                        ))}
                                    </DropdownMenuContent>
                                </DropdownMenu>
                                {isDeploymentViewCustomized(view) ? (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={resetView}
                                    >
                                        Reset view
                                    </Button>
                                ) : null}
                            </div>

                            {rows.length === 0 ? (
                                <FilteredEmptyState
                                    label="No deployment matches these filters."
                                    onClear={clearFilters}
                                />
                            ) : (
                                <DeploymentsTable
                                    rows={rows}
                                    services={services}
                                    now={now}
                                    visibleColumns={visibleColumns}
                                    favourites={favourites}
                                    onToggleFavourite={toggleFavourite}
                                    rollbackable={rollbackable}
                                    actionPending={actionPending}
                                    permissions={permissions}
                                    onRetry={handleRetry}
                                    onCancel={setCancelId}
                                    onRollback={setRollbackId}
                                />
                            )}
                        </CardContent>
                    </Card>

                    <Dialog
                        open={cancelId !== null}
                        onOpenChange={(open) => {
                            if (!open) setCancelId(null)
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>
                                    Cancel this deployment?
                                </DialogTitle>
                                <DialogDescription>
                                    {cancelRow === null
                                        ? 'This run is no longer in the loaded window.'
                                        : `Run ${shortId(cancelRow.id)} of ${serviceName(cancelRow.serviceId) || shortId(cancelRow.serviceId)} in ${cancelRow.environment}. ${cancelDialogCopy({ id: cancelRow.id, status: cancelRow.status }).description}`}
                                </DialogDescription>
                            </DialogHeader>
                            <DialogFooter>
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        setCancelId(null)
                                    }}
                                >
                                    Keep it running
                                </Button>
                                <Button
                                    variant="destructive"
                                    disabled={cancelDeployment.isPending}
                                    onClick={handleCancel}
                                >
                                    Cancel deployment
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>

                    <Dialog
                        open={rollbackId !== null}
                        onOpenChange={(open) => {
                            if (!open) setRollbackId(null)
                        }}
                    >
                        <DialogContent>
                            <DialogHeader>
                                <DialogTitle>
                                    Roll back this deployment?
                                </DialogTitle>
                                <DialogDescription>
                                    {rollbackTarget === null
                                        ? ROLLBACK_NO_TARGET
                                        : `This replaces run ${shortId(rollbackId ?? '')} in ${rollbackTarget.environment} with run ${shortId(rollbackTarget.id)}, last started ${formatDateTime(rollbackTarget.createdAt)}.`}
                                </DialogDescription>
                            </DialogHeader>
                            <DialogFooter>
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        setRollbackId(null)
                                    }}
                                >
                                    Keep current
                                </Button>
                                <Button
                                    disabled={
                                        rollbackDeployment.isPending ||
                                        rollbackTarget === null
                                    }
                                    onClick={handleRollback}
                                >
                                    Roll back
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                </>
            )}
        </div>
    )
}
