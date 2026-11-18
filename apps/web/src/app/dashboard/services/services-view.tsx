'use client'

import {
    GitBranch,
    Plus,
    RefreshCw,
    Search,
    Server,
    Trash2,
} from 'lucide-react'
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
    PageHeader,
    PageErrorState,
    ScopeLabel,
    StatusBadge,
    StatStrip,
    StatStripItem,
    EmptyState,
    FilteredEmptyState,
} from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import { ContentReserve } from '@/components/dashboard/Skeletons'
import {
    useDeploymentList,
    useServicePreviews,
} from '@/domains/deployment/hooks'
import {
    useProjectList,
    useProjectServiceEnvironmentLinks,
} from '@/domains/project/hooks'
import { useDeleteService, useServiceList } from '@/domains/service/hooks'
import { useCan } from '@/lib/access/permissions'
import { useProjectCan } from '@/lib/access/project-permissions'
import {
    UNKNOWN_ORPC_ERROR_MESSAGE,
    getErrorMessage,
    isDefinedORPCError,
} from '@/lib/orpc/typed-errors'
import {
    AuthDashboardProjects,
    AuthDashboardProjectsProjectIdServicesServiceId,
    AuthDashboardProjectsProjectId,
    AuthDashboardServices,
} from '@/routes'
import { usePush, useSearchParams } from '@/routes/hooks'

import { useCreateServiceFlow } from '../projects/_components/CreateService.flow'
import { CreateServiceWizard } from '../projects/_components/CreateServiceWizard'
import { IdChip } from '../projects/_components/workload/CopyButton'
import {
    errorReason,
    useSlowLoading,
} from '../projects/_components/workload/WorkloadStates'
import { enabledEnvironmentNamesByService } from '../projects/_utils/environment-link'
import {
    deleteConfirmationMatches,
    teardownFacts,
} from '../projects/_utils/teardown-preview'
import { latestBy } from '../projects/_utils/workload'

type ActivityFilter = 'all' | 'active' | 'inactive'

type ServiceRow = NonNullable<
    NonNullable<ReturnType<typeof useServiceList>['data']>['data']
>[number]

/** The same input the view's `useServiceList` reads, so the loader's key matches. */
export const SERVICES_INPUT = { query: { limit: 100, offset: 0 } } as const

export function ServicesView() {
    const pushProjects = usePush(AuthDashboardProjects)
    const routeSearch = useSearchParams(AuthDashboardServices)
    const [search, setSearch] = useState('')
    const [activity, setActivity] = useState<ActivityFilter>('all')
    // `?project=` is the project scope: the project tab and the deleted
    // `/projects/[id]/services` route both land here with it. The select below
    // starts from the URL so the table matches the link that opened it.
    const [projectFilter, setProjectFilter] = useState(
        routeSearch.project ?? 'all'
    )
    const canCreateOnPlatform = useCan('service:create')
    const canDeleteOnPlatform = useCan('service:delete')
    // With one project in scope, the project role is the authority the API will
    // check; a fleet-wide list can only answer for the platform role, so a row
    // the caller cannot delete is refused by the API (and reported as such).
    const scopedProjectId = projectFilter === 'all' ? '' : projectFilter
    const canCreateInScope = useProjectCan(scopedProjectId, 'service:create')
    const canDeleteInScope = useProjectCan(scopedProjectId, 'service:delete')
    const canCreateService = canCreateOnPlatform || canCreateInScope
    const canDeleteService = canDeleteOnPlatform || canDeleteInScope
    // The wizard creates inside ONE project. A fleet-wide list asks for that
    // project first; an already-set project filter is the answer, so no default
    // is ever invented.
    const [createProjectId, setCreateProjectId] = useState<string | null>(null)
    const [pickerOpen, setPickerOpen] = useState(false)
    const [pickedProjectId, setPickedProjectId] = useState('')
    const [deleting, setDeleting] = useState<ServiceRow | null>(null)
    const [deleteConfirmText, setDeleteConfirmText] = useState('')
    const deleteService = useDeleteService()
    const deletePreviews = useServicePreviews(deleting?.id ?? '')
    const deleteEnvLinks = useProjectServiceEnvironmentLinks(
        deleting?.projectId ?? ''
    )

    const servicesQuery = useServiceList(SERVICES_INPUT)
    const projectsQuery = useProjectList({ query: { limit: 100, offset: 0 } })
    const deploymentsQuery = useDeploymentList({
        query: { limit: 100, offset: 0 },
    })
    const slow = useSlowLoading(servicesQuery.isLoading)

    const services = useMemo(
        () => servicesQuery.data?.data ?? [],
        [servicesQuery.data]
    )
    const projectNames = useMemo(
        () =>
            new Map(
                (projectsQuery.data?.data ?? []).map((p) => [p.id, p.name])
            ),
        [projectsQuery.data]
    )
    const serviceNames = useMemo(
        () => new Map(services.map((s) => [s.id, s.name])),
        [services]
    )
    const latestByService = useMemo(
        () => latestBy(deploymentsQuery.data?.data ?? [], (d) => d.serviceId),
        [deploymentsQuery.data]
    )
    const serviceEnvironments = useMemo(
        () => enabledEnvironmentNamesByService(deleteEnvLinks.data?.links),
        [deleteEnvLinks.data]
    )
    const deleteFacts = useMemo(
        () =>
            teardownFacts({
                domains: deleting?.customDomains,
                environments: deleting
                    ? serviceEnvironments[deleting.id]
                    : undefined,
                previews: deletePreviews.data
                    ? deletePreviews.data.previews.length
                    : null,
            }),
        [deleting, serviceEnvironments, deletePreviews.data]
    )
    const deleteConfirmed =
        deleting !== null &&
        deleteConfirmationMatches(deleteConfirmText, deleting.name)

    const openCreate = () => {
        if (projectFilter !== 'all') {
            setCreateProjectId(projectFilter)
            return
        }
        setPickedProjectId('')
        setPickerOpen(true)
    }

    const handleDelete = async () => {
        if (deleting === null) return
        try {
            await deleteService.mutateAsync({ params: { id: deleting.id } })
            toast.success(`Service “${deleting.name}” deleted`)
            setDeleting(null)
            setDeleteConfirmText('')
        } catch (err) {
            toast.error('Failed to delete service', {
                description: isDefinedORPCError(err)
                    ? getErrorMessage(err, 'Unknown error')
                    : UNKNOWN_ORPC_ERROR_MESSAGE,
            })
        }
    }

    const rows = useMemo(() => {
        const q = search.trim().toLowerCase()
        return services.filter((s) => {
            if (activity === 'active' && !s.isActive) return false
            if (activity === 'inactive' && s.isActive) return false
            if (projectFilter !== 'all' && s.projectId !== projectFilter)
                return false
            if (!q) return true
            return (
                s.name.toLowerCase().includes(q) ||
                s.id.toLowerCase().includes(q) ||
                s.type.toLowerCase().includes(q)
            )
        })
    }, [services, search, activity, projectFilter])

    if (servicesQuery.error) {
        return (
            <PageErrorState
                title="Could not load services"
                message={errorReason(servicesQuery.error)}
                onRetry={() => void servicesQuery.refetch()}
            />
        )
    }

    if (servicesQuery.isLoading) {
        return (
            <div className="space-y-4">
                <ContentReserve shape="table" label="Loading services" />
                {slow ? (
                    <p
                        role="status"
                        className="text-status-pending text-sm font-medium"
                    >
                        Still loading — waiting on the platform API to return
                        services. It may be starting.
                    </p>
                ) : null}
            </div>
        )
    }

    const deployDataOk = !deploymentsQuery.isError
    const activeCount = services.filter((s) => s.isActive).length
    const lastOk = [...latestByService.values()].filter(
        (d) => d.status === 'success'
    ).length
    const lastFailed = [...latestByService.values()].filter(
        (d) => d.status === 'failed'
    ).length
    const filtered =
        search.trim() !== '' || activity !== 'all' || projectFilter !== 'all'
    const clear = () => {
        setSearch('')
        setActivity('all')
        setProjectFilter('all')
    }

    return (
        <div className="space-y-5">
            <PageHeader
                eyebrow="Workloads"
                title="Services"
                description="Every service of every project, with whether it is switched on and how its latest deployment went. Open one to deploy, configure or read its logs."
                chips={[<ScopeLabel scope="mesh" key="scope" />]}
                actions={
                    <>
                        {canCreateService ? (
                            <Button type="button" onClick={openCreate}>
                                <Plus className="mr-1.5 size-4" />
                                Create service
                            </Button>
                        ) : null}
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => {
                                void servicesQuery.refetch()
                                void deploymentsQuery.refetch()
                            }}
                            disabled={servicesQuery.isFetching}
                        >
                            <RefreshCw
                                className={`mr-1.5 size-4 ${servicesQuery.isFetching ? 'animate-spin motion-reduce:animate-none' : ''}`}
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

            {services.length === 0 ? (
                <EmptyState
                    icon={Server}
                    title="No services yet"
                    description="A service is one thing you deploy: a web app, an API, a worker or a compose stack. Create the first one from a Git repository, an image or an upload."
                    action={
                        canCreateService && projectNames.size > 0
                            ? { label: 'Create a service', onClick: openCreate }
                            : {
                                  label: 'Go to projects',
                                  onClick: () => {
                                      pushProjects({})
                                  },
                              }
                    }
                />
            ) : (
                <>
                    <StatStrip>
                        <StatStripItem
                            label="Services"
                            value={services.length}
                        />
                        <StatStripItem
                            label="Switched on"
                            value={activeCount}
                            tone={activeCount > 0 ? 'live' : undefined}
                            hint={`${String(services.length - activeCount)} off`}
                        />
                        <StatStripItem
                            label="Last deploy succeeded"
                            value={deployDataOk ? lastOk : undefined}
                            hint={
                                deployDataOk
                                    ? undefined
                                    : 'deployments unavailable'
                            }
                            tone={lastOk > 0 ? 'live' : undefined}
                        />
                        <StatStripItem
                            label="Last deploy failed"
                            value={deployDataOk ? lastFailed : undefined}
                            tone={lastFailed > 0 ? 'danger' : undefined}
                        />
                    </StatStrip>

                    <Card>
                        <CardHeader>
                            <CardTitle>All services</CardTitle>
                            <CardDescription>
                                {rows.length} of {services.length} shown.
                                Sub-services are listed under their parent’s
                                name.
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="relative min-w-52 flex-1 md:max-w-sm">
                                    <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                                    <Input
                                        value={search}
                                        onChange={(event) => {
                                            setSearch(event.target.value)
                                        }}
                                        placeholder="Search by name, type or id"
                                        className="pl-9"
                                        aria-label="Search services"
                                    />
                                </div>
                                <Select
                                    value={projectFilter}
                                    onValueChange={setProjectFilter}
                                >
                                    <SelectTrigger
                                        className="w-48"
                                        aria-label="Filter by project"
                                    >
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">
                                            All projects
                                        </SelectItem>
                                        {[...projectNames.entries()].map(
                                            ([id, name]) => (
                                                <SelectItem key={id} value={id}>
                                                    {name}
                                                </SelectItem>
                                            )
                                        )}
                                    </SelectContent>
                                </Select>
                                <Select
                                    value={activity}
                                    onValueChange={(v) => {
                                        setActivity(v as ActivityFilter)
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
                                        onClick={clear}
                                    >
                                        Clear filters
                                    </Button>
                                ) : null}
                            </div>

                            {rows.length === 0 ? (
                                <FilteredEmptyState
                                    label="No service matches these filters."
                                    onClear={clear}
                                />
                            ) : (
                                <div className="overflow-x-auto rounded-lg border">
                                    <Table>
                                        <TableHeader className="bg-card sticky top-0">
                                            <TableRow>
                                                <TableHead>Service</TableHead>
                                                <TableHead>Project</TableHead>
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
                                            {rows.map((s) => {
                                                const deploy =
                                                    latestByService.get(s.id)
                                                const parentName = s.parentId
                                                    ? serviceNames.get(
                                                          s.parentId
                                                      )
                                                    : undefined
                                                return (
                                                    <TableRow
                                                        key={s.id}
                                                        className="hover:bg-muted/40"
                                                    >
                                                        <TableCell>
                                                            <AuthDashboardProjectsProjectIdServicesServiceId.Link
                                                                projectId={
                                                                    s.projectId
                                                                }
                                                                serviceId={s.id}
                                                                className="inline-flex items-center gap-1.5 font-medium hover:underline"
                                                            >
                                                                {s.parentId ? (
                                                                    <GitBranch
                                                                        className="text-muted-foreground size-3.5"
                                                                        aria-label="Sub-service"
                                                                    />
                                                                ) : null}
                                                                {s.name}
                                                            </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                                                            {parentName ? (
                                                                <p className="text-muted-foreground text-sm">
                                                                    sub-service
                                                                    of{' '}
                                                                    {parentName}
                                                                </p>
                                                            ) : null}
                                                            <div className="flex items-center gap-2">
                                                                <Badge
                                                                    variant="outline"
                                                                    className="text-xs"
                                                                >
                                                                    {s.type}
                                                                </Badge>
                                                                <IdChip
                                                                    id={s.id}
                                                                    label={`Copy id of ${s.name}`}
                                                                />
                                                            </div>
                                                        </TableCell>
                                                        <TableCell>
                                                            {projectNames.get(
                                                                s.projectId
                                                            ) ? (
                                                                <AuthDashboardProjectsProjectId.Link
                                                                    projectId={
                                                                        s.projectId
                                                                    }
                                                                    className="hover:underline"
                                                                >
                                                                    {projectNames.get(
                                                                        s.projectId
                                                                    )}
                                                                </AuthDashboardProjectsProjectId.Link>
                                                            ) : (
                                                                <span className="text-muted-foreground">
                                                                    —
                                                                </span>
                                                            )}
                                                        </TableCell>
                                                        <TableCell>
                                                            <StatusBadge
                                                                status={
                                                                    s.isActive
                                                                        ? 'active'
                                                                        : 'inactive'
                                                                }
                                                            />
                                                        </TableCell>
                                                        <TableCell>
                                                            {!deployDataOk ? (
                                                                <span className="text-muted-foreground">
                                                                    —
                                                                </span>
                                                            ) : deploy ? (
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <StatusBadge
                                                                        status={
                                                                            deploy.status
                                                                        }
                                                                    />
                                                                    <Time
                                                                        iso={
                                                                            deploy.createdAt
                                                                        }
                                                                        className="text-muted-foreground text-sm"
                                                                    />
                                                                </div>
                                                            ) : (
                                                                <span className="text-muted-foreground text-sm">
                                                                    None in the
                                                                    latest runs
                                                                </span>
                                                            )}
                                                        </TableCell>
                                                        <TableCell className="text-right">
                                                            {canDeleteService ? (
                                                                <Button
                                                                    variant="ghost"
                                                                    size="icon"
                                                                    className="text-destructive hover:text-destructive size-8"
                                                                    title="Delete service"
                                                                    aria-label={`Delete ${s.name}`}
                                                                    onClick={() => {
                                                                        setDeleteConfirmText(
                                                                            ''
                                                                        )
                                                                        setDeleting(
                                                                            s
                                                                        )
                                                                    }}
                                                                >
                                                                    <Trash2 className="size-4" />
                                                                </Button>
                                                            ) : null}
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
                </>
            )}

            <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Which project?</DialogTitle>
                        <DialogDescription>
                            A service belongs to one project. Choose where this
                            one goes — the wizard creates it there, and nothing
                            is picked for you.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-1.5">
                        <label
                            htmlFor="create-service-project"
                            className="text-muted-foreground text-xs"
                        >
                            Project
                        </label>
                        <Select
                            value={pickedProjectId}
                            onValueChange={setPickedProjectId}
                        >
                            <SelectTrigger
                                id="create-service-project"
                                aria-label="Project for the new service"
                            >
                                <SelectValue placeholder="Choose a project…" />
                            </SelectTrigger>
                            <SelectContent>
                                {[...projectNames.entries()].map(
                                    ([id, name]) => (
                                        <SelectItem key={id} value={id}>
                                            {name}
                                        </SelectItem>
                                    )
                                )}
                            </SelectContent>
                        </Select>
                    </div>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setPickerOpen(false)
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            disabled={pickedProjectId === ''}
                            onClick={() => {
                                setPickerOpen(false)
                                setCreateProjectId(pickedProjectId)
                            }}
                        >
                            Continue
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {createProjectId !== null ? (
                <CreateServiceDialog
                    projectId={createProjectId}
                    onClose={() => {
                        setCreateProjectId(null)
                    }}
                />
            ) : null}

            <Dialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setDeleting(null)
                        setDeleteConfirmText('')
                    }
                }}
            >
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>
                            Delete service “{deleting?.name ?? ''}”?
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
                                {deleting?.name ?? ''}
                            </strong>{' '}
                            to confirm
                        </label>
                        <Input
                            id="delete-service-confirm"
                            value={deleteConfirmText}
                            autoComplete="off"
                            onChange={(event) => {
                                setDeleteConfirmText(event.target.value)
                            }}
                        />
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => {
                                setDeleting(null)
                                setDeleteConfirmText('')
                            }}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => void handleDelete()}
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

/**
 * The wizard needs one `projectId` for its whole life, including the post-create
 * navigation, so it mounts only once the project is known.
 */
function CreateServiceDialog({
    projectId,
    onClose,
}: {
    projectId: string
    onClose: () => void
}) {
    const { submit, creating } = useCreateServiceFlow(projectId)
    return (
        <CreateServiceWizard
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            projectId={projectId}
            onConfirm={submit}
            creating={creating}
        />
    )
}
