'use client'

import { useEffect, useMemo, useState } from 'react'

import { PageHeader } from '@/components/dashboard'
import { useRealTimeMetrics } from '@/domains/analytics/hooks'
import { useClusterNodes, useClusterSnapshot } from '@/domains/cluster/hooks'
import { useDeploymentList } from '@/domains/deployment/hooks'
import { useFleetAdmissionRequests } from '@/domains/fleet/hooks'
import { useIngress } from '@/domains/reachability/hooks'
import { useServiceList } from '@/domains/service/hooks'

import { AttentionQueue } from './_components/attention-queue'
import {
    ChangedFeed,
    type RecentDeployment,
} from './_components/changed-feed'
import { OnboardingChecklist } from './_components/onboarding-checklist'
import { PlatformStatus } from './_components/platform-status'
import { QuickActions } from './_components/quick-actions'
import { VitalsPanel, type Vitals } from './_components/vitals-panel'
import {
    derivePlatformVerdict,
    latestPerService,
    type VerdictInput,
} from './_utils/platform-verdict'

const toIso = (value: string | Date): string => new Date(value).toISOString()

/**
 * Command center — the operator's landing surface.
 *
 * Read top to bottom, it answers four questions in order:
 *
 *  1. Is the platform okay? — one status band: the sentence and the one fleet
 *     figure it rests on. A source that was not read is named, never assumed.
 *  2. What needs me? — the server's attention queue, five rows, each linking to
 *     the page that owns the action.
 *  3. What changed? — the newest deployments, one stream.
 *  4. What is it made of? — reachability and this machine's figures beside the
 *     stream; the fleet itself lives on Nodes.
 *
 * The four questions are four blocks of one instrument panel. Each fact is
 * rendered once: the band does not restate a queue row, and no second copy of a
 * fleet count sits beside it.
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

    // The band carries the only fleet figure on the page.
    const managers = snapshot.data?.managerCount
    const evidence =
        nodeRows === undefined
            ? undefined
            : `${String(verdict.nodeSummary.live)}/${String(verdict.nodeSummary.total)} live` +
              (managers === undefined
                  ? ''
                  : ` · ${String(managers)} ${managers === 1 ? 'manager' : 'managers'}`)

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
                evidence={evidence}
                onRetry={() => {
                    void nodes.refetch()
                }}
            />

            <AttentionQueue />

            <div className="grid gap-4 lg:grid-cols-12">
                <div className="lg:col-span-7">
                    <ChangedFeed
                        deployments={allDeployments}
                        loading={deployments.isPending}
                        error={deployments.isError}
                        onRetry={() => {
                            void deployments.refetch()
                        }}
                    />
                </div>
                <div className="lg:col-span-5">
                    <VitalsPanel vitals={vitals} />
                </div>
            </div>
        </div>
    )
}
