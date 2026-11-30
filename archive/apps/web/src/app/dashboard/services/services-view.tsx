'use client'

import { GitBranch, Plus, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { EmptyState, EnvironmentBadge, PageFrame } from '@/components/dashboard'
import { FilterBar } from '@/components/dashboard/filters/FilterBar'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { DecisionDialog } from '@/components/forms'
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
import { installStage } from '@/lib/first-run/install-stage'
import { formatNumber } from '@/lib/format'
import { parseSort, useListQuery } from '@/lib/query'
import {
    AuthDashboardProjects,
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdServicesServiceId,
} from '@/routes'

import { useCreateServiceFlow } from '../projects/_components/CreateService.flow'
import { CreateServiceWizard } from '../projects/_components/CreateServiceWizard'
import { enabledEnvironmentNamesByService } from '../projects/_utils/environment-link'
import { teardownFacts } from '../projects/_utils/teardown-preview'
import { latestBy } from '../projects/_utils/workload'

import { ServiceRowActions } from './_components/service-row-actions'
import {
    PROJECT_OPTIONS_INPUT,
    SERVICES_PAGE_SIZE,
    SERVICES_SORT_OPTIONS,
    pageDeploymentsInput,
    projectNamesInput,
    servicesListInput,
    servicesListQuerySchema,
    type LatestDeployment,
    type ServiceRow,
} from './_models/services-list'

/**
 * Services — the one paged owner of the list (`wave-4/08 §3`).
 *
 * `/projects/[p]/services` is gone; `?project=` is this page's scope, and the
 * loader, the toolbar, the table and the pager all read the same URL. Every
 * filter reaches the API: no 100-row window is filtered in the browser and no
 * count is derived from the rows on screen.
 */
export function ServicesView() {
    const query = useListQuery(servicesListQuerySchema, { mode: 'ledger' })
    const { params } = query

    const servicesQuery = useServiceList(servicesListInput(params))
    const services = useMemo(
        () => servicesQuery.data?.data ?? [],
        [servicesQuery.data]
    )
    const total = servicesQuery.data?.meta.total ?? 0

    // The facet's universe (one bounded read) and the names of exactly the rows
    // on screen (one bounded read), so a row never prints `—` for its project.
    const projectsQuery = useProjectList(PROJECT_OPTIONS_INPUT)
    const pageProjectIds = useMemo(
        () => [...new Set(services.map((service) => service.projectId))],
        [services]
    )
    const pageProjectsQuery = useProjectList(projectNamesInput(pageProjectIds))
    const projectNames = useMemo(() => {
        const names = new Map<string, string>()
        for (const project of projectsQuery.data?.data ?? []) {
            names.set(project.id, project.name)
        }
        for (const project of pageProjectsQuery.data?.data ?? []) {
            names.set(project.id, project.name)
        }
        return names
    }, [projectsQuery.data, pageProjectsQuery.data])

    const pageServiceIds = useMemo(
        () => services.map((service) => service.id),
        [services]
    )
    const deploymentsQuery = useDeploymentList(
        pageDeploymentsInput(pageServiceIds)
    )
    const latestByService = useMemo(() => {
        const latest = latestBy(
            deploymentsQuery.data?.data ?? [],
            (deployment) => deployment.serviceId
        )
        const projected = new Map<string, LatestDeployment>()
        for (const [serviceId, deployment] of latest) {
            projected.set(serviceId, {
                status: deployment.status,
                createdAt: deployment.createdAt,
                domainUrl: deployment.domainUrl,
            })
        }
        return projected
    }, [deploymentsQuery.data])

    // Environments are a project fact: they are read once, and only when the
    // list is scoped (report: there is no fleet-wide environment-links read).
    const envLinks = useProjectServiceEnvironmentLinks(params.project)
    const environmentsByService = useMemo(
        () => enabledEnvironmentNamesByService(envLinks.data?.links),
        [envLinks.data]
    )

    const scopedProjectId = params.project
    // Both authorities are asked on every render; only the answer is combined.
    const canCreateOnPlatform = useCan('service:create')
    const canDeleteOnPlatform = useCan('service:delete')
    const canDeployOnPlatform = useCan('service:deploy')
    const canCreateInScope = useProjectCan(scopedProjectId, 'service:create')
    const canDeleteInScope = useProjectCan(scopedProjectId, 'service:delete')
    const canDeployInScope = useProjectCan(scopedProjectId, 'service:deploy')
    const canCreateService = canCreateOnPlatform || canCreateInScope
    const canDeleteService = canDeleteOnPlatform || canDeleteInScope
    const canDeployService = canDeployOnPlatform || canDeployInScope

    const [creating, setCreating] = useState(false)
    const [deleting, setDeleting] = useState<ServiceRow | null>(null)
    const deleteService = useDeleteService()
    const deletePreviews = useServicePreviews(deleting?.id ?? '')
    const deleteEnvLinks = useProjectServiceEnvironmentLinks(
        deleting?.projectId ?? ''
    )
    // The deleting row may sit outside the scoped project, so its teardown
    // facts come from ITS project's links, not the column's.
    const deleteEnvironments = useMemo(
        () => enabledEnvironmentNamesByService(deleteEnvLinks.data?.links),
        [deleteEnvLinks.data]
    )
    const deleteFacts = useMemo(
        () =>
            teardownFacts({
                domains: deleting?.customDomains,
                environments: deleting
                    ? deleteEnvironments[deleting.id]
                    : undefined,
                previews: deletePreviews.data
                    ? deletePreviews.data.previews.length
                    : null,
            }),
        [deleting, deleteEnvironments, deletePreviews.data]
    )

    const projectName =
        scopedProjectId === '' ? undefined : projectNames.get(scopedProjectId)

    // Only the keys this route's schema reads may become chips: the grammar's
    // other keys are absent from the parsed params, and a chip for a facet the
    // page does not filter by would describe a filter that is not applied.
    const filtersForBar = useMemo(
        () =>
            query.activeFilters.filter(
                (filter) => filter.key === 'q' || filter.key === 'project'
            ),
        [query.activeFilters]
    )
    // `?project=` is a SCOPE, not a filter: an empty project shows its first-run
    // state with Create, never "nothing matches these filters".
    const filtersActive = filtersForBar.some((filter) => filter.key === 'q')
    const sort = parseSort(params.sort)

    const columns = useMemo<DataTableColumn<ServiceRow>[]>(() => {
        const list: DataTableColumn<ServiceRow>[] = [
            {
                id: 'service',
                header: 'Service',
                priority: 1,
                sortKey: 'name',
                cell: (service) => (
                    <div className="min-w-0">
                        <AuthDashboardProjectsProjectIdServicesServiceId.Link
                            projectId={service.projectId}
                            serviceId={service.id}
                            className="inline-flex items-center gap-1.5 font-medium hover:underline"
                        >
                            {service.parentId ? (
                                <GitBranch
                                    className="text-muted-foreground size-4"
                                    aria-hidden
                                />
                            ) : null}
                            {service.name}
                        </AuthDashboardProjectsProjectIdServicesServiceId.Link>
                        <p className="text-muted-foreground truncate text-xs">
                            {service.parentId ? 'sub-service' : service.type}
                        </p>
                    </div>
                ),
            },
            {
                id: 'project',
                header: 'Project',
                priority: 3,
                cell: (service) => {
                    const name = projectNames.get(service.projectId)
                    return name === undefined ? (
                        <span
                            className="text-muted-foreground font-mono text-xs"
                            title={`Project ${service.projectId}`}
                        >
                            {service.projectId.slice(0, 8)}
                        </span>
                    ) : (
                        <AuthDashboardProjectsProjectId.Link
                            projectId={service.projectId}
                            className="hover:underline"
                        >
                            {name}
                        </AuthDashboardProjectsProjectId.Link>
                    )
                },
            },
            {
                id: 'switch',
                header: 'Switch',
                priority: 2,
                // ponytail: the vocabulary has no service-switch model (agent
                // 04's file); `lane` is the identical On/Off word set. Add
                // `serviceSwitch` there and swap this model.
                cell: (service) => (
                    <Status
                        model="lane"
                        value={service.isActive ? 'enabled' : 'disabled'}
                    />
                ),
            },
            {
                id: 'latest',
                header: 'Latest deployment',
                priority: 4,
                cell: (service) => {
                    if (deploymentsQuery.isError) {
                        return (
                            <span
                                className="text-muted-foreground"
                                title="The deployments read failed"
                            >
                                —
                            </span>
                        )
                    }
                    const deployment = latestByService.get(service.id)
                    if (deployment === undefined) {
                        return (
                            <span
                                className="text-muted-foreground text-sm"
                                title="No run of this service among the newest 100 deployments"
                            >
                                None in the latest runs
                            </span>
                        )
                    }
                    return (
                        <div className="flex flex-wrap items-center gap-2">
                            <Status
                                model="deployment"
                                value={deployment.status}
                                size="sm"
                            />
                            <Time
                                iso={deployment.createdAt}
                                className="text-muted-foreground text-sm"
                            />
                        </div>
                    )
                },
            },
        ]

        if (scopedProjectId !== '') {
            list.push({
                id: 'environments',
                header: 'Environments',
                priority: 5,
                cell: (service) => {
                    const names = environmentsByService[service.id] ?? []
                    if (names.length === 0) {
                        return (
                            <span className="text-muted-foreground text-sm">
                                None linked
                            </span>
                        )
                    }
                    const shown = names.slice(0, 3)
                    const rest = names.length - shown.length
                    return (
                        <div className="flex flex-wrap items-center gap-1">
                            {shown.map((name) => (
                                <EnvironmentBadge
                                    key={name}
                                    environment={name}
                                />
                            ))}
                            {rest > 0 ? (
                                <Badge variant="outline" className="text-xs">
                                    +{rest}
                                </Badge>
                            ) : null}
                        </div>
                    )
                },
            })
        }

        return list
    }, [
        deploymentsQuery.isError,
        environmentsByService,
        latestByService,
        projectNames,
        scopedProjectId,
    ])

    const servicesTotal = servicesQuery.data?.meta.total
    // One derivation for the first-run branch (wave-4/25 §5 #2): the counts this
    // page already reads, and an unread count never decides.
    const stage = installStage({
        projects: projectsQuery.data?.meta.total,
        services: servicesTotal,
    })
    const firstRun = stage === 'fleet-no-workload'
    const noProjects = projectsQuery.data?.meta.total === 0

    const countLine =
        servicesQuery.isPending && total === 0
            ? 'Loading services…'
            : `${formatNumber(total)} ${total === 1 ? 'service' : 'services'}`

    const openCreate = () => {
        setCreating(true)
    }

    const clearFilters = () => {
        query.clearFilters()
    }

    return (
        <PageFrame
            template="list"
            eyebrow="Workloads"
            title="Services"
            description={
                <span className="font-mono tabular-nums">
                    {countLine}
                    {scopedProjectId === '' ? null : (
                        <>
                            {' · '}
                            <AuthDashboardProjectsProjectId.Link
                                projectId={scopedProjectId}
                                className="underline underline-offset-4"
                            >
                                {projectName ?? 'this project'}
                            </AuthDashboardProjectsProjectId.Link>
                        </>
                    )}
                </span>
            }
            actions={
                <>
                    {scopedProjectId !== '' && canCreateService ? (
                        <Button type="button" onClick={openCreate}>
                            <Plus aria-hidden className="mr-1.5 size-4" />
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
                        <RefreshCw className="mr-1.5 size-4" aria-hidden />
                        Refresh
                    </Button>
                    <Button asChild variant="outline">
                        <AuthDashboardProjects.Link>
                            Projects
                        </AuthDashboardProjects.Link>
                    </Button>
                </>
            }
        >
            {noProjects ? null : (
                <FilterBar
                    query={{
                        params: query.params,
                        set: query.set,
                        clearFilters: query.clearFilters,
                        activeFilters: filtersForBar,
                    }}
                    searchPlaceholder="Search services"
                    facets={[
                        {
                            key: 'project',
                            label: 'Project',
                            options: [
                                { value: '', label: 'All projects' },
                                ...(projectsQuery.data?.data ?? []).map(
                                    (project) => ({
                                        value: project.id,
                                        label: project.name,
                                    })
                                ),
                            ],
                        },
                    ]}
                    sortOptions={SERVICES_SORT_OPTIONS}
                />
            )}

            <DataTableShell
                label="Services"
                caption="Services by project, switch and latest deployment"
                captionHidden
                rows={services}
                columns={columns}
                rowKey={(service) => service.id}
                rowHref={(service) =>
                    AuthDashboardProjectsProjectIdServicesServiceId({
                        projectId: service.projectId,
                        serviceId: service.id,
                    })
                }
                mobileFamily="A"
                sort={
                    sort === null
                        ? undefined
                        : { key: sort.key, dir: sort.direction }
                }
                onSortChange={(next) => {
                    query.set({
                        sort:
                            next.dir === 'desc' ? `${next.key}.desc` : next.key,
                    })
                }}
                isLoading={servicesQuery.isLoading}
                isFetching={servicesQuery.isFetching}
                error={servicesQuery.error}
                onRetry={() => {
                    void servicesQuery.refetch()
                }}
                pager={{
                    page: params.page,
                    pageSize: SERVICES_PAGE_SIZE,
                    total,
                    onPageChange: (page) => {
                        query.set({ page })
                    },
                }}
                filtered={{
                    active: filtersActive,
                    onClear: clearFilters,
                    label: 'No service matches these filters.',
                }}
                empty={
                    <EmptyState
                        variant={firstRun ? 'first-run' : 'zero'}
                        title={
                            noProjects
                                ? 'No services yet — a service lives in a project'
                                : scopedProjectId === ''
                                  ? 'No services yet'
                                  : 'No services in this project yet'
                        }
                        reason={
                            noProjects
                                ? 'Create a project first; a service is one thing you deploy: a web app, an API, a worker or a compose stack.'
                                : scopedProjectId === ''
                                  ? 'Choose a project in the filter above to create a service in it.'
                                  : 'A service is one thing you deploy: a web app, an API, a worker or a compose stack.'
                        }
                        action={
                            noProjects
                                ? {
                                      label: 'Create a project',
                                      href: AuthDashboardProjects({}),
                                  }
                                : scopedProjectId !== '' && canCreateService
                                  ? {
                                        label: 'Create your first service',
                                        onClick: openCreate,
                                    }
                                  : {
                                        label: 'Go to projects',
                                        href: AuthDashboardProjects({}),
                                    }
                        }
                    />
                }
                rowActionsHeader="Actions"
                rowActions={(service) => (
                    <ServiceRowActions
                        service={service}
                        latest={latestByService.get(service.id)}
                        canDeploy={canDeployService}
                        canDelete={canDeleteService}
                        onDelete={setDeleting}
                    />
                )}
            />

            {creating && scopedProjectId !== '' ? (
                <CreateServiceDialog
                    projectId={scopedProjectId}
                    onClose={() => {
                        setCreating(false)
                    }}
                />
            ) : null}

            <DecisionDialog
                level="typed"
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete ${deleting?.name ?? 'this service'}?`}
                objectName={deleting?.name ?? ''}
                confirmLabel="Delete service"
                consequence={`This permanently deletes the service, its sub-services and their deployment records, and cannot be undone. ${deleteFacts
                    .map((fact) => `${fact.label}: ${fact.value}`)
                    .join(' · ')}`}
                pending={deleteService.isPending}
                onConfirm={async () => {
                    if (deleting === null) return
                    await deleteService.mutateAsync({
                        params: { id: deleting.id },
                    })
                    toast.success(`Service “${deleting.name}” deleted`)
                    setDeleting(null)
                }}
            />
        </PageFrame>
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
