'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { PageHeader } from '@/components/dashboard'
import { useReachabilityCheck } from '@/domains/reachability/hooks'
import { cn } from '@/lib/utils'
import { AuthDashboardNetworkDns, AuthDashboardNodes } from '@/routes'

import { CopyButton } from './_components/copy-button'
import { ExposureLedger } from './_components/exposure-ledger'
import { WithIngress } from './_components/ingress-query-state'
import { JoinPathsCard } from './_components/join-paths-card'
import { PrivateLaneSwitch, PublicLaneActions } from './_components/lane-controls'
import {
    deriveLaneState,
    EdgeHealthBadge,
    LANE_COPY,
    laneNeverConfigured,
    laneProbeLabel,
    LaneStateWord,
    Mono,
    type LaneKey,
    type LaneProbe,
} from './_components/network-copy'

const LANES: readonly LaneKey[] = ['local', 'private', 'public']

/**
 * Network — the lane register.
 *
 * Three hairline rows, least-exposed first, each carrying the control that
 * changes its own state. A lane's state comes from `deriveLaneState` (the
 * entity's `enabledLanes`/`publicLaneServing`), never from the presence of a
 * domain: a paused public lane keeps its hostname in the API payload.
 *
 * The mesh summary and the DNS count are one line each; they belong to Nodes and
 * `/network/dns`.
 */
export function NetworkOverviewView() {
    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                eyebrow="Platform"
                title="Lanes"
                description="How the stack is reached. A lane is one way in (local, private, public); the mesh is the private WireGuard network between nodes. No node needs a public IP or an open port unless you choose an edge that opens one."
            />
            <WithIngress>
                {(ingress) => <Lanes ingress={ingress} />}
            </WithIngress>
        </div>
    )
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The check could not run.'
}

function Lanes({ ingress }: { ingress: IngressState }) {
    const check = useReachabilityCheck()
    const [probes, setProbes] = useState<Partial<Record<LaneKey, LaneProbe>>>(
        {}
    )

    function runCheck(lane: LaneKey) {
        const url = ingress.consoleUrls[lane]
        if (url === null) {
            setProbes((current) => ({
                ...current,
                [lane]: {
                    state: 'unchecked',
                    reason: 'this lane has no console URL to probe',
                },
            }))
            return
        }
        setProbes((current) => ({ ...current, [lane]: { state: 'checking' } }))
        check.mutate(
            { url },
            {
                onSuccess: (result) => {
                    setProbes((current) => ({
                        ...current,
                        [lane]: result.reachable
                            ? {
                                  state: 'reachable',
                                  statusCode: result.statusCode ?? null,
                                  latencyMs: result.latencyMs,
                              }
                            : {
                                  state: 'unreachable',
                                  error: result.error ?? null,
                              },
                    }))
                },
                onError: (error) => {
                    setProbes((current) => ({
                        ...current,
                        [lane]: {
                            state: 'unchecked',
                            reason: messageOf(error),
                        },
                    }))
                },
            }
        )
    }

    const mesh = ingress.mesh
    const peers = mesh.members.filter(
        (member) => member.state === 'active' && !member.self
    )
    const direct = peers.filter((member) => member.link.path === 'direct').length
    const dnsIssues = ingress.dns.filter(
        (record) => record.status !== 'synced'
    ).length

    return (
        <>
            <section
                aria-labelledby="lane-register"
                className="rounded-md border"
            >
                <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                    <h2
                        id="lane-register"
                        className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase"
                    >
                        Lanes
                    </h2>
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={check.isPending}
                        onClick={() => {
                            LANES.forEach(runCheck)
                        }}
                    >
                        Check all
                    </Button>
                </div>
                <div className="divide-border/60 divide-y">
                    {LANES.map((lane) => (
                        <LaneRow
                            key={lane}
                            ingress={ingress}
                            lane={lane}
                            probe={probes[lane]}
                            onCheck={() => {
                                runCheck(lane)
                            }}
                        />
                    ))}
                </div>
            </section>

            <ExposureLedger ingress={ingress} />

            <div className="text-muted-foreground flex flex-col gap-1 text-sm">
                <p>
                    Mesh:{' '}
                    {mesh.available
                        ? `${mesh.interfaceUp ? 'interface up' : 'interface down'} · ${String(direct)} of ${String(peers.length)} peers direct`
                        : 'agent unreachable'}{' '}
                    ·{' '}
                    <AuthDashboardNodes.Link className="text-foreground hover:underline">
                        Nodes
                    </AuthDashboardNodes.Link>
                </p>
                <p>
                    DNS:{' '}
                    {ingress.dns.length === 0
                        ? 'no record is needed by the current lanes'
                        : dnsIssues === 0
                          ? `${String(ingress.dns.length)} record set${ingress.dns.length === 1 ? '' : 's'} in sync`
                          : `${String(dnsIssues)} of ${String(ingress.dns.length)} record sets need attention`}{' '}
                    ·{' '}
                    <AuthDashboardNetworkDns.Link className="text-foreground hover:underline">
                        DNS records
                    </AuthDashboardNetworkDns.Link>
                </p>
            </div>

            <JoinPathsCard entryPoints={ingress.entryPoints} />
        </>
    )
}

function LaneRow({
    ingress,
    lane,
    probe,
    onCheck,
}: {
    ingress: IngressState
    lane: LaneKey
    probe: LaneProbe | undefined
    onCheck: () => void
}) {
    const copy = LANE_COPY[lane]
    const Icon = copy.icon
    const state = deriveLaneState(ingress, lane)
    const never = laneNeverConfigured(ingress.lanes, lane)
    const domain = ingress.domains[lane]
    const edge = lane === 'public' ? ingress.edge.active : null

    return (
        <div className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <Icon className="size-4" aria-hidden="true" />
                    <span className="font-medium">{copy.label}</span>
                    <LaneStateWord
                        state={state}
                        label={never ? 'Not configured' : undefined}
                    />
                    {domain === null ? (
                        <span className="text-muted-foreground text-sm">
                            no hostname
                        </span>
                    ) : (
                        <span
                            className={cn(
                                'inline-flex items-center gap-1',
                                state !== 'serving' && 'opacity-60'
                            )}
                        >
                            <Mono>{`*.${domain}`}</Mono>
                            <CopyButton
                                value={`*.${domain}`}
                                label={`Copy ${lane} hostname`}
                            />
                        </span>
                    )}
                </div>
                <p className="text-muted-foreground text-xs">{copy.blurb}</p>
                {edge === null ? null : (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span>
                            via{' '}
                            {edge.provider?.label ?? edge.providerId}
                        </span>
                        <EdgeHealthBadge health={edge.status.health} />
                        {edge.status.detail === null ? null : (
                            <span className="text-muted-foreground text-xs">
                                {edge.status.detail}
                            </span>
                        )}
                    </div>
                )}
                <p className="text-muted-foreground text-xs">
                    {laneProbeLabel(probe)}
                </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {lane === 'private' ? (
                    <PrivateLaneSwitch ingress={ingress} />
                ) : null}
                {lane === 'public' ? (
                    <PublicLaneActions ingress={ingress} />
                ) : null}
                <Button
                    size="sm"
                    variant="ghost"
                    disabled={probe?.state === 'checking'}
                    onClick={onCheck}
                >
                    Check
                </Button>
            </div>
        </div>
    )
}
