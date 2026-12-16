'use client'

import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { PullRequestPreview } from '@deployer/bff-contracts/modules/previews'
import {
    Button,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    InlineAlert,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { PreviewExtendSheet } from '@/domains/previews/components/preview-extend-sheet'
import { previewCopy } from '@/domains/previews/copy'
import { ConnectionDetailSheet } from '@/domains/previews/git-connections/components/connection-detail-sheet'
import { useGitConnections } from '@/domains/previews/git-connections/hooks'
import {
    canExtendPreview,
    canRedeployPreview,
    canRetryPreview,
    canTeardownPreview,
    checkStateLabel,
    checkStateTone,
    deploymentHref,
    isExpired,
    previewStatusLabel,
    previewStatusTone,
    refusalLabel,
    ttlLabel,
} from '@/domains/previews/pr-previews/model'
import {
    usePrPreviews,
    useRemovePrPreview,
    useRedeployPrPreview,
    useRetryPrPreview,
} from '@/domains/previews/pr-previews/hooks'
import { useTree } from '@/domains/tree/core/store'
import { savedViewAllowedFilterKeys } from '@deployer/bff-contracts/modules/saved-views'
import { SavedViewControls } from '@/domains/saved-views/components/saved-view-controls'
import { serialiseFilters } from '@/domains/saved-views/models'
import { useProjectGroups } from '@/domains/tree/hooks/use-project-groups'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useNow } from '@/lib/state/use-now'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { PreviewsPreviewId, SettingsIntegrationsGit } from '@/routes'

import { PreviewApprovalQueue } from './_components/preview-approval-queue'
import { PreviewTriggerSheet } from './_components/preview-trigger-sheet'
import {
    PROVIDER_FILTERS,
    PreviewsFilters,
    STATUS_FILTERS,
} from './_components/previews-filters'

const LIST = {
    provider: param.oneOf(PROVIDER_FILTERS, 'all'),
    status: param.oneOf(STATUS_FILTERS, 'all'),
    project: param.string(),
    service: param.string(),
    connection: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 200 }),
}

function shortSha(sha: string): string {
    return sha.slice(0, 7)
}

function savedString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

function previewHref(url: string): string {
    return /^https?:\/\//i.test(url) ? url : `https://${url}`
}

export default function PreviewsPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const projects = useProjectGroups()
    const tree = useTree()
    const gitConnections = useGitConnections()
    const services = tree.state.services
    const connections = gitConnections.data?.connections ?? []
    const query = usePrPreviews({
        ...(state.provider === 'all' ? {} : { provider: state.provider }),
        ...(state.status === 'all' ? {} : { status: state.status }),
        ...(state.project === '' ? {} : { projectId: state.project }),
        ...(state.service === '' ? {} : { serviceId: state.service }),
        ...(state.connection === '' ? {} : { connectionId: state.connection }),
        limit: state.limit,
        offset: state.offset,
    })
    const remove = useRemovePrPreview()
    const retryPreview = useRetryPrPreview()
    const redeployPreview = useRedeployPrPreview()
    const [target, setTarget] = useState<PullRequestPreview | null>(null)
    const [extendTarget, setExtendTarget] = useState<PullRequestPreview | null>(
        null
    )
    const [triggerOpen, setTriggerOpen] = useState(false)
    const [connectionId, setConnectionId] = useState<string | null>(null)

    const data = query.data
    const rows = data?.previews ?? []
    const now = useNow()

    const retry = () => {
        void query.refetch()
    }

    const projectNames = useMemo(
        () => new Map(projects.items.map((entry) => [entry.id, entry.name])),
        [projects.items]
    )

    const columns: DataTableColumn<PullRequestPreview>[] = [
        {
            id: 'preview',
            header: 'Preview',
            primary: true,
            cell: (row) => (
                <div className="min-w-0">
                    <AppLink
                        href={PreviewsPreviewId({ previewId: row.id })}
                        className="block truncate font-medium hover:underline"
                    >
                        {row.serviceName}
                        <span className="text-muted-foreground font-normal">
                            {` #${String(row.pullRequestNumber)}`}
                        </span>
                    </AppLink>
                    <p className="text-muted-foreground truncate text-xs">
                        <button
                            type="button"
                            className="hover:underline"
                            onClick={() => {
                                setConnectionId(row.connectionId)
                            }}
                        >
                            {row.connectionName}
                        </button>
                        {state.project === '' &&
                        projectNames.has(row.projectId) ? (
                            <span>
                                {` · ${projectNames.get(row.projectId) ?? ''}`}
                            </span>
                        ) : null}
                    </p>
                </div>
            ),
        },
        {
            id: 'repository',
            header: 'Repository',
            hideBelow: 'md',
            cell: (row) => (
                <a
                    href={row.repositoryUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="block max-w-56 truncate font-mono text-xs hover:underline"
                    title={row.repositoryFullName}
                >
                    {row.repositoryFullName}
                </a>
            ),
        },
        {
            id: 'branches',
            header: 'Branches',
            hideBelow: 'lg',
            cell: (row) => (
                <div className="min-w-0">
                    <p
                        className="max-w-56 truncate font-mono text-xs"
                        title={row.headBranch ?? row.headSha}
                    >
                        {row.headBranch ?? 'detached'}
                        <span className="text-muted-foreground">{' → '}</span>
                        {row.baseBranch}
                    </p>
                    <p
                        className="text-muted-foreground font-mono text-xs"
                        title={row.headSha}
                    >
                        {shortSha(row.headSha)}
                    </p>
                </div>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            cell: (row) => {
                const expired = isExpired(row, now)
                return (
                    <div className="min-w-0">
                        <StatusMark
                            tone={
                                expired ? 'idle' : previewStatusTone(row.status)
                            }
                            word={
                                expired
                                    ? 'Expired'
                                    : previewStatusLabel(row.status)
                            }
                        />
                        {row.statusDetail === null ? null : (
                            <p
                                className="text-muted-foreground mt-1 line-clamp-2 max-w-64 text-xs"
                                title={row.statusDetail}
                            >
                                {row.statusDetail}
                            </p>
                        )}
                        <p className="text-muted-foreground text-xs">
                            {ttlLabel(row, now)}
                        </p>
                    </div>
                )
            },
        },
        {
            id: 'check',
            header: 'Status check',
            hideBelow: 'sm',
            cell: (row) => {
                const check = row.statusCheck
                if (check === null) {
                    return (
                        <span className="text-muted-foreground text-sm">
                            Not checked
                        </span>
                    )
                }
                const refusal = refusalLabel(check.refusalReason, row.provider)
                return (
                    <div className="min-w-0">
                        <StatusMark
                            tone={checkStateTone(check.state)}
                            word={checkStateLabel(check.state)}
                        />
                        <p className="text-muted-foreground text-xs">
                            {check.context}
                        </p>
                        {refusal === null ? null : (
                            <p className="text-fault text-xs">{refusal}</p>
                        )}
                    </div>
                )
            },
        },
        {
            id: 'url',
            header: 'Preview URL',
            hideBelow: 'md',
            cell: (row) =>
                row.previewUrl === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <a
                        href={previewHref(row.previewUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="block max-w-56 truncate font-mono text-xs hover:underline"
                        title={row.previewUrl}
                    >
                        {row.previewUrl}
                    </a>
                ),
        },
        {
            id: 'deployment',
            header: 'Deployment',
            hideBelow: 'sm',
            cell: (row) => {
                const href = deploymentHref(row)
                if (href === null) {
                    return <span className="text-muted-foreground">—</span>
                }
                return (
                    <AppLink href={href} className="hover:underline">
                        {row.deploymentStatus === null ? (
                            'Open deployment'
                        ) : (
                            <DeploymentStatusMark
                                status={row.deploymentStatus}
                            />
                        )}
                    </AppLink>
                )
            },
        },
        {
            id: 'updated',
            header: 'Updated',
            align: 'end',
            hideBelow: 'lg',
            cell: (row) => <Time value={row.updatedAt} />,
        },
    ]

    const rowActions = (row: PullRequestPreview): ActionMenuItem[] => [
        { label: 'Inspect', href: PreviewsPreviewId({ previewId: row.id }) },
        ...(canRedeployPreview(row.status)
            ? [
                  {
                      label: previewCopy.actions.redeploy,
                      onSelect: () => {
                          redeployPreview.mutate(row.id)
                      },
                  },
              ]
            : []),
        ...(canRetryPreview(row.status)
            ? [
                  {
                      label: previewCopy.actions.retry,
                      onSelect: () => {
                          retryPreview.mutate(row.id)
                      },
                  },
              ]
            : []),
        ...(canExtendPreview(row.status)
            ? [
                  {
                      label: previewCopy.actions.extend,
                      onSelect: () => {
                          setExtendTarget(row)
                      },
                  },
              ]
            : []),
        // A destroying or destroyed preview has nothing left to tear down;
        // offering the action would claim one can change something.
        ...(canTeardownPreview(row.status)
            ? [
                  {
                      label: 'Delete preview',
                      tone: 'danger' as const,
                      separatorBefore: true,
                      onSelect: () => {
                          setTarget(row)
                      },
                  },
              ]
            : []),
    ]

    const filtered =
        state.provider !== 'all' ||
        state.status !== 'all' ||
        state.project !== '' ||
        state.service !== '' ||
        state.connection !== ''

    return (
        <PageFrame>
            <PageHeader
                title="Previews"
                description="Pull-request previews: the environments the platform ran for a change, the check it published and the deployment that backs each one."
                actions={
                    <>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setTriggerOpen(true)
                            }}
                        >
                            {previewCopy.page.trigger}
                        </Button>
                        <Button asChild variant="secondary">
                            <AppLink href={SettingsIntegrationsGit()}>
                                Git connections
                            </AppLink>
                        </Button>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                    </>
                }
            />

            {query.isError && data !== undefined ? (
                <InlineAlert
                    tone="warn"
                    title="Showing the last successful read"
                    action={
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            Try again
                        </Button>
                    }
                >
                    The refresh failed, so these rows may be out of date.
                </InlineAlert>
            ) : null}

            <PreviewApprovalQueue
                {...(state.project === '' ? {} : { projectId: state.project })}
                {...(state.service === '' ? {} : { serviceId: state.service })}
            />

            <DataTable
                caption="Pull-request previews"
                rows={rows}
                getRowId={(row) => row.id}
                columns={columns}
                toolbar={
                    <div className="flex flex-wrap items-center gap-2">
                        <PreviewsFilters
                            provider={state.provider}
                            status={state.status}
                            project={state.project}
                            projects={projects.items}
                            service={state.service}
                            services={services}
                            connection={state.connection}
                            connections={connections}
                            onProvider={(provider) => {
                                set({ provider })
                            }}
                            onStatus={(status) => {
                                set({ status })
                            }}
                            onProject={(project) => {
                                set({ project })
                            }}
                            onService={(service) => {
                                set({ service })
                            }}
                            onConnection={(connection) => {
                                set({ connection })
                            }}
                            onOpenConnection={
                                state.connection === ''
                                    ? undefined
                                    : () => {
                                          setConnectionId(state.connection)
                                      }
                            }
                        />
                        <SavedViewControls
                            screen="previews"
                            projectId={
                                state.project === '' ? undefined : state.project
                            }
                            currentFilters={serialiseFilters(
                                savedViewAllowedFilterKeys.previews,
                                {
                                    provider: state.provider,
                                    status: state.status,
                                    project: state.project,
                                    service: state.service,
                                    connection: state.connection,
                                }
                            )}
                            filtersActive={filtered}
                            onApply={(view) => {
                                const filters = view.filters
                                const provider = savedString(filters.provider)
                                const status = savedString(filters.status)
                                set({
                                    provider: (
                                        PROVIDER_FILTERS as readonly string[]
                                    ).includes(provider)
                                        ? (provider as (typeof PROVIDER_FILTERS)[number])
                                        : 'all',
                                    status: (
                                        STATUS_FILTERS as readonly string[]
                                    ).includes(status)
                                        ? (status as (typeof STATUS_FILTERS)[number])
                                        : 'all',
                                    project: savedString(filters.project),
                                    service: savedString(filters.service),
                                    connection: savedString(filters.connection),
                                    offset: 0,
                                })
                            }}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && data === undefined ? (
                        <ReadError
                            what="the pull-request previews"
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    filtered ? (
                        <EmptyState
                            title="No previews match"
                            hint="Change the filters, or clear them to see every preview."
                            action={
                                <Button variant="secondary" onClick={reset}>
                                    Clear filters
                                </Button>
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No pull-request previews yet"
                            hint="A preview appears when a provider connection is registered, its webhook is delivered, and the service's preview policy asks for one."
                            action={
                                <Button asChild variant="primary">
                                    <AppLink href={SettingsIntegrationsGit()}>
                                        Open git connections
                                    </AppLink>
                                </Button>
                            }
                        />
                    )
                }
                rowActions={rowActions}
                rowActionsLabel={(row) => `Actions for ${row.serviceName}`}
                link={AppLink}
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
                        total={data?.total ?? 0}
                        disabled={query.isFetching}
                        onOffsetChange={(offset) => {
                            set({ offset })
                        }}
                        onLimitChange={(limit) => {
                            set({ limit, offset: 0 })
                        }}
                    />
                }
            />

            {extendTarget === null ? null : (
                <PreviewExtendSheet
                    preview={extendTarget}
                    onClose={() => {
                        setExtendTarget(null)
                    }}
                />
            )}

            {triggerOpen ? (
                <PreviewTriggerSheet
                    services={services}
                    connections={connections}
                    onClose={() => {
                        setTriggerOpen(false)
                    }}
                />
            ) : null}

            {connectionId === null ? null : (
                <ConnectionDetailSheet
                    connectionId={connectionId}
                    onClose={() => {
                        setConnectionId(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Delete the preview of ${target?.serviceName ?? ''} #${String(target?.pullRequestNumber ?? '')}?`}
                consequence="The preview deployment, its route and DNS record are removed now. The pull request itself is untouched; a new commit can ask for a new preview."
                confirmLabel="Delete preview"
                pending={remove.pending}
                onConfirm={() =>
                    target === null
                        ? undefined
                        : remove.mutateAsync({ id: target.id }).then(() => {
                              setTarget(null)
                          })
                }
            />
        </PageFrame>
    )
}
