'use client'

import { MoreHorizontal, Plus } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@n0safe-labs/ui/components/shadcn/dropdown-menu'

import { EmptyState, PageFrame } from '@/components/dashboard'
import { FilterBar } from '@/components/dashboard/filters/FilterBar'
import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import {
    DataTableShell,
    type DataTableColumn,
    type DataTableSort,
} from '@/components/data-table/DataTableShell'
import {
    useCreateProject,
    useDeleteProject,
    useProjectListSuspense,
    useProjectStreamInvalidation,
    useTransferProjectOwnership,
    useUpdateProject,
} from '@/domains/project/hooks'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { formatNumber } from '@/lib/format'
import { formatSort, listQuerySchema, useListQuery } from '@/lib/query'
import {
    AuthDashboardProjectsProjectId,
    AuthDashboardProjectsProjectIdSettings,
} from '@/routes'

import {
    DeleteProjectDialog,
    ProjectFormSheet,
    TransferProjectDialog,
    type ProjectFormValues,
} from './_components/list/project-dialogs'
import { errorReason } from './_components/workload/WorkloadStates'
import {
    PROJECT_PAGE_SIZE,
    projectListInput,
    projectListSort,
    projectRunHref,
    type ProjectRow,
} from './_utils/project-overview'

type DialogState =
    | { kind: 'none' }
    | { kind: 'create' }
    | { kind: 'edit'; id: string }
    | { kind: 'delete'; id: string }
    | { kind: 'transfer'; id: string }

const HEADER = {
    eyebrow: 'Workloads',
    title: 'Projects',
    description:
        'Each project groups the services, environments and domains of one product.',
} as const

export function ProjectsSkeleton() {
    return <PageFrame template="list" {...HEADER} shape="table" rows={8} />
}

/** Row verbs resolve on the row alone: the API's owner tests, plus copy. */
function ProjectActions({
    project,
    isOwner,
    onRename,
    onTransfer,
    onDelete,
}: {
    project: ProjectRow
    isOwner: boolean
    onRename: () => void
    onTransfer: () => void
    onDelete: () => void
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Actions for ${project.name}`}
                >
                    <MoreHorizontal className="size-4" aria-hidden />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem asChild>
                    <AuthDashboardProjectsProjectId.Link projectId={project.id}>
                        Open
                    </AuthDashboardProjectsProjectId.Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                    <AuthDashboardProjectsProjectIdSettings.Link
                        projectId={project.id}
                    >
                        Settings
                    </AuthDashboardProjectsProjectIdSettings.Link>
                </DropdownMenuItem>
                <DropdownMenuItem
                    onSelect={() => {
                        void navigator.clipboard.writeText(project.id)
                        toast.success('Project id copied')
                    }}
                >
                    Copy id
                </DropdownMenuItem>
                {isOwner ? (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={onRename}>
                            Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={onTransfer}>
                            Transfer ownership
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            variant="destructive"
                            onSelect={onDelete}
                        >
                            Delete
                        </DropdownMenuItem>
                    </>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

export function DashboardProjectsView() {
    // The URL is the only state: search, sort and page survive reload and back.
    const query = useListQuery(listQuerySchema, { mode: 'ledger' })
    const order = projectListSort(query.params.sort)

    // One read: every count and the latest run arrive on the project row.
    const projectsQuery = useProjectListSuspense(
        projectListInput({
            q: query.params.q,
            sort: query.params.sort,
            page: query.params.page,
        })
    )
    const createProject = useCreateProject()
    const updateProject = useUpdateProject()
    const deleteProject = useDeleteProject()
    const transferProject = useTransferProjectOwnership()
    const { data: session } = useSession()
    useProjectStreamInvalidation(session?.user.id ?? null)
    const canCreateProject = useCan('project:create')
    const currentUserId = session?.user.id ?? null

    const [dialog, setDialog] = useState<DialogState>({ kind: 'none' })
    const [formError, setFormError] = useState<string | null>(null)

    const projects = projectsQuery.data.data
    const total = projectsQuery.data.meta.total
    const pages = Math.max(1, Math.ceil(total / PROJECT_PAGE_SIZE))

    const editing =
        dialog.kind === 'edit'
            ? (projects.find((p) => p.id === dialog.id) ?? null)
            : null
    const deleting =
        dialog.kind === 'delete'
            ? (projects.find((p) => p.id === dialog.id) ?? null)
            : null
    const transferring =
        dialog.kind === 'transfer'
            ? (projects.find((p) => p.id === dialog.id) ?? null)
            : null

    const closeDialog = () => {
        setFormError(null)
        setDialog({ kind: 'none' })
    }
    const openDialog = (next: DialogState) => {
        setFormError(null)
        setDialog(next)
    }

    const handleCreate = async (values: ProjectFormValues) => {
        try {
            await createProject.mutateAsync({
                name: values.name,
                description: values.description || null,
            })
            toast.success(`Project “${values.name}” created`)
            closeDialog()
        } catch (err) {
            setFormError(errorReason(err))
        }
    }

    const handleUpdate = async (values: ProjectFormValues) => {
        if (!editing) return
        try {
            await updateProject.mutateAsync({
                id: editing.id,
                name: values.name,
                description: values.description || null,
            })
            toast.success('Project updated')
            closeDialog()
        } catch (err) {
            setFormError(errorReason(err))
        }
    }

    const handleDelete = async () => {
        if (!deleting) return
        await deleteProject.mutateAsync({ params: { id: deleting.id } })
        toast.success(`Project “${deleting.name}” deleted`)
        closeDialog()
    }

    const handleTransfer = async (userId: string) => {
        if (!transferring) return
        await transferProject.mutateAsync({
            params: { id: transferring.id },
            body: { userId },
        })
        toast.success(`“${transferring.name}” transferred`)
        closeDialog()
    }

    const columns: readonly DataTableColumn<ProjectRow>[] = [
        {
            id: 'project',
            header: 'Project',
            priority: 1,
            sortKey: 'name',
            cell: (project) => (
                <div className="min-w-0">
                    <AuthDashboardProjectsProjectId.Link
                        projectId={project.id}
                        className="font-medium hover:underline"
                    >
                        {project.name}
                    </AuthDashboardProjectsProjectId.Link>
                    {project.description ? (
                        <p
                            className="text-muted-foreground truncate text-xs"
                            title={project.description}
                        >
                            {project.description}
                        </p>
                    ) : null}
                </div>
            ),
        },
        {
            id: 'services',
            header: 'Services',
            priority: 2,
            align: 'end',
            cell: (project) => (
                <span className="tabular-nums">
                    {formatNumber(project._count.services)}
                </span>
            ),
        },
        {
            id: 'lastRun',
            header: 'Last run',
            priority: 3,
            cell: (project) => {
                const last = project.latestDeployment
                if (!last) {
                    return (
                        <span className="text-muted-foreground text-xs">
                            Never deployed
                        </span>
                    )
                }
                return (
                    <span className="flex items-center gap-2">
                        <Status
                            model="deployment"
                            value={last.status}
                            form="badge"
                            size="sm"
                        />
                        <Link
                            href={projectRunHref(last.id)}
                            className="text-muted-foreground hover:text-foreground text-xs hover:underline"
                        >
                            <Time iso={last.createdAt} />
                        </Link>
                    </span>
                )
            },
        },
        {
            id: 'updated',
            header: 'Updated',
            priority: 4,
            sortKey: 'updatedAt',
            cell: (project) => (
                <Time
                    iso={project.updatedAt}
                    className="text-muted-foreground text-xs"
                />
            ),
        },
    ]

    const sort: DataTableSort = { key: order.key, dir: order.dir }

    return (
        <PageFrame
            template="list"
            {...HEADER}
            actions={
                canCreateProject ? (
                    <Button
                        onClick={() => {
                            openDialog({ kind: 'create' })
                        }}
                    >
                        <Plus className="mr-1.5 size-4" aria-hidden />
                        New project
                    </Button>
                ) : null
            }
        >
            <div className="space-y-3">
                <FilterBar
                    query={query}
                    searchPlaceholder="Search projects by name"
                />

                <DataTableShell
                    label="Projects"
                    caption={`${formatNumber(total)} project${total === 1 ? '' : 's'}${
                        pages > 1
                            ? ` · page ${String(query.params.page)} of ${String(pages)}`
                            : ''
                    }`}
                    captionHidden={false}
                    rows={projects}
                    columns={columns}
                    rowKey={(project) => project.id}
                    rowHref={(project) =>
                        AuthDashboardProjectsProjectId({
                            projectId: project.id,
                        })
                    }
                    density="compact"
                    stickyHeader
                    sort={sort}
                    onSortChange={(next) => {
                        query.set({ sort: formatSort(next.key, next.dir) })
                    }}
                    isFetching={projectsQuery.isFetching}
                    pager={{
                        page: query.params.page,
                        pageSize: PROJECT_PAGE_SIZE,
                        total,
                        onPageChange: (page) => {
                            query.set({ page })
                        },
                    }}
                    mobileFamily="A"
                    empty={
                        <EmptyState
                            variant="first-run"
                            title="No projects yet"
                            reason="A project is where your services live. Create one, then add a service from a Git repository, an image or an upload."
                            action={
                                canCreateProject
                                    ? {
                                          label: 'Create your first project',
                                          onClick: () => {
                                              openDialog({ kind: 'create' })
                                          },
                                      }
                                    : undefined
                            }
                        />
                    }
                    filtered={{
                        active: query.params.q.trim() !== '',
                        onClear: () => {
                            query.set({ q: '' })
                        },
                    }}
                    rowActions={(project) => {
                        const isOwner =
                            currentUserId !== null &&
                            project.ownerId === currentUserId
                        return (
                            <ProjectActions
                                project={project}
                                isOwner={isOwner}
                                onRename={() => {
                                    openDialog({ kind: 'edit', id: project.id })
                                }}
                                onTransfer={() => {
                                    openDialog({
                                        kind: 'transfer',
                                        id: project.id,
                                    })
                                }}
                                onDelete={() => {
                                    openDialog({ kind: 'delete', id: project.id })
                                }}
                            />
                        )
                    }}
                />
            </div>

            {dialog.kind === 'create' ? (
                <ProjectFormSheet
                    mode="create"
                    initial={{ name: '', description: '' }}
                    pending={createProject.isPending}
                    error={formError}
                    onSubmit={(values) => void handleCreate(values)}
                    onClose={closeDialog}
                />
            ) : null}
            {editing ? (
                <ProjectFormSheet
                    mode="edit"
                    initial={{
                        name: editing.name,
                        description: editing.description ?? '',
                    }}
                    pending={updateProject.isPending}
                    error={formError}
                    onSubmit={(values) => void handleUpdate(values)}
                    onClose={closeDialog}
                />
            ) : null}
            {deleting ? (
                <DeleteProjectDialog
                    name={deleting.name}
                    counts={deleting._count}
                    pending={deleteProject.isPending}
                    onConfirm={handleDelete}
                    onClose={closeDialog}
                />
            ) : null}
            {transferring ? (
                <TransferProjectDialog
                    projectId={transferring.id}
                    projectName={transferring.name}
                    pending={transferProject.isPending}
                    onConfirm={handleTransfer}
                    onClose={closeDialog}
                />
            ) : null}
        </PageFrame>
    )
}
