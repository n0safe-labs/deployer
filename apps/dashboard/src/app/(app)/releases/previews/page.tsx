'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { ReleasePreview } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    ReadError,
    SearchInput,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import {
    useDestroyPreview,
    useExtendPreview,
    useReleasePreviews,
} from '@/domains/releases/hooks'
import { useProjectGroups } from '@/domains/tree/use-project-groups'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useNow } from '@/lib/use-now'
import { useUrlState } from '@/lib/use-url-state'

const LIST = {
    q: param.string(),
    /** Narrows the list to one project; set by links from a project page. */
    project: param.string(),
    sort: param.sort({ id: 'host', direction: 'asc' }),
}

function stateRank(preview: ReleasePreview, now: number): number {
    if (isExpired(preview, now)) return 0
    if (preview.provisioning === 'failed') return 1
    if (preview.provisioning === 'provisioning') return 2
    return 3
}

function sortRows(
    rows: readonly ReleasePreview[],
    sort: { id: string; direction: 'asc' | 'desc' } | null,
    now: number
): ReleasePreview[] {
    if (sort === null) return [...rows]
    const sign = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        switch (sort.id) {
            case 'state':
                return sign * (stateRank(a, now) - stateRank(b, now))
            case 'expires':
                return (
                    sign * (a.expiresAt ?? '').localeCompare(b.expiresAt ?? '')
                )
            default:
                return sign * a.host.localeCompare(b.host)
        }
    })
}

const DAY_HOURS = 24
const WEEK_HOURS = 24 * 7

function matches(preview: ReleasePreview, text: string): boolean {
    const needle = text.trim().toLowerCase()
    if (needle === '') return true
    return [
        preview.host,
        preview.serviceName,
        preview.projectName ?? '',
        preview.branch ?? '',
    ]
        .join(' ')
        .toLowerCase()
        .includes(needle)
}

function isExpired(preview: ReleasePreview, now: number): boolean {
    if (!preview.isActive) return true
    return preview.expiresAt !== null && Date.parse(preview.expiresAt) < now
}

export default function PreviewsPage() {
    const { state, set, reset } = useUrlState(LIST)
    const query = useReleasePreviews(
        state.project === '' ? undefined : state.project
    )
    const data = query.data
    const retry = () => void query.refetch()

    const extend = useExtendPreview()
    const destroy = useDestroyPreview()
    const [target, setTarget] = useState<ReleasePreview | null>(null)
    const projects = useProjectGroups()
    const groupPath = useMemo(
        () =>
            new Map(
                projects.items.map((project) => [project.id, project.path])
            ),
        [projects.items]
    )

    const now = useNow()
    const rows = sortRows(
        (data?.items ?? []).filter((preview) => matches(preview, state.q)),
        state.sort,
        now
    )

    const columns: DataTableColumn<ReleasePreview>[] = [
        {
            id: 'preview',
            header: 'Preview',
            primary: true,
            sortable: true,
            cell: (row) => (
                <div className="min-w-0">
                    <MonoId value={row.host} />
                    <p className="text-muted-foreground truncate text-xs">
                        {`Preview of the ${row.serviceName} service`}
                    </p>
                </div>
            ),
        },
        {
            id: 'project',
            header: 'Project',
            hideBelow: 'sm',
            cell: (row) => {
                const path = groupPath.get(row.projectId)
                return (
                    <AppLink
                        href={
                            path === undefined ? '/groups' : `/groups/${path}`
                        }
                        className="hover:underline"
                    >
                        {row.projectName ?? 'Open project'}
                    </AppLink>
                )
            },
        },
        {
            id: 'state',
            header: 'State',
            sortable: true,
            cell: (row) =>
                isExpired(row, now) ? (
                    <StatusMark tone="idle" word="Expired" />
                ) : row.provisioning === 'failed' ? (
                    <StatusMark tone="fault" word="Setup failed" />
                ) : row.provisioning === 'provisioning' ? (
                    <StatusMark tone="motion" word="Setting up" />
                ) : (
                    <StatusMark tone="live" word="Ready" />
                ),
        },
        {
            id: 'release',
            header: 'Deployment',
            hideBelow: 'sm',
            cell: (row) => (
                <AppLink
                    href={`/releases/${row.releaseId}`}
                    className="hover:underline"
                >
                    <DeploymentStatusMark status={row.releaseStatus} />
                </AppLink>
            ),
        },
        {
            id: 'source',
            header: 'Source',
            hideBelow: 'md',
            cell: (row) =>
                row.pullRequestUrl === null ? (
                    (row.branch ?? '—')
                ) : (
                    <a
                        href={row.pullRequestUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:underline"
                    >
                        {row.branch === null
                            ? 'Pull request'
                            : `Pull request on ${row.branch}`}
                    </a>
                ),
        },
        {
            id: 'expires',
            header: 'Expires',
            align: 'end',
            sortable: true,
            cell: (row) =>
                row.expiresAt === null ? (
                    <span className="text-muted-foreground">No expiry</span>
                ) : (
                    <Time value={row.expiresAt} />
                ),
        },
    ]

    const rowActions = (row: ReleasePreview): ActionMenuItem[] => [
        { label: 'Open deployment', href: `/releases/${row.releaseId}` },
        {
            label: 'Extend by 24 hours',
            onSelect: () => {
                extend.mutate({ id: row.id, hours: DAY_HOURS })
            },
        },
        {
            label: 'Extend by 7 days',
            onSelect: () => {
                extend.mutate({ id: row.id, hours: WEEK_HOURS })
            },
        },
        {
            label: 'Destroy preview',
            tone: 'danger',
            separatorBefore: true,
            onSelect: () => {
                setTarget(row)
            },
        },
    ]

    const filtered = state.q !== '' || state.project !== ''
    const previewsUnread = data?.notChecked.includes('previews')
    const projectsUnread = data?.notChecked.includes('projects')

    return (
        <PageFrame>
            <PageHeader
                title="Previews"
                description="Previews belong to services: a service with preview mode on runs one extra deployment of itself for each change. This lists them across projects; open a project to see how each one is wired."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            <ReleasesTabs />

            {previewsUnread && data !== undefined ? (
                <NotChecked
                    sources={[
                        `previews of ${String(data.unreadProjects)} ${data.unreadProjects === 1 ? 'project' : 'projects'}`,
                    ]}
                    onRetry={retry}
                />
            ) : null}

            <DataTable
                caption="Previews across projects"
                rows={rows}
                getRowId={(row) => row.id}
                columns={columns}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search previews"
                            placeholder="Search by address, service or branch"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={200}
                        />
                        {state.project === '' ? null : (
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                    set({ project: '' })
                                }}
                            >
                                Show every project
                            </Button>
                        )}
                        {data !== undefined &&
                        !projectsUnread &&
                        !previewsUnread ? (
                            <Badge>{`${String(rows.length)} ${rows.length === 1 ? 'preview' : 'previews'}`}</Badge>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the previews" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    projectsUnread ? (
                        <NotChecked
                            sources={[
                                'projects, so previews could not be listed',
                            ]}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No previews match"
                            hint="Change the search, or clear it to see every preview."
                            action={
                                <Button onClick={reset}>Clear filters</Button>
                            }
                        />
                    ) : previewsUnread ? undefined : (
                        <EmptyState
                            title="No previews yet"
                            hint="A preview appears when a pull request opens on a service that has preview mode on. Open a project, then the Previews tab of a service, to turn it on."
                            action={
                                <Button asChild variant="primary">
                                    <AppLink href="/groups">
                                        Open groups
                                    </AppLink>
                                </Button>
                            }
                        />
                    )
                }
                rowActions={rowActions}
                rowActionsLabel={(row) => `Actions for ${row.host}`}
                link={AppLink}
            />

            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Destroy preview ${target?.host ?? ''}?`}
                consequence="Its address, DNS record and running resource are removed now. This cannot be undone; open the pull request again to get a new preview."
                confirmLabel="Destroy preview"
                onConfirm={() =>
                    target === null
                        ? undefined
                        : destroy.mutateAsync({ id: target.id }).then(() => {
                              setTarget(null)
                          })
                }
                pending={destroy.pending}
            />
        </PageFrame>
    )
}
