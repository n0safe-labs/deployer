'use client'

import { useMemo, useState } from 'react'

import type { ReleasePreview } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    DeploymentStatusMark,
    EmptyState,
    InlineAlert,
    MonoId,
    NotChecked,
    Panel,
    ReadError,
    StatusMark,
    Time,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDestroyPreview,
    useExtendPreview,
    useReleasePreviews,
} from '@/domains/releases/hooks'
import { useTree } from '@/domains/tree/core/store'
import { AppLink } from '@/lib/nav/app-link'
import { useNow } from '@/lib/state/use-now'
import { ReleasesPreviews, ReleasesReleaseId } from '@/routes'

import { PreviewInheritedSummary } from './inherited-summary'
import { PreviewSimulator } from './simulator'

const DAY_HOURS = 24

function isExpired(preview: ReleasePreview, now: number): boolean {
    if (!preview.isActive) return true
    return preview.expiresAt !== null && Date.parse(preview.expiresAt) < now
}

function stateOf(preview: ReleasePreview, now: number) {
    if (isExpired(preview, now))
        return <StatusMark tone="idle" word="Expired" />
    if (preview.provisioning === 'failed')
        return <StatusMark tone="fault" word="Setup failed" />
    if (preview.provisioning === 'provisioning')
        return <StatusMark tone="motion" word="Setting up" />
    return <StatusMark tone="live" word="Ready" />
}

/**
 * The previews the platform is running for one service, the preview policy it inherits from its
 * groups, and a dry-run simulator.
 *
 * The editable policy lives on the group Previews tab, where the `previews.*` rows are stored;
 * this tab resolves them through the tree (`resolveSetting`) and never writes a setting. The
 * values are advisory: the preview engine does not enforce them yet. The simulator runs the
 * recovered pure planner against the real service/port/binding graph.
 */
export function ServicePreviewsTab({
    projectId,
    serviceId,
    serviceName,
}: {
    projectId: string
    serviceId: string
    serviceName: string
}) {
    if (projectId === '') {
        return (
            <Panel
                title="Previews"
                description={`Previews are temporary deployments of ${serviceName} inside one of its project’s environments.`}
                padded
            >
                <EmptyState
                    title={`${serviceName} is not backed by a project yet`}
                    hint="A preview belongs to a project: it is a deployment of one service for one change. This service exists only in the dashboard, so it has no previews to list."
                />
            </Panel>
        )
    }

    return (
        <ServicePreviews
            projectId={projectId}
            serviceId={serviceId}
            serviceName={serviceName}
        />
    )
}

function ServicePreviews({
    projectId,
    serviceId,
    serviceName,
}: {
    projectId: string
    serviceId: string
    serviceName: string
}) {
    const tree = useTree()
    const query = useReleasePreviews(projectId)
    const extend = useExtendPreview()
    const destroy = useDestroyPreview()
    const [destroyTarget, setDestroyTarget] = useState<ReleasePreview | null>(
        null
    )

    const service = tree.state.services.find((entry) => entry.id === serviceId)
    const data = query.data
    const now = useNow()
    const projectPreviews = useMemo(
        () =>
            (data?.items ?? []).filter(
                (preview) => preview.projectId === projectId
            ),
        [data, projectId]
    )
    const rows = useMemo(
        () =>
            (data?.items ?? []).filter(
                (preview) =>
                    preview.projectId === projectId &&
                    preview.serviceName === serviceName
            ),
        [data, projectId, serviceName]
    )

    const projectsUnread = data?.notChecked.includes('projects')
    const previewsUnread = data?.notChecked.includes('previews')
    const unreadProjects = data?.unreadProjects ?? 0
    const checked = data !== undefined && !projectsUnread && !previewsUnread
    const retry = () => {
        void query.refetch()
        void tree.refetch()
    }

    if (tree.isError && !tree.restored) {
        return (
            <Panel
                title="Previews"
                description={`The policy and previews of ${serviceName}.`}
                padded
            >
                <ReadError
                    what="the group tree that holds the preview policy"
                    onRetry={retry}
                />
            </Panel>
        )
    }

    if (!tree.restored) {
        return (
            <Panel
                title="Previews"
                description={`The policy and previews of ${serviceName}.`}
                padded
            >
                <p className="text-muted-foreground text-sm">
                    Reading the group tree and its preview settings…
                </p>
            </Panel>
        )
    }

    if (service === undefined) {
        return (
            <Panel
                title="Previews"
                description={`The policy and previews of ${serviceName}.`}
                padded
            >
                <EmptyState
                    title={`${serviceName} is not in the group tree yet`}
                    hint="The preview policy is a setting of the service in the tree. If the service was just created, reload the tree; if it only exists in the platform project, open its group and add it there."
                    action={
                        <Button variant="secondary" onClick={retry}>
                            Read the tree again
                        </Button>
                    }
                />
            </Panel>
        )
    }

    const columns: DataTableColumn<ReleasePreview>[] = [
        {
            id: 'preview',
            header: 'Preview',
            primary: true,
            cell: (row) => (
                <div className="min-w-0">
                    <MonoId value={row.host} label="preview address" />
                    <p className="text-muted-foreground truncate text-xs">{`Preview of ${row.serviceName}`}</p>
                </div>
            ),
        },
        {
            id: 'branch',
            header: 'Branch',
            hideBelow: 'md',
            cell: (row) => {
                if (row.branch === null)
                    return <span className="text-muted-foreground">—</span>
                if (row.pullRequestUrl === null) {
                    return (
                        <span
                            className="block max-w-52 truncate font-mono text-sm"
                            title={row.branch}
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
                        title={row.branch}
                    >
                        {row.branch}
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
        <div className="space-y-4">
            <InlineAlert
                tone="warn"
                title="Preview rules are advisory — the engine does not enforce them"
            >
                This service inherits these preview rules from its groups, but
                the preview engine does not apply them yet. Only the
                project-level auto-cleanup and maximum-preview limits affect
                real previews today. Do not treat the values below as a security
                boundary. Edit the stored values on the group’s Previews tab;
                the simulator shows what the stored policy would do once
                enforced.
            </InlineAlert>

            <Panel
                title="Inherited preview policy"
                description={`The stored values for ${serviceName}. They are read from the tree’s previews.* settings and can be changed on the group’s Previews tab.`}
                padded
            >
                <PreviewInheritedSummary
                    state={tree.state}
                    serviceId={serviceId}
                />
            </Panel>

            <Panel
                title="Simulator"
                description="Describe a change and see what the stored policy would do once enforced. This is a dry run; it creates nothing."
                padded
            >
                <PreviewSimulator
                    state={tree.state}
                    serviceId={serviceId}
                    existingPreviews={projectPreviews}
                />
            </Panel>

            <Panel
                title="Running previews"
                meta={checked ? rows.length : undefined}
                description={`Temporary deployments of ${serviceName}, backed by a deployment. Open one from its address or follow its deployment.`}
                actions={
                    <Button asChild variant="secondary" size="sm">
                        <AppLink href={ReleasesPreviews()}>
                            Manage all previews
                        </AppLink>
                    </Button>
                }
            >
                <div className="space-y-3 px-4 pt-4 empty:hidden">
                    <div className="flex flex-wrap items-center gap-2">
                        <Badge>{`Preview of ${serviceName}`}</Badge>
                        <span className="text-muted-foreground text-sm">
                            Only this service’s previews in its project.
                        </span>
                    </div>

                    {previewsUnread ? (
                        <NotChecked
                            sources={[
                                `previews of ${String(unreadProjects)} ${unreadProjects === 1 ? 'project' : 'projects'}`,
                            ]}
                            onRetry={retry}
                        >
                            This list may be incomplete. The previews shown are
                            real, but another read did not answer.
                        </NotChecked>
                    ) : null}
                </div>

                <DataTable
                    caption={`Preview of ${serviceName}`}
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
                    loading={query.isPending}
                    error={
                        query.isError && data === undefined ? (
                            <ReadError
                                what={`the previews of ${serviceName}`}
                                onRetry={retry}
                            />
                        ) : undefined
                    }
                    notChecked={
                        projectsUnread ? (
                            <NotChecked
                                sources={['the service’s project']}
                                onRetry={retry}
                            >
                                {`The project could not be read, so the previews of ${serviceName} are unknown here, not empty.`}
                            </NotChecked>
                        ) : undefined
                    }
                    empty={
                        projectsUnread || previewsUnread ? undefined : (
                            <EmptyState
                                title={`No previews of ${serviceName}`}
                                hint="A preview appears when a change that matches the trigger rules above asks for one. Use the simulator to see what the stored policy would do once enforced."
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
        </div>
    )
}
