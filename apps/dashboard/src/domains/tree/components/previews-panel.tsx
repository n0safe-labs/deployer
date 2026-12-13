'use client'

import { ExternalLink } from 'lucide-react'
import { useState } from 'react'

import type { ReleasePreview } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    InlineAlert,
    NotChecked,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { PreviewPolicyEditor } from '@/domains/previews/components/policy-editor'
import { ProvidesPanel } from '@/domains/previews/components/provides-panel'
import { TriggerRulesPanel } from '@/domains/previews/components/trigger-rules-panel'
import { usePreviewWriter } from '@/domains/previews/hooks/use-preview-writer'
import {
    useDestroyPreview,
    useExtendPreview,
    useReleasePreviews,
} from '@/domains/releases/hooks'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { useNow } from '@/lib/state/use-now'
import { ReleasesPreviews, ReleasesReleaseId } from '@/routes'

import type { TreeState } from '../core/types'

const DAY_HOURS = 24

const PREVIEW_STATES = [
    'all',
    'ready',
    'setting-up',
    'failed',
    'expired',
] as const
type PreviewState = (typeof PREVIEW_STATES)[number]

const STATE_LABEL: Record<PreviewState, string> = {
    all: 'All',
    ready: 'Ready',
    'setting-up': 'Setting up',
    failed: 'Setup failed',
    expired: 'Expired',
}

/** Search and the state filter live in the URL, like every other list. */
const LIST = {
    q: param.string(),
    state: param.oneOf(PREVIEW_STATES, 'all'),
}

function isExpired(preview: ReleasePreview, now: number): boolean {
    if (!preview.isActive) return true
    return preview.expiresAt !== null && Date.parse(preview.expiresAt) < now
}

function stateOf(preview: ReleasePreview, now: number) {
    if (isExpired(preview, now)) {
        return <StatusMark tone="idle" word="Expired" />
    }
    if (preview.provisioning === 'failed') {
        return <StatusMark tone="fault" word="Setup failed" />
    }
    if (preview.provisioning === 'provisioning') {
        return <StatusMark tone="motion" word="Setting up" />
    }
    return <StatusMark tone="live" word="Ready" />
}

function inState(
    preview: ReleasePreview,
    state: PreviewState,
    now: number
): boolean {
    if (state === 'all') return true
    if (state === 'expired') return isExpired(preview, now)
    if (isExpired(preview, now)) return false
    if (state === 'failed') return preview.provisioning === 'failed'
    if (state === 'setting-up') return preview.provisioning === 'provisioning'
    return preview.provisioning === 'ready'
}

function matchesQuery(preview: ReleasePreview, text: string): boolean {
    const needle = text.trim().toLowerCase()
    if (needle === '') return true
    return [
        preview.host,
        preview.serviceName,
        preview.branch ?? '',
        preview.pullRequestUrl ?? '',
    ]
        .join(' ')
        .toLowerCase()
        .includes(needle)
}

/**
 * The previews the platform is running for the group's project, and the preview policy this
 * group gives the services below.
 *
 * The policy is a group setting (`previews.*`): a service inherits it until a lower group writes
 * its own. The real preview list is `releases.previews`, scoped to the project and filtered to
 * it, with extend and destroy (the only preview writes the backend serves).
 */
export function PreviewsPanel({
    projectId,
    groupId,
    groupName,
    state,
    apply,
    readOnly = false,
}: {
    projectId: string | null
    groupId: string
    groupName: string
    state: TreeState
    apply: (
        change: (current: TreeState) => TreeState,
        label?: string
    ) => Promise<void>
    readOnly?: boolean
}) {
    const writer = usePreviewWriter(state, groupId, apply)
    return (
        <div className="space-y-4">
            <InlineAlert
                tone="info"
                title="These are the group’s preview defaults"
            >
                Every service below inherits them until a lower group writes its
                own. The settings are stored in the tree, not in this browser;
                the running previews of the project are listed further down.
            </InlineAlert>

            <fieldset
                disabled={readOnly}
                className="m-0 min-w-0 space-y-4 border-0 p-0"
            >
                <Panel
                    title="Preview policy"
                    description={`How ${groupName}’s services behave when a change asks for a preview.`}
                    padded
                >
                    <PreviewPolicyEditor
                        state={state}
                        nodeId={groupId}
                        nodeName={groupName}
                        writer={writer}
                    />
                </Panel>

                <Panel
                    title="Trigger rules"
                    description="Which events and conditions create, update, pause or destroy a preview. Stored as the previews.triggers setting and inherited by the services below."
                    padded
                >
                    <TriggerRulesPanel
                        state={state}
                        nodeId={groupId}
                        writer={writer}
                    />
                </Panel>

                <Panel
                    title="What other previews may use"
                    description="What the services below let another preview do with them. Stored as the previews.provides setting."
                    padded
                >
                    <ProvidesPanel
                        state={state}
                        nodeId={groupId}
                        writer={writer}
                    />
                </Panel>
            </fieldset>

            {projectId === null ? (
                <Panel
                    title="Previews"
                    description="Previews are temporary deployments of a project’s services, one per change."
                    padded
                >
                    <EmptyState
                        title="This group is not backed by a project yet"
                        hint="A preview belongs to a project: it is a deployment of one service for one change. This group exists only in the dashboard, so it has no real previews to list."
                    />
                </Panel>
            ) : (
                <ProjectPreviews projectId={projectId} />
            )}
        </div>
    )
}

function ProjectPreviews({ projectId }: { projectId: string }) {
    const { state, set } = useUrlState(LIST)
    const query = useReleasePreviews(projectId)
    const extend = useExtendPreview()
    const destroy = useDestroyPreview()
    const [destroyTarget, setDestroyTarget] = useState<ReleasePreview | null>(
        null
    )

    const data = query.data
    const now = useNow()
    const rows = (data?.items ?? []).filter(
        (preview) =>
            preview.projectId === projectId &&
            matchesQuery(preview, state.q) &&
            inState(preview, state.state, now)
    )

    const projectsUnread = data?.notChecked.includes('projects')
    const previewsUnread = data?.notChecked.includes('previews')
    const unreadProjects = data?.unreadProjects ?? 0
    const checked = data !== undefined && !projectsUnread && !previewsUnread
    const filtered = state.q !== '' || state.state !== 'all'

    const retry = () => {
        void query.refetch()
    }

    const columns: DataTableColumn<ReleasePreview>[] = [
        {
            id: 'preview',
            header: 'Preview',
            primary: true,
            cell: (row) => (
                <div className="min-w-0">
                    <a
                        href={`https://${row.host}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-60 items-center gap-1 hover:underline"
                        aria-label={`Open ${row.host} in a new tab`}
                        title={row.host}
                    >
                        <span className="truncate font-mono text-sm">
                            {row.host}
                        </span>
                        <ExternalLink
                            aria-hidden
                            className="size-3.5 shrink-0"
                        />
                    </a>
                    <p className="text-muted-foreground truncate text-xs">
                        {`Preview of ${row.serviceName}`}
                    </p>
                </div>
            ),
        },
        {
            id: 'service',
            header: 'Service',
            hideBelow: 'sm',
            cell: (row) => row.serviceName,
        },
        {
            id: 'branch',
            header: 'Branch / PR',
            hideBelow: 'md',
            cell: (row) => {
                if (row.branch === null && row.pullRequestUrl === null) {
                    return <span className="text-muted-foreground">—</span>
                }
                if (row.pullRequestUrl === null) {
                    return (
                        <span
                            className="block max-w-52 truncate font-mono text-sm"
                            title={row.branch ?? ''}
                        >
                            {row.branch}
                        </span>
                    )
                }
                return (
                    <a
                        href={row.pullRequestUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block max-w-52 truncate hover:underline"
                        title={row.branch ?? 'Pull request'}
                    >
                        {row.branch ?? 'Pull request'}
                    </a>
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
            id: 'state',
            header: 'State',
            cell: (row) => stateOf(row, now),
        },
        {
            id: 'expires',
            header: 'Expires',
            align: 'end',
            hideBelow: 'sm',
            cell: (row) =>
                row.expiresAt === null ? (
                    <span className="text-muted-foreground">No expiry</span>
                ) : (
                    <Time value={row.expiresAt} />
                ),
        },
    ]

    const rowActions = (row: ReleasePreview): ActionMenuItem[] => [
        {
            label: 'Extend by 24 hours',
            onSelect: () => {
                extend.mutate({ id: row.id, hours: DAY_HOURS })
            },
        },
        {
            label: 'Destroy preview',
            tone: 'danger',
            separatorBefore: true,
            onSelect: () => {
                setDestroyTarget(row)
            },
        },
    ]

    return (
        <>
            <Panel
                title="Previews"
                meta={checked ? rows.length : undefined}
                description="Temporary deployments of this project’s services, backed by a deployment. Open one from its address or follow its deployment."
                actions={
                    <Button asChild variant="secondary" size="sm">
                        <AppLink href={ReleasesPreviews()}>
                            Manage all previews
                        </AppLink>
                    </Button>
                }
            >
                {previewsUnread ? (
                    <div className="px-4 pt-4">
                        <NotChecked
                            sources={[
                                `previews of ${String(unreadProjects)} ${unreadProjects === 1 ? 'project' : 'projects'}`,
                            ]}
                            onRetry={retry}
                        >
                            This list may be incomplete. The previews shown are
                            real, but another read did not answer.
                        </NotChecked>
                    </div>
                ) : null}

                <DataTable
                    caption="Previews of this group’s project"
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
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
                            <SegmentedControl
                                aria-label="Preview state"
                                size="sm"
                                value={state.state}
                                onValueChange={(next) => {
                                    set({
                                        state:
                                            PREVIEW_STATES.find(
                                                (entry) => entry === next
                                            ) ?? 'all',
                                    })
                                }}
                                options={PREVIEW_STATES.map((entry) => ({
                                    value: entry,
                                    label: STATE_LABEL[entry],
                                }))}
                            />
                            {checked ? (
                                <Badge>{`${String(rows.length)} ${rows.length === 1 ? 'preview' : 'previews'}`}</Badge>
                            ) : null}
                        </div>
                    }
                    loading={query.isPending}
                    error={
                        query.isError && data === undefined ? (
                            <ReadError
                                what="the previews of this project"
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    notChecked={
                        projectsUnread ? (
                            <NotChecked
                                sources={['the project list']}
                                onRetry={retry}
                            >
                                The project list could not be read, so this
                                group’s previews are unknown here, not empty.
                            </NotChecked>
                        ) : undefined
                    }
                    empty={
                        projectsUnread ||
                        previewsUnread ? undefined : filtered ? (
                            <EmptyState
                                title="No previews match"
                                hint="Change the search or the state filter."
                                action={
                                    <Button
                                        onClick={() => {
                                            set({ q: '', state: 'all' })
                                        }}
                                    >
                                        Clear filters
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No previews yet"
                                hint="A preview appears when a change matches a service’s trigger rules. Edit the policy on that service’s Previews tab, or use its simulator to see what the saved rules would do."
                                action={
                                    <Button asChild variant="secondary">
                                        <AppLink href={ReleasesPreviews()}>
                                            Manage all previews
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
            </Panel>

            <ConfirmDialog
                open={destroyTarget !== null}
                onOpenChange={(open) => {
                    if (!open) setDestroyTarget(null)
                }}
                title={`Destroy preview ${destroyTarget?.host ?? ''}?`}
                consequence="Its address, DNS record and running resources are removed now. This cannot be undone; open the pull request again to get a new preview."
                confirmLabel="Destroy preview"
                onConfirm={() =>
                    destroyTarget === null
                        ? undefined
                        : destroy
                              .mutateAsync({ id: destroyTarget.id })
                              .then(() => {
                                  setDestroyTarget(null)
                              })
                }
                pending={destroy.pending}
            />
        </>
    )
}
