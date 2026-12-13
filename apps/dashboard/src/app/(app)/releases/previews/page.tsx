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
import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useNow } from '@/lib/state/use-now'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Groups, GroupsPath, ReleasesReleaseId } from '@/routes'

const LIST = {
    q: param.string(),
    /** Narrows the list to one project; set by links from a project page. */
    project: param.string(),
    sort: param.sort({ id: 'host', direction: 'asc' }),
}

function previewState(
    preview: ReleasePreview,
    now: number
): 'destroyed' | 'expired' | 'failed' | 'provisioning' | 'ready' {
    // Destroyed is a lifecycle end, not an expiry: the fleet keeps the row.
    if (!preview.isActive) return 'destroyed'
    if (preview.expiresAt !== null && Date.parse(preview.expiresAt) < now) {
        return 'expired'
    }
    if (preview.provisioning === 'failed') return 'failed'
    if (preview.provisioning === 'provisioning') return 'provisioning'
    return 'ready'
}

const STATE_RANK: Record<ReturnType<typeof previewState>, number> = {
    destroyed: 0,
    expired: 1,
    failed: 2,
    provisioning: 3,
    ready: 4,
}

function stateRank(preview: ReleasePreview, now: number): number {
    return STATE_RANK[previewState(preview, now)]
}

function previewHref(host: string): string {
    return /^https?:\/\//i.test(host) ? host : `https://${host}`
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
                    <a
                        href={previewHref(row.host)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={row.host}
                        className="block truncate font-mono text-sm hover:underline"
                    >
                        {row.host}
                    </a>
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
                            path === undefined
                                ? Groups()
                                : GroupsPath({
                                      path: path
                                          .split('/')
                                          .filter((part) => part !== ''),
                                  })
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
            cell: (row) => {
                const lifecycle = previewState(row, now)
                return (
                    <div className="min-w-0">
                        {lifecycle === 'destroyed' ? (
                            <StatusMark tone="idle" word="Destroyed" />
                        ) : lifecycle === 'expired' ? (
                            <StatusMark tone="idle" word="Expired" />
                        ) : lifecycle === 'failed' ? (
                            <StatusMark tone="fault" word="Setup failed" />
                        ) : lifecycle === 'provisioning' ? (
                            <StatusMark tone="motion" word="Setting up" />
                        ) : (
                            <StatusMark tone="live" word="Ready" />
                        )}
                        {lifecycle === 'failed' &&
                        row.provisioningError !== null ? (
                            <p
                                className="text-muted-foreground mt-1 line-clamp-2 max-w-64 text-xs"
                                title={row.provisioningError}
                            >
                                {row.provisioningError}
                            </p>
                        ) : null}
                    </div>
                )
            },
        },
        {
            id: 'release',
            header: 'Deployment',
            hideBelow: 'sm',
            cell: (row) => (
                <AppLink
                    href={ReleasesReleaseId({ releaseId: row.releaseId })}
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

    const rowActions = (row: ReleasePreview): ActionMenuItem[] => {
        const open = {
            label: 'Open deployment',
            href: ReleasesReleaseId({ releaseId: row.releaseId }),
        }
        // A destroyed preview has no lifecycle left: extending or destroying it again
        // would report success for something that no longer exists.
        if (!row.isActive) return [open]
        return [
            open,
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
    }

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
                                    <AppLink href={Groups()}>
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
