'use client'

import { useEffect, useMemo, useState } from 'react'

import { PageHeader } from '@/components/dashboard'
import { MeshPulse } from '@/components/dashboard/MeshPulse'
import { useRealTimeMetrics } from '@/domains/analytics/hooks'
import { useClusterNodes, useClusterSnapshot } from '@/domains/cluster/hooks'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useFleetAdmissionRequests } from '@/domains/fleet/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useServiceList } from '@/domains/service/hooks'

import {
    ActivityFeed,
    type RecentDeployment,
} from './_components/activity-feed'
import { NeedsYou } from './_components/needs-you'
import { OnboardingChecklist } from './_components/onboarding-checklist'
import {
    PlatformStatus,
    type RailNode,
    type StatusFact,
} from './_components/platform-status'
import { QuickActions } from './_components/quick-actions'
import { VitalsPanel, type Vitals } from './_components/vitals-panel'
import {
    derivePlatformVerdict,
    latestPerService,
    nodeEvidence,
    type VerdictInput,
} from './_utils/platform-verdict'

const toIso = (value: string | Date): string => new Date(value).toISOString()

const isFailed = (status: string): boolean =>
    status === 'failed' || status === 'error'

/**
 * Command center — the operator's landing surface.
 *
 * Read top to bottom, it answers four questions in order:
 *
 *  1. Is the platform okay? — one status band, with the evidence behind the
 *     sentence (nodes, failed rollouts, join requests) and a signal rail per
 *     node, so "healthy" is never a bare claim.
 *  2. What needs me? — the concrete rows, each linking to the page that fixes it.
 *  3. What changed? — recent deployments.
 *  4. What is it made of? — fleet presence and the platform figures.
 *
 * The four questions are four sections of one instrument panel, not four
 * stacked cards.
 */
export function DashboardOverviewView() {
    // A ticking clock so node staleness is re-evaluated without a refetch.
    const [now, setNow] = useState(() => Date.now())
    useEffect(() => {
        const id = setInterval(() => {
            setNow(Date.now())
        }, 30_000)
        return () => {
            clearInterval(id)
        }
    }, [])

    const nodes = useClusterNodes({ includeDown: true })
    const snapshot = useClusterSnapshot()
    const admissions = useFleetAdmissionRequests({ status: 'pending' })
    const deployments = useDeploymentList({ query: { limit: 50, offset: 0 } })
    const services = useServiceList({ query: { limit: 100, offset: 0 } })
    const ingress = useIngress()
    const metrics = useRealTimeMetrics()

    const serviceById = useMemo(() => {
        const map = new Map<string, { name: string; projectId: string }>()
        for (const s of services.data?.data ?? [])
            map.set(s.id, { name: s.name, projectId: s.projectId })
        return map
    }, [services.data])

    const allDeployments = useMemo<RecentDeployment[]>(
        () =>
            (deployments.data?.data ?? [])
                .map((d) => {
                    const svc = serviceById.get(d.serviceId)
                    return {
                        id: d.id,
                        serviceId: d.serviceId,
                        serviceName: svc?.name ?? null,
                        projectId: svc?.projectId ?? null,
                        status: d.status,
                        environment: d.environment,
                        createdAt: toIso(d.createdAt),
                    }
                })
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        [deployments.data, serviceById]
    )

    const realSystem =
        metrics.data && metrics.data.dataSource !== 'unavailable'
            ? {
                  cpu: metrics.data.system.cpu,
                  memory: metrics.data.system.memory,
              }
            : undefined
    const nodeRows = nodes.data
    const verdictInput: VerdictInput = {
        now,
        nodes: nodes.isError
            ? { status: 'error', rows: [] }
            : nodeRows === undefined
              ? { status: 'loading', rows: [] }
              : {
                    status: 'ready',
                    rows: nodeRows.map((n) => ({
                        state: n.state,
                        lastSeenAt: n.lastSeenAt ?? n.lastHeartbeatAt,
                    })),
                },
        snapshot: snapshot.data
            ? {
                  localNodeState: snapshot.data.localNodeState,
                  controlAvailable: snapshot.data.controlAvailable,
              }
            : undefined,
        pendingAdmissions: admissions.data?.items.length,
        latestDeployments: deployments.data
            ? latestPerService(allDeployments).map((d) => ({
                  serviceId: d.serviceId,
                  projectId: d.projectId ?? undefined,
                  label: d.serviceName ?? 'A service',
                  status: d.status,
              }))
            : undefined,
        ingress: ingress.data
            ? {
                  publicLaneProvider:
                      ingress.data.lanes.public?.provider ?? null,
                  edge: ingress.data.edge.active
                      ? ingress.data.edge.active.status
                      : null,
                  meshLastError: ingress.data.mesh.lastError,
              }
            : undefined,
        system: realSystem,
    }
    const verdict = derivePlatformVerdict(verdictInput)

    const vitals: Vitals = {
        nodes: nodeRows
            ? {
                  live: verdict.nodeSummary.live,
                  total: verdict.nodeSummary.total,
              }
            : undefined,
        managers: snapshot.data?.managerCount,
        exposure: ingress.data
            ? {
                  label: ingress.data.exposure.reachableFromInternet
                      ? 'the internet'
                      : ingress.data.exposure.reachableOffMachine
                        ? 'the mesh / LAN'
                        : 'this machine only',
                  hint: ingress.data.exposure.reachableFromInternet
                      ? 'public lane on'
                      : 'public lane off',
              }
            : undefined,
        mesh: ingress.data
            ? {
                  members: ingress.data.mesh.members.filter(
                      (m) => m.state === 'active'
                  ).length,
                  up: ingress.data.mesh.interfaceUp,
              }
            : undefined,
        system: realSystem,
    }

    // One tick per registered node: the band's signature, and real evidence.
    const railNodes = useMemo<RailNode[]>(
        () =>
            (nodeRows ?? []).map((node) => ({
                id: node.nodeId,
                hostname: node.hostname,
                evidence: nodeEvidence(
                    {
                        state: node.state,
                        lastSeenAt: node.lastSeenAt ?? node.lastHeartbeatAt,
                    },
                    now
                ),
                leader: node.isMaster,
            })),
        [nodeRows, now]
    )

    const failedRollouts = useMemo(
        () => latestPerService(allDeployments).filter((d) => isFailed(d.status)),
        [allDeployments]
    )

    const facts: StatusFact[] = []
    if (nodeRows) {
        facts.push({
            key: 'nodes',
            label: 'Nodes',
            value: `${String(verdict.nodeSummary.live)} / ${String(verdict.nodeSummary.total)} live`,
            tone:
                verdict.nodeSummary.total > 0 &&
                verdict.nodeSummary.live === verdict.nodeSummary.total
                    ? 'live'
                    : 'pending',
        })
    }
    if (deployments.data) {
        facts.push({
            key: 'failed',
            label: 'Failed rollouts',
            value: failedRollouts.length,
            tone: failedRollouts.length === 0 ? 'live' : 'danger',
        })
    }
    if (admissions.data) {
        facts.push({
            key: 'admissions',
            label: 'Join requests',
            value: admissions.data.items.length,
            tone: admissions.data.items.length === 0 ? undefined : 'pending',
        })
    }

    return (
        <div className="space-y-5">
            <PageHeader
                eyebrow="Overview"
                title="Command center"
                description="The state of the platform, what needs you, and where to go next."
                actions={<QuickActions />}
            />

            <OnboardingChecklist />

            <PlatformStatus
                verdict={verdict}
                nodes={railNodes}
                facts={facts}
                onRetry={() => {
                    void nodes.refetch()
                }}
            />

            {verdict.items.length > 0 ? (
                <NeedsYou items={verdict.items} />
            ) : null}

            <div className="grid gap-4 lg:grid-cols-12">
                <div className="lg:col-span-7">
                    <ActivityFeed
                        deployments={allDeployments.slice(0, 6)}
                        loading={deployments.isPending}
                        error={deployments.isError}
                        onRetry={() => {
                            void deployments.refetch()
                        }}
                    />
                </div>
                <div className="space-y-4 lg:col-span-5">
                    <MeshPulse />
                    <VitalsPanel vitals={vitals} />
                </div>
            </div>
        </div>
    )
}
