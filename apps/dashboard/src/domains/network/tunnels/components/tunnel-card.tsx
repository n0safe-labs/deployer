'use client'

import type {
    NetworkLane,
    NetworkLaneRecord,
    NetworkTunnel,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    InlineAlert,
    KeyValueList,
    MonoId,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import type { GeneratedRoute } from '@/domains/tree/routing-policy/traefik'
import { AppLink } from '@/lib/nav/app-link'

import { edgeMark, laneMark, recordMark, tunnelMark } from '../../core/words'

import {
    connectionsLabel,
    healthSentence,
    recordsOwned,
    recordTarget,
    routeHref,
    routesBehind,
    tunnelLabel,
} from '../models/tunnel-model'

/** What the public lane and the tree say about the edge, passed to every card. */
export interface EdgeContext {
    lane: NetworkLane | null
    /** The lanes could not be read: nothing about the edge is known. */
    lanesNotChecked: boolean
    records: NetworkLaneRecord[]
    routes: GeneratedRoute[]
}

/** One tunnel: its state in words, its connections, and, when it carries the public edge, what runs behind it. */
export function TunnelCard({
    tunnel,
    edge,
    onInspect,
    onRemove,
}: {
    tunnel: NetworkTunnel
    edge: EdgeContext
    onInspect: () => void
    onRemove: () => void
}) {
    const mark = tunnelMark(tunnel.status)
    const label = tunnelLabel(tunnel)
    const headingId = `tunnel-${tunnel.id}`
    return (
        <article
            aria-labelledby={headingId}
            className="border-border bg-card space-y-4 rounded-lg border p-4"
        >
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-2">
                    <h3
                        id={headingId}
                        className="font-display text-xl heading-tight font-semibold break-words"
                    >
                        {label}
                    </h3>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <StatusBadge tone={mark.tone} word={mark.word} />
                        <span className="text-sm">
                            {connectionsLabel(tunnel.connections)}
                        </span>
                        {tunnel.usedByStack ? (
                            <Badge className="border-foreground text-foreground font-semibold">
                                Carries the public edge
                            </Badge>
                        ) : null}
                    </div>
                </div>
                <div className="flex max-w-64 flex-col items-end gap-1">
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button
                            size="sm"
                            variant="secondary"
                            aria-label={`Inspect tunnel ${label}`}
                            onClick={onInspect}
                        >
                            Details
                        </Button>
                        <Button
                            size="sm"
                            variant="danger"
                            aria-label={`Delete tunnel ${label}`}
                            disabled={tunnel.usedByStack}
                            onClick={onRemove}
                        >
                            Delete tunnel
                        </Button>
                    </div>
                    {tunnel.usedByStack ? (
                        <p className="text-muted-foreground text-right text-sm">
                            The public edge runs on this tunnel; tear the lane
                            down first.
                        </p>
                    ) : null}
                </div>
            </div>

            <p className="text-muted-foreground max-w-prose text-sm">
                {healthSentence(tunnel)}
            </p>

            <dl className="text-muted-foreground flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                <div className="flex items-center gap-2">
                    <dt>Id</dt>
                    <dd>
                        <MonoId value={tunnel.id} short label="tunnel id" />
                    </dd>
                </div>
                {tunnel.createdAt === null ? null : (
                    <div className="flex items-center gap-2">
                        <dt>Created</dt>
                        <dd>
                            <Time value={tunnel.createdAt} />
                        </dd>
                    </div>
                )}
            </dl>

            {tunnel.usedByStack ? (
                <EdgeDetail tunnel={tunnel} edge={edge} />
            ) : (
                <p className="text-muted-foreground text-sm">
                    The public lane does not run on this tunnel.
                </p>
            )}
        </article>
    )
}

function EdgeDetail({
    tunnel,
    edge,
}: {
    tunnel: NetworkTunnel
    edge: EdgeContext
}) {
    const { lane, lanesNotChecked } = edge
    const intro = (
        <p className="max-w-prose text-sm">
            Every app published on the public lane reaches the platform through
            this tunnel. Deleting it takes the public lane down.
        </p>
    )
    if (lanesNotChecked || lane === null) {
        return (
            <div className="border-border space-y-3 border-t pt-4">
                {intro}
                <InlineAlert tone="warn" title="Not checked">
                    The lanes could not be read, so the hostname, the DNS
                    records and the routes behind this tunnel are not shown.
                </InlineAlert>
            </div>
        )
    }
    const laneState = laneMark(lane)
    const records = recordsOwned(tunnel, edge.records)
    const routes = routesBehind(tunnel, lane, edge.routes)
    return (
        <div className="border-border space-y-5 border-t pt-4">
            {intro}
            <KeyValueList
                items={[
                    {
                        label: 'Public hostname',
                        value: lane.hostname,
                        mono: true,
                    },
                    {
                        label: 'Lane',
                        value: (
                            <StatusMark
                                tone={laneState.tone}
                                word={laneState.word}
                            />
                        ),
                    },
                    ...(lane.edge === null
                        ? []
                        : [
                              {
                                  label: 'Edge health',
                                  value: (
                                      <StatusMark
                                          tone={edgeMark(lane.edge.health).tone}
                                          word={edgeMark(lane.edge.health).word}
                                      />
                                  ),
                              },
                              ...lane.edge.facts.map((fact) => ({
                                  label: fact.label,
                                  value: fact.value,
                              })),
                          ]),
                ]}
            />

            <section
                aria-label={`DNS records owned by ${tunnelLabel(tunnel)}`}
                className="space-y-2"
            >
                <h4 className="text-sm font-semibold">DNS records it owns</h4>
                {records.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        The public lane needs no DNS record.
                    </p>
                ) : (
                    <ul className="divide-border border-border divide-y rounded-lg border">
                        {records.map((record) => {
                            const status = recordMark(record.status)
                            return (
                                <li
                                    key={`${record.name}:${record.type}`}
                                    className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm"
                                >
                                    <span className="min-w-0 font-mono break-all">
                                        {record.name} → {recordTarget(record)}
                                    </span>
                                    <span className="flex flex-wrap items-center gap-2">
                                        <StatusMark
                                            tone={status.tone}
                                            word={status.word}
                                        />
                                        {record.detail === null ? null : (
                                            <span className="text-muted-foreground">
                                                {record.detail}
                                            </span>
                                        )}
                                    </span>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </section>

            <section
                aria-label={`Routes served through ${tunnelLabel(tunnel)}`}
                className="space-y-2"
            >
                <h4 className="text-sm font-semibold">Routes served</h4>
                {routes.length === 0 ? (
                    <p className="text-muted-foreground text-sm">
                        No service has a public port under{' '}
                        {lane.hostname ?? 'the public hostname'} yet.
                    </p>
                ) : (
                    <ul className="divide-border border-border divide-y rounded-lg border">
                        {routes.map((route) => (
                            <li
                                key={`${route.serviceId}:${String(route.port)}`}
                            >
                                <AppLink
                                    href={routeHref(route)}
                                    className="hover:bg-muted/60 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm transition-colors"
                                >
                                    <span className="font-mono break-all">
                                        {route.host}
                                    </span>
                                    <span className="text-muted-foreground">
                                        {route.path} on port {route.port}
                                    </span>
                                </AppLink>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    )
}
