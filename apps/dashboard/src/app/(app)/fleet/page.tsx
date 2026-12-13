'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { FleetNode, FleetNodeAction } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    InlineAlert,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    SearchInput,
    SegmentedControl,
    StatusMark,
    Time,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import { ScopeChip } from '@/domains/fleet/components/scope-chip'
import { useFleetOverview } from '@/domains/fleet/hooks'
import {
    formatCpu,
    isLocalPresence,
    LOCAL_BADGE,
    NODE_ACTION_COPY,
    presenceMark,
    schedulingMark,
    toPercent,
} from '@/domains/fleet/models/labels'
import {
    committedShare,
    PRESENCE_FILTER_LABEL,
    PRESENCE_FILTERS,
    presenceCounts,
    viewNodes,
    type PresenceFilter,
} from '@/domains/fleet/models/nodes-model'
import { regionCoverage } from '@/domains/fleet/models/regions-model'
import { RegionCoveragePanel } from '@/domains/infra/components/region-coverage-panel'
import { ResourcesPanel } from '@/domains/insights/components/resources-panel'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { FleetAdmissions, FleetCleanup, FleetNodesNodeId } from '@/routes'

import { FleetTabs } from './_components/fleet-tabs'
import { IssueTokenButton } from './_components/issue-token-button'
import { NodeActionDialog } from './_components/node-action-dialog'
import { NodeEvacuationPanel } from './_components/node-evacuation-panel'

const LIST = {
    q: param.string(),
    presence: param.oneOf(PRESENCE_FILTERS, 'all'),
    sort: param.sort(null),
}

const SOURCE_WORDS: Record<string, string> = {
    nodes: 'the node registry',
    engine: 'roles and scheduling from the engine',
    mesh: 'who is connected to the mesh',
    admissions: 'pending capacity requests',
}

export default function FleetPage() {
    const { state, set, reset } = useUrlState(LIST)
    const query = useFleetOverview()
    const data = query.data
    const retry = () => void query.refetch()
    const [pending, setPending] = useState<{
        node: FleetNode
        action: FleetNodeAction
    } | null>(null)

    const nodes = data?.nodes ?? []
    const rows = viewNodes(nodes, state)
    const counts = presenceCounts(nodes)
    const notChecked = data?.notChecked ?? []
    const registryAndEngineUnread =
        notChecked.includes('nodes') && notChecked.includes('engine')
    const partial = notChecked.filter(
        (source) => source !== 'nodes' || !registryAndEngineUnread
    )

    const rowActions = (node: FleetNode): ActionMenuItem[] => [
        { label: 'Open node', href: FleetNodesNodeId({ nodeId: node.id }) },
        ...node.actions
            .filter((entry) => entry.allowed)
            .map((entry) => ({
                label: NODE_ACTION_COPY[entry.action].button,
                onSelect: () => {
                    setPending({ node, action: entry.action })
                },
                tone: NODE_ACTION_COPY[entry.action].destructive
                    ? ('danger' as const)
                    : ('default' as const),
                separatorBefore: entry.action === 'remove',
            })),
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Fleet"
                description="The machines that run your services, who may join them, and the Docker engine of the node this console runs on."
                meta={<ScopeChip />}
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <IssueTokenButton kind="node" variant="primary" />
                    </>
                }
            />
            <FleetTabs />

            {data?.cluster && data.cluster.state !== 'writable' ? (
                <InlineAlert
                    tone={
                        data.cluster.state === 'read-only' ? 'danger' : 'warn'
                    }
                    title={
                        data.cluster.state === 'read-only'
                            ? 'The cluster cannot accept changes'
                            : 'Losing one more manager would stop changes'
                    }
                >
                    {data.cluster.sentence}
                </InlineAlert>
            ) : null}

            {data?.pendingAdmissions ? (
                <InlineAlert
                    tone="info"
                    title={`${String(data.pendingAdmissions)} capacity ${data.pendingAdmissions === 1 ? 'request is' : 'requests are'} waiting`}
                    action={
                        <AppLink
                            href={FleetAdmissions()}
                            className="text-primary text-sm font-medium hover:underline"
                        >
                            Review requests
                        </AppLink>
                    }
                >
                    Approve or reject them so the people who asked can deploy.
                </InlineAlert>
            ) : null}

            {partial.length > 0 && !registryAndEngineUnread ? (
                <NotChecked
                    sources={partial.map(
                        (source) => SOURCE_WORDS[source] ?? source
                    )}
                    onRetry={retry}
                />
            ) : null}

            <DataTable
                caption="Nodes"
                rows={rows}
                getRowId={(node) => node.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Node',
                        primary: true,
                        sortable: true,
                        cell: (node) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <AppLink
                                    href={FleetNodesNodeId({ nodeId: node.id })}
                                    className="hover:underline"
                                >
                                    {node.name}
                                </AppLink>
                                {node.role === 'manager' ? (
                                    <Badge>Manager</Badge>
                                ) : null}
                                {node.isMaster ? <Badge>Master</Badge> : null}
                                {node.isIngress ? <Badge>Ingress</Badge> : null}
                            </span>
                        ),
                    },
                    {
                        id: 'presence',
                        header: 'Presence',
                        cell: (node) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <StatusMark {...presenceMark(node.presence)} />
                                {isLocalPresence(node.presence) ? (
                                    <Badge>{LOCAL_BADGE}</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'scheduling',
                        header: 'Scheduling',
                        hideBelow: 'sm',
                        cell: (node) => (
                            <StatusMark {...schedulingMark(node.scheduling)} />
                        ),
                    },
                    {
                        id: 'usage',
                        header: 'CPU in use',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (node) => {
                            const cpu = toPercent(node.cpuUsage)
                            return cpu === null ? (
                                <span className="text-muted-foreground">
                                    No sample
                                </span>
                            ) : (
                                <span>{String(cpu)}%</span>
                            )
                        },
                    },
                    {
                        id: 'committed',
                        header: 'Budget committed',
                        sortable: true,
                        hideBelow: 'lg',
                        cell: (node) => {
                            const share = committedShare(node)
                            if (share === null)
                                return (
                                    <span className="text-muted-foreground">
                                        {node.ceilingCpuMillicores === null
                                            ? 'No ceiling'
                                            : 'Not checked'}
                                    </span>
                                )
                            return (
                                <span className="flex min-w-40 items-center gap-2">
                                    <ProgressBar
                                        value={Math.round(share * 100)}
                                        label={`${node.name} budget committed`}
                                        tone={share > 1 ? 'fault' : 'idle'}
                                    />
                                    <span className="text-muted-foreground shrink-0 text-xs">
                                        {formatCpu(node.committedCpuMillicores)}
                                    </span>
                                </span>
                            )
                        },
                    },
                    {
                        id: 'seen',
                        header: 'Last seen',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'sm',
                        cell: (node) => <Time value={node.lastSeenAt} />,
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search nodes"
                            placeholder="Search nodes"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <SegmentedControl
                            aria-label="Presence"
                            value={state.presence}
                            onValueChange={(presence) => {
                                set({ presence: presence as PresenceFilter })
                            }}
                            options={PRESENCE_FILTERS.map((filter) => ({
                                value: filter,
                                label: `${PRESENCE_FILTER_LABEL[filter]} ${String(counts[filter])}`,
                            }))}
                        />
                        {data?.cluster ? (
                            <span className="text-muted-foreground text-sm">
                                {data.cluster.sentence}
                            </span>
                        ) : null}
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the fleet" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    registryAndEngineUnread ? (
                        <NotChecked
                            sources={[
                                'the node registry',
                                'the engine inventory',
                            ]}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    nodes.length === 0 ? (
                        <EmptyState
                            title="No node has joined yet"
                            hint="Issue a join token, run the join command on a new machine, and it appears here."
                            action={
                                <IssueTokenButton
                                    kind="node"
                                    variant="primary"
                                />
                            }
                        />
                    ) : (
                        <EmptyState
                            title="No node matches"
                            hint="Change the search or the presence filter to see more of the fleet."
                            action={
                                <Button variant="secondary" onClick={reset}>
                                    Clear filters
                                </Button>
                            }
                        />
                    )
                }
                rowActions={rowActions}
                rowActionsLabel={(node) => `Actions for ${node.name}`}
                link={AppLink}
            />

            <ResourcesPanel
                nodes={nodes}
                loading={query.isPending}
                unread={(query.isError && !data) || registryAndEngineUnread}
                onRetry={retry}
            />

            <NodeEvacuationPanel nodes={nodes} />

            <RegionCoveragePanel coverage={regionCoverage(nodes)} />

            <Panel
                title="Docker cleanup"
                description="The policy that reclaims disk on this console node's engine, and every recorded run."
                actions={
                    <Button asChild variant="secondary">
                        <AppLink href={FleetCleanup()}>
                            Open Docker cleanup
                        </AppLink>
                    </Button>
                }
                padded
            >
                <p className="text-muted-foreground">
                    Set a disk threshold, choose what may be removed, and run a
                    one-off cleanup or a dry run. Every run records what it
                    planned and what it removed.
                </p>
            </Panel>

            {pending ? (
                <NodeActionDialog
                    key={`${pending.node.id}:${pending.action}`}
                    node={pending.node}
                    action={pending.action}
                    movingTasks={null}
                    onClose={() => {
                        setPending(null)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
