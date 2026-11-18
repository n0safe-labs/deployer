'use client'

import { useEffect, useMemo } from 'react'
import { z } from 'zod'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { PageBody } from '@/components/dashboard/PageBody'
import { Status } from '@/components/dashboard/status/Status'
import { useNow } from '@/components/dashboard/use-now'
import { useAttention } from '@/domains/attention/hooks'
import { useClusterNodes, useClusterSnapshot } from '@/domains/cluster/hooks'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useDockerRuntimeSnapshot } from '@/domains/docker/hooks'
import { useGitHubApps } from '@/domains/github-apps/hooks'
import { useProjectList } from '@/domains/project/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useCapabilities } from '@/lib/access/permissions'
import {
    AuthDashboardDocker,
    AuthDashboardNetwork,
    AuthDashboardNodes,
} from '@/routes'


import { AttentionQueue, type QueueMode } from './_components/attention-queue'
import { OneLiners, type OneLinerRow } from './_components/one-liners'
import { RecentDeployments } from './_components/recent-deployments'
import { StateBand } from './_components/state-band'
import { deriveSetupSteps, deriveThesis } from './_utils/thesis'
import { nodeStatus } from './nodes/_utils/node-status'

/**
 * The command center's URL state: `?queue=mine|all` filters the preview,
 * `?focus=<rowId>` marks a deep-linked row, `?setup=1` re-opens the first-run
 * step row on an installed platform. Pagination and the full queue live at
 * Operations; this page caps at five.
 */
const COMMAND_CENTER_QUERY = z.object({
    queue: z.enum(['all', 'mine']).default('all'),
    setup: z.literal('1').optional(),
    focus: z.string().optional(),
})

/**
 * Command center — state now, in one screen, read top to bottom.
 *
 *   1. the state band: one level word, one aggregate sentence, one read ledger;
 *   2. `Needs you`: the server's queue, five rows, each with its owner and verb;
 *   3. `Recent deployments`: the change stream, named for what it actually reads;
 *   4. one-liners: fleet, edge, engine — links, not panels.
 *
 * Zero nodes replaces 2–4 with the first-run band: an empty queue on a platform
 * that cannot schedule anything is a lie by omission. The page header is gone —
 * the rail already names the route, so the first thing in `<main>` is the state.
 */
export function DashboardOverviewView() {
    const [query, setQuery] = useSafeQueryParamStatesFromZod(COMMAND_CENTER_QUERY)
    const now = useNow()
    const capabilities = useCapabilities()
    const closable = useMemo(() => new Set<string>(capabilities), [capabilities])

    const nodes = useClusterNodes({ includeDown: true })
    const snapshot = useClusterSnapshot()
    const deployments = useDeploymentList({ query: { limit: 5, offset: 0 } })
    const ingress = useIngress()
    const docker = useDockerRuntimeSnapshot()
    const projects = useProjectList({ query: { limit: 1, offset: 0 } })
    const github = useGitHubApps()
    const attention = useAttention('open')

    const thesis = deriveThesis({
        nodes: nodes.data
            ? {
                  status: 'ready',
                  data: nodes.data.map((node) => ({ state: node.state })),
              }
            : nodes.isError
              ? { status: 'error' }
              : { status: 'pending' },
        attention: attention.data
            ? {
                  status: 'ready',
                  data: {
                      items: attention.data.items,
                      sections: attention.data.sections,
                  },
              }
            : attention.isError
              ? { status: 'error' }
              : { status: 'pending' },
    })

    const firstRun = thesis.level === 'first-run'
    const showSteps = firstRun || query.setup === '1'

    const steps = useMemo(
        () =>
            deriveSetupSteps({
                gitConnected: (github.data?.apps ?? []).length > 0,
                projectCount: projects.data?.meta.total ?? 0,
                publicLaneConfigured: Boolean(ingress.data?.lanes.public),
                deploymentCount: deployments.data?.meta.total ?? 0,
            }),
        [github.data, projects.data, ingress.data, deployments.data]
    )

    // An unread tick is not an unfinished step: the row renders only when every
    // signal answered, so a pending read never paints as a `0`.
    const stepsReady =
        github.data !== undefined &&
        projects.data !== undefined &&
        ingress.data !== undefined &&
        deployments.data !== undefined

    useEffect(() => {
        document.title =
            thesis.level === 'healthy'
                ? 'Command center'
                : `${thesis.word} · Command center`
    }, [thesis.level, thesis.word])

    const retryAll = () => {
        void nodes.refetch()
        void snapshot.refetch()
        void attention.refetch()
        void deployments.refetch()
        void ingress.refetch()
        void docker.refetch()
    }

    const oneLiners = useMemo<OneLinerRow[]>(() => {
        const rows: OneLinerRow[] = []

        if (nodes.isError && !nodes.data) {
            rows.push({
                key: 'fleet',
                label: 'Fleet not checked',
                onRetry: () => {
                    void nodes.refetch()
                },
            })
        } else if (nodes.data) {
            const live = nodes.data.filter((node) => {
                const { presence } = nodeStatus({
                    registry: {
                        nodeId: node.nodeId,
                        lastSeenAt: node.lastSeenAt ?? node.lastHeartbeatAt,
                    },
                    engine: {
                        state: node.state,
                        availability: node.availability,
                    },
                    now,
                    liveIds: new Set<string>(),
                    localNodeId: snapshot.data?.localNode.nodeId,
                })
                return presence === 'this-node' || presence === 'online'
            }).length
            const managers = snapshot.data?.managerCount
            rows.push({
                key: 'fleet',
                label: (
                    <>
                        Fleet{' '}
                        <span className="tabular-nums">
                            {String(live)}/{String(nodes.data.length)}
                        </span>
                        {managers === undefined ? null : (
                            <>
                                {' · '}
                                <span className="tabular-nums">
                                    {String(managers)}
                                </span>{' '}
                                {managers === 1 ? 'manager' : 'managers'}
                            </>
                        )}
                    </>
                ),
                href: AuthDashboardNodes(),
            })
        }

        if (ingress.isError && !ingress.data) {
            rows.push({
                key: 'edge',
                label: 'Edge not checked',
                onRetry: () => {
                    void ingress.refetch()
                },
            })
        } else if (ingress.data) {
            const lane = ingress.data.lanes.public
            const health = ingress.data.edge.active?.status.health ?? 'unknown'
            rows.push({
                key: 'edge',
                label: (
                    <>
                        Edge{' '}
                        {lane === null
                            ? 'private only'
                            : lane.enabled === false
                              ? 'public · paused'
                              : 'public · '}
                        {lane !== null && lane.enabled !== false ? (
                            <Status
                                model="edge"
                                value={health}
                                form="inline"
                                size="sm"
                            />
                        ) : null}
                    </>
                ),
                href: AuthDashboardNetwork(),
            })
        }

        if (docker.isError && !docker.data) {
            rows.push({
                key: 'engine',
                label: 'Engine not checked',
                onRetry: () => {
                    void docker.refetch()
                },
            })
        } else if (docker.data) {
            const containers = docker.data.containers
            const unhealthy = containers.filter(
                (container) => container.health === 'unhealthy'
            ).length
            rows.push({
                key: 'engine',
                label: (
                    <>
                        Engine{' '}
                        <span className="tabular-nums">
                            {String(containers.length)}
                        </span>{' '}
                        containers
                        {unhealthy > 0 ? (
                            <>
                                {' · '}
                                <span className="tabular-nums">
                                    {String(unhealthy)}
                                </span>{' '}
                                unhealthy
                            </>
                        ) : null}
                    </>
                ),
                href: AuthDashboardDocker(),
            })
        }

        return rows
    }, [
        nodes.data,
        nodes.isError,
        nodes.refetch,
        snapshot.data,
        now,
        ingress.data,
        ingress.isError,
        ingress.refetch,
        docker.data,
        docker.isError,
        docker.refetch,
    ])

    const queueMode: QueueMode = query.queue

    return (
        <PageBody width="standard">
            <h1 className="sr-only">Command center</h1>

            <StateBand
                thesis={thesis}
                asOf={attention.data?.generatedAt}
                steps={showSteps && stepsReady ? steps : undefined}
                onRetry={retryAll}
            />

            {firstRun ? null : (
                <>
                    <AttentionQueue
                        items={attention.data?.items ?? []}
                        capabilities={closable}
                        notChecked={thesis.notChecked}
                        mode={queueMode}
                        onModeChange={(mode) => {
                            setQuery({ queue: mode })
                        }}
                        focus={query.focus ?? null}
                        pending={attention.isPending}
                        error={attention.isError}
                        onRetry={() => {
                            void attention.refetch()
                        }}
                    />

                    <RecentDeployments
                        deployments={deployments.data?.data ?? []}
                        total={deployments.data?.meta.total ?? 0}
                        loading={deployments.isPending}
                        error={deployments.isError}
                        onRetry={() => {
                            void deployments.refetch()
                        }}
                    />

                    <OneLiners rows={oneLiners} />
                </>
            )}
        </PageBody>
    )
}
