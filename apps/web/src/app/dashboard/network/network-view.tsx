'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { PageHeader } from '@/components/dashboard'
import { PageBody } from '@/components/dashboard/PageBody'
import { Time } from '@/components/dashboard/relative-time'
import { useReachabilityCheck } from '@/domains/reachability/hooks'
import { cn } from '@/lib/utils'
import { AuthDashboardNetworkDns, AuthDashboardNodes } from '@/routes'

import { CopyButton } from './_components/copy-button'
import { ExposureLedger } from './_components/exposure-ledger'
import { WithIngress } from './_components/ingress-query-state'
import { JoinPathsCard } from './_components/join-paths-card'
import {
    LanBindSwitch,
    PrivateLaneSwitch,
    PublicLaneActions,
} from './_components/lane-controls'
import {
    deriveLaneState,
    doorLabel,
    EdgeHealthBadge,
    LANE_COPY,
    LANE_STATE_LABEL,
    laneDoors,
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
 * A lane is on only when its door runs, so the node's reported doors are part of
 * the row. The mesh and DNS summaries are one line each; they belong to Nodes and
 * `/network/dns`.
 */
export function NetworkOverviewView() {
    return (
        <PageBody width="standard" className="flex flex-col gap-6">
            <PageHeader
                eyebrow="Network"
                title="Lanes"
                description="Every way into the stack: one always-on loopback lane, one opt-in mesh lane, and one optional public edge that no node opens a port for."
            />
            <WithIngress>
                {(ingress) => <Lanes ingress={ingress} />}
            </WithIngress>
        </PageBody>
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

            <PortMap ingress={ingress} />

            <div className="text-muted-foreground flex flex-col gap-1 text-sm">
                <p>
                    Console: allowed on the{' '}
                    {ingress.lanes.consoleVisibility === 'public'
                        ? 'public, private and local'
                        : 'private and local'}{' '}
                    lanes.
                </p>
                <p>
                    Mesh:{' '}
                    {mesh.available
                        ? [
                              mesh.cidr ?? 'no cidr',
                              mesh.listenPort === null
                                  ? null
                                  : `listen :${String(mesh.listenPort)}`,
                              mesh.interfaceUp
                                  ? 'interface up'
                                  : 'interface down',
                              `${String(direct)} of ${String(peers.length)} peers direct`,
                              mesh.lastGossipAt === null ? null : 'gossip',
                          ]
                              .filter((fact): fact is string => fact !== null)
                              .join(' · ')
                        : `agent unreachable${mesh.lastError === null ? '' : ` — ${mesh.lastError}`}`}{' '}
                    {mesh.lastGossipAt === null ? null : (
                        <Time iso={mesh.lastGossipAt} />
                    )}{' '}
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

/**
 * The doors the node reports, next to the host port the lanes ask for. Two doors
 * claiming the same address are a conflict the operator has to see before it
 * shows up as a bind error on the node.
 */
function PortMap({ ingress }: { ingress: IngressState }) {
    const { mesh, lanes } = ingress
    const seen = new Map<string, number>()
    const conflicts = new Set<string>()
    for (const door of mesh.doors) {
        const key = `${door.bindAddress}:${String(door.port)}`
        const count = (seen.get(key) ?? 0) + 1
        seen.set(key, count)
        if (count > 1) conflicts.add(key)
    }

    return (
        <section
            aria-labelledby="port-map"
            className="border-border/60 border-t pt-4"
        >
            <h2
                id="port-map"
                className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase"
            >
                Port map
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">
                Doors bind host port <Mono>{String(lanes.entryPort)}</Mono> on
                the node serving this page.
            </p>
            {!mesh.available ? (
                <p className="text-muted-foreground mt-2 text-sm">
                    The node’s network agent is unreachable, so its doors cannot
                    be read.
                </p>
            ) : mesh.doors.length === 0 ? (
                <p className="text-muted-foreground mt-2 text-sm">
                    The agent reports no door — no listener is in front of
                    Traefik on this node.
                </p>
            ) : (
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                    {mesh.doors.map((door) => (
                        <li
                            key={`${door.lane}:${door.container}`}
                            className="flex flex-wrap items-center gap-2"
                        >
                            <span className="text-muted-foreground w-16 text-xs uppercase">
                                {door.lane}
                            </span>
                            <Mono>{doorLabel(door)}</Mono>
                            {door.detail === null ? null : (
                                <span className="text-muted-foreground text-xs">
                                    {door.detail}
                                </span>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {conflicts.size === 0 ? null : (
                <p className="text-status-pending mt-2 text-sm">
                    Two doors claim{' '}
                    {[...conflicts].map((key) => (
                        <Mono key={key}>{key}</Mono>
                    ))}
                    ; the second one cannot bind.
                </p>
            )}
        </section>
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
    const consoleUrl = ingress.consoleUrls[lane]
    const doors = laneDoors(ingress.mesh.doors, lane)
    const doorFault =
        state === 'serving'
            ? (doors.find((door) => door.state !== 'running') ?? null)
            : null
    const stateLabel = never
        ? 'Not configured'
        : doorFault === null
          ? undefined
          : `${LANE_STATE_LABEL[state]} (door ${doorFault.state})`
    const edge = lane === 'public' ? ingress.edge.active : null

    return (
        <div className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <Icon className="size-4" aria-hidden="true" />
                    <span className="font-medium">{copy.label}</span>
                    <LaneStateWord state={state} label={stateLabel} />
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
                <p className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs">
                    Console:{' '}
                    {consoleUrl === null ? (
                        'not served on this lane'
                    ) : (
                        <>
                            <Mono>{consoleUrl}</Mono>
                            <CopyButton
                                value={consoleUrl}
                                label={`Copy ${lane} console URL`}
                            />
                        </>
                    )}
                </p>
                {ingress.mesh.available && doors.length > 0 ? (
                    <p className="text-muted-foreground text-xs">
                        Door{' '}
                        {doors.map((door, index) => (
                            <span key={door.container}>
                                {index === 0 ? null : ' · '}
                                <Mono>{doorLabel(door)}</Mono>
                            </span>
                        ))}
                    </p>
                ) : null}
                {edge === null ? null : (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span>
                            via {edge.provider?.label ?? edge.providerId}
                        </span>
                        <EdgeHealthBadge health={edge.status.health} />
                        <span className="text-muted-foreground text-xs">
                            {edge.status.provisioned
                                ? 'provisioned'
                                : 'not provisioned at the provider'}
                        </span>
                        {edge.status.detail === null ? null : (
                            <span className="text-muted-foreground text-xs">
                                {edge.status.detail}
                            </span>
                        )}
                        {edge.status.facts.map((fact) => (
                            <span key={fact.label} className="text-xs">
                                <span className="text-muted-foreground">
                                    {fact.label}{' '}
                                </span>
                                <Mono>{fact.value}</Mono>
                            </span>
                        ))}
                    </div>
                )}
                <p className="text-muted-foreground text-xs">
                    {laneProbeLabel(probe)}
                </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {lane === 'private' ? (
                    <>
                        <PrivateLaneSwitch ingress={ingress} />
                        <LanBindSwitch ingress={ingress} />
                    </>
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
