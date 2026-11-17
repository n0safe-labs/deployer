'use client'

import { Plus, Search, Trash2, Settings } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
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
    StatusBadge,
    EmptyState,
    FilteredEmptyState,
    Freshness,
    StatStrip,
    StatStripItem,
    StreamReconnectBanner,
} from '@/components/dashboard'
import { ProjectViewerNote } from '@/components/auth/RequireProjectPermission'
import {
    useDeploymentList,
    useProjectDeploymentStream,
    useServicePreviews,
} from '@/domains/deployment/hooks'
import { useProjectServiceEnvironmentLinks } from '@/domains/project/hooks'
import { filterProjectTopLevelServices } from '@/domains/service/hierarchy'
import {
    useServiceList,
    useDeleteService,
    useServiceStreamInvalidation,
} from '@/domains/service/hooks'
import {
    useIsProjectViewer,
    useProjectCan,
} from '@/lib/access/project-permissions'
import {
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjectsProjectIdServices,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'
import { useParams } from '@/routes/hooks'

import {
    useCreateServiceFlow,
    type CreateServiceOptions,
} from '../../_components/CreateService.flow'
import { CreateServiceWizard } from '../../_components/CreateServiceWizard'
import { ServiceDependencyGraphPanel } from '../../_components/ServiceDependencyGraphPanel'
import { IdChip } from '../../_components/workload/CopyButton'
import { RelativeTime } from '../../_components/workload/RelativeTime'
import {
    ListLoading,
    InlineError,
    SectionHeading,
} from '../../_components/workload/WorkloadStates'
import { enabledEnvironmentNamesByService } from '../../_utils/environment-link'
import {
    deleteConfirmationMatches,
    teardownFacts,
} from '../../_utils/teardown-preview'
import { latestBy } from '../../_utils/workload'

type ActivityFilter = 'all' | 'active' | 'inactive'

/**
 * Project Services — the services of THIS project (top-level only: sub-services
 * live inside their parent), the create wizard, delete, and the dependency graph.
 */
export function DashboardProjectServicesView() {
    const params = useParams(AuthDashboardProjectsProjectIdServices)
    const projectId = params.projectId || ''
    const canCreateService = useProjectCan(projectId, 'service:create')
    const canDeleteService = useProjectCan(projectId, 'service:delete')
    const isViewer = useIsProjectViewer(projectId)
    const serviceStream = useServiceStreamInvalidation(projectId)
    const deploymentStream = useProjectDeploymentStream(projectId)

    const servicesQuery = useServiceList({ query: { limit: 100, offset: 0 } })
    const deploymentsQuery = useDeploymentList({
        query: {
            filter: {
                projectId: { operator: 'eq' as const, value: projectId },
            },
            limit: 50,
            offset: 0,
        },
    })
    const deleteService = useDeleteService()
    const { submit: submitCreateService, creating } =
        useCreateServiceFlow(projectId)

    const [createDialogOpen, setCreateDialogOpen] = useState(false)
    const [searchQuery, setSearchQuery] = useState('')
    const [statusFilter, setStatusFilter] = useState<ActivityFilter>('all')
    const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null)
    const [deleteConfirmText, setDeleteConfirmText] = useState('')
    // Enabled only while the dialog is open for a real service id.
    const deletePreviews = useServicePreviews(deleteConfirmId ?? '')

    const localServices = useMemo(
        () =>
            filterProjectTopLevelServices(
                servicesQuery.data?.data ?? [],
                projectId
            ),
        [servicesQuery.data, projectId]
    )

    const filteredServices = useMemo(() => {
        const q = searchQuery.trim().toLowerCase()
        return localServices.filter((s) => {
            if (statusFilter === 'active' && !s.isActive) return false
            if (statusFilter === 'inactive' && s.isActive) return false
            if (!q) return true
            return (
                s.name.toLowerCase().includes(q) ||
                s.type.toLowerCase().includes(q) ||
                s.id.toLowerCase().includes(q)
            )
        })
    }, [localServices, searchQuery, statusFilter])

    const latestByService = useMemo(
        () => latestBy(deploymentsQuery.data?.data ?? [], (d) => d.serviceId),
        [deploymentsQuery.data]
    )

    const graphServices = useMemo(
        () =>
            localServices.map((s) => ({
                id: s.id,
                name: s.name,
                type: s.type,
                projectId,
                isActive: s.isActive,
            })),
        [localServices, projectId]
    )

    const environmentLinksQuery = useProjectServiceEnvironmentLinks(projectId)
    const serviceEnvironments = useMemo(
        () =>
            enabledEnvironmentNamesByService(environmentLinksQuery.data?.links),
        [environmentLinksQuery.data]
    )

    const handleCreateService = async (
        formData: unknown,
        options: CreateServiceOptions
    ): Promise<boolean> => {
        const created = await submitCreateService(formData, options)
        if (created) setCreateDialogOpen(false)
        return created
    }

    const handleDeleteService = async () => {
        if (!deleteConfirmId) return
        try {
            await deleteService.mutateAsync({ params: { id: deleteConfirmId } })
            toast.success('Service deleted')
            setDeleteConfirmId(null)
            setDeleteConfirmText('')
        } catch (err) {
            toast.error('Failed to delete service', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const deletingService =
        localServices.find((s) => s.id === deleteConfirmId) ?? null
    const deleteFacts = useMemo(
        () =>
            teardownFacts({
                domains: deletingService?.customDomains,
                environments: deletingService
                    ? serviceEnvironments[deletingService.id]
                    : undefined,
                previews: deletePreviews.data
                    ? deletePreviews.data.previews.length
                    : null,
            }),
        [deletingService, serviceEnvironments, deletePreviews.data]
    )
    const deleteConfirmed =
        deletingService !== null &&
        deleteConfirmationMatches(deleteConfirmText, deletingService.name)
    const streamStatus =
        serviceStream.status !== 'connected'
            ? serviceStream.status
            : deploymentStream.status
    const streamError =
        serviceStream.error?.message ?? deploymentStream.error?.message ?? null
    const lastEventAt = Math.max(
        serviceStream.lastEventAt ?? 0,
        deploymentStream.lastEventAt ?? 0
    )
    const filtered = searchQuery.trim() !== '' || statusFilter !== 'all'
    const clearFilters = () => {
        setSearchQuery('')
        setStatusFilter('all')
    }
    const activeCount = localServices.filter((s) => s.isActive).length
    const createButton = canCreateService ? (
        <Button
            size="sm"
            onClick={() => {
                setCreateDialogOpen(true)
            }}
        >
            <Plus className="mr-1.5 size-4" />
            Create service
        </Button>
    ) : null

    return (
        <div className="space-y-5">
            <SectionHeading
                title="Services"
                description="The services of this project. Sub-services are managed inside their parent service."
                actions={
                    <div className="flex items-center gap-3">
                        <Freshness
                            dataUpdatedAt={servicesQuery.dataUpdatedAt}
                        />
                        {localServices.length > 0 ? createButton : null}
                    </div>
                }
            />

            {isViewer ? <ProjectViewerNote /> : null}

            <StreamReconnectBanner
                status={streamStatus}
                lastEventAt={lastEventAt > 0 ? lastEventAt : null}
                lastError={streamError}
            />

            {servicesQuery.isError ? (
                <InlineError
                    title="Could not load services"
                    error={servicesQuery.error}
                    onRetry={() => void servicesQuery.refetch()}
                />
            ) : null}

            {servicesQuery.isLoading ? (
                <ListLoading
                    label="Loading services"
                    waitingOn="the services list"
                    columns={4}
                />
            ) : servicesQuery.isError ? null : localServices.length === 0 ? (
                <EmptyState
                    icon={Settings}
                    title="No services in this project yet"
                    description="A service is one thing you deploy: a web app, an API, a worker or a compose stack. Create the first one from a Git repository, an image or an upload."
                    action={
                        canCreateService
                            ? {
                                  label: 'Create your first service',
                                  onClick: () => {
                                      setCreateDialogOpen(true)
                                  },
                              }
                            : undefined
                    }
                />
            ) : (
                <>
                    <StatStrip>
                        <StatStripItem
                            label="Services"
                            value={localServices.length}
                        />
                        <StatStripItem
                            label="Switched on"
                            value={activeCount}
                            tone={activeCount > 0 ? 'live' : undefined}
                            hint={`${String(localServices.length - activeCount)} off`}
                        />
                        <StatStripItem
                            label="Deployments"
                            value={
                                deploymentsQuery.isError
                                    ? undefined
                                    : deploymentsQuery.data?.data.length
                            }
                            hint={
                                deploymentsQuery.isError
                                    ? 'unavailable'
                                    : 'latest 50'
                            }
                        />
                    </StatStrip>

                    <Card>
                        <CardHeader>
                            <CardTitle>All services</CardTitle>
                            <CardDescription>
                                {filteredServices.length} of{' '}
                                {localServices.length} shown
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative min-w-52 flex-1 md:max-w-sm">
                                    <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                                    <Input
                                        placeholder="Search by name, type or id"
                                        className="pl-9"
                                        value={searchQuery}
                                        onChange={(e) => {
                                            setSearchQuery(e.target.value)
                                        }}
                                        aria-label="Search services"
                                    />
                                </div>
                                <Select
                                    value={statusFilter}
                                    onValueChange={(v) => {
                                        setStatusFilter(v as ActivityFilter)
                                    }}
                                >
                                    <SelectTrigger
                                        className="w-40"
                                        aria-label="Filter by switch"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">
                                            On and off
                                        </SelectItem>
                                        <SelectItem value="active">
                                            Switched on
                                        </SelectItem>
                                        <SelectItem value="inactive">
                                            Switched off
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
                            </div>

                            {filteredServices.length === 0 ? (
                                <FilteredEmptyState
                                    label="No service matches these filters."
                                    onClear={clearFilters}
                                />
                            ) : (
                                <div className="overflow-x-auto rounded-lg border">
                                    <Table>
                                        <TableHeader className="bg-card sticky top-0">
                                            <TableRow>
                                                <TableHead>Service</TableHead>
                                                <TableHead>Type</TableHead>
                                                <TableHead>Switch</TableHead>
                                                <TableHead>
                                                    Latest deployment
                                                </TableHead>
                                                <TableHead className="text-right">
                                                    Actions
                                                </TableHead>
                                            </TableRow>
                                        </TableHeader>
                                        <TableBody>
                                            {filteredServices.map((service) => {
                                                const latest =
                                                    latestByService.get(
                                                        service.id
                                                    )
                                                return (
                                                    <TableRow
                                                        key={service.id}
                                                        className="hover:bg-muted/40"
                                                    >
                                                        <TableCell>
                                                            <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                                                projectId={
                                                                    projectId
                                                                }
                                                                serviceId={
                                                                    service.id
                                                                }
                                                                className="font-medium hover:underline"
                                                            >
                                                                {service.name}
                                                            </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                                            <div>
                                                                <IdChip
                                                                    id={
                                                                        service.id
                                                                    }
                                                                    label={`Copy id of ${service.name}`}
                                                                />
                                                            </div>
                                                        </TableCell>
                                                        <TableCell>
                                                            <Badge variant="outline">
                                                                {service.type}
                                                            </Badge>
                                                        </TableCell>
                                                        <TableCell>
                                                            <StatusBadge
                                                                status={
                                                                    service.isActive
                                                                        ? 'active'
                                                                        : 'inactive'
                                                                }
                                                            />
                                                        </TableCell>
                                                        <TableCell>
                                                            {deploymentsQuery.isError ? (
                                                                <span className="text-muted-foreground">
                                                                    —
                                                                </span>
                                                            ) : deploymentsQuery.isLoading ? (
                                                                <span className="text-muted-foreground text-sm">
                                                                    Loading…
                                                                </span>
                                                            ) : latest ? (
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <StatusBadge
                                                                        status={
                                                                            latest.status
                                                                        }
                                                                    />
                                                                    <RelativeTime
                                                                        value={
                                                                            latest.createdAt
                                                                        }
                                                                        className="text-muted-foreground text-sm"
                                                                    />
                                                                </div>
                                                            ) : (
                                                                <span className="text-muted-foreground text-sm">
                                                                    Never
                                                                    deployed
                                                                </span>
                                                            )}
                                                        </TableCell>
                                                        <TableCell>
                                                            <div className="flex items-center justify-end gap-1">
                                                                <Button
                                                                    asChild
                                                                    variant="outline"
                                                                    size="sm"
                                                                >
                                                                    <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                                                        projectId={
                                                                            projectId
                                                                        }
                                                                        serviceId={
                                                                            service.id
                                                                        }
                                                                    >
                                                                        Open
                                                                    </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                                                </Button>
                                                                <Button
                                                                    variant="ghost"
                                                                    size="icon"
                                                                    className="text-destructive hover:text-destructive size-8"
                                                                    title="Delete service"
                                                                    aria-label={`Delete ${service.name}`}
                                                                    disabled={
                                                                        !canDeleteService
                                                                    }
                                                                    onClick={() => {
                                                                        setDeleteConfirmText(
                                                                            ''
                                                                        )
                                                                        setDeleteConfirmId(
                                                                            service.id
                                                                        )
                                                                    }}
                                                                >
                                                                    <Trash2 className="size-4" />
                                                                </Button>
                                                            </div>
                                                        </TableCell>
                                                    </TableRow>
                                                )
                                            })}
                                        </TableBody>
                                    </Table>
                                </div>
                            )}
                        </CardContent>
                    </Card>

                    <ServiceDependencyGraphPanel
                        services={graphServices}
                        serviceEnvironments={serviceEnvironments}
                        title="Service dependency graph"
                        description="Declared dependency links between services in this project."
                    />
                </>
            )}

            {createDialogOpen ? (
                <CreateServiceWizard
                    open={createDialogOpen}
                    onOpenChange={setCreateDialogOpen}
                    projectId={projectId}
                    onConfirm={handleCreateService}
                    creating={creating}
                />
            ) : null}

            <Dialog
                open={deletingService !== null}
                onOpenChange={(o) => {
                    if (!o) {
                        setDeleteConfirmId(null)
                        setDeleteConfirmText('')
                    }
                }}
            >
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>
                            Delete service “{deletingService?.name ?? ''}”?
                        </DialogTitle>
                        <DialogDescription>
                            This permanently deletes the service, its
                            sub-services and their deployment records. This
                            cannot be undone.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-2">
                        <p className="text-sm font-medium">
                            What will be removed
                        </p>
                        <dl className="border-border/60 divide-border/60 divide-y rounded-lg border text-xs">
                            {deleteFacts.map((fact) => (
                                <div
                                    key={fact.key}
                                    className="flex items-start justify-between gap-4 px-3 py-2"
                                >
                                    <dt className="text-muted-foreground">
                                        {fact.label}
                                    </dt>
                                    <dd
                                        className={
                                            fact.reported
                                                ? 'text-right'
                                                : 'text-muted-foreground text-right'
                                        }
                                    >
                                        {fact.value}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    </div>

                    <div className="space-y-1.5">
                        <label
                            htmlFor="delete-service-confirm"
                            className="text-muted-foreground text-xs"
                        >
                            Type{' '}
                            <strong className="text-foreground font-mono">
                                {deletingService?.name ?? ''}
                            </strong>{' '}
                            to confirm
                        </label>
                        <Input
                            id="delete-service-confirm"
                            value={deleteConfirmText}
                            autoComplete="off"
                            onChange={(e) => {
                                setDeleteConfirmText(e.target.value)
                            }}
                        />
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setDeleteConfirmId(null)
                                setDeleteConfirmText('')
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => void handleDeleteService()}
                            disabled={
                                deleteService.isPending || !deleteConfirmed
                            }
                        >
                            {deleteService.isPending
                                ? 'Deleting…'
                                : 'Delete service'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    )
}
