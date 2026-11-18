'use client'

import { CheckCircle2, XCircle } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { Mono } from './network-copy'

/**
 * How a node that is NOT a member yet reaches one — the question that comes
 * before every other: a fresh machine has no mesh address, so it can only dial a
 * name or an address. Each path says what it needs, and how many members back it.
 *
 * The Nodes route owns the join flow; this is the register's evidence until that
 * screen renders it.
 */
export function JoinPathsCard({
    entryPoints,
}: {
    entryPoints: IngressState['entryPoints']
}) {
    return (
        <section
            aria-labelledby="join-paths"
            className="border-border/60 border-t pt-4"
        >
            <h2
                id="join-paths"
                className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase"
            >
                Joining a node
            </h2>
            <p className="text-muted-foreground mt-1 max-w-prose text-sm">
                {entryPoints.joinable
                    ? 'A fresh node can join through at least one path below. Run the setup wizard on it and choose “Join an existing cluster”.'
                    : 'No path lets a node that is not in the mesh reach this cluster yet. Open one below first.'}
            </p>
            <ul className="divide-border/60 mt-2 divide-y">
                {entryPoints.points.map((point) => (
                    <li key={point.kind} className="py-2">
                        <div className="flex flex-wrap items-center gap-2">
                            {point.available ? (
                                <CheckCircle2 aria-hidden className="text-status-live size-4" />
                            ) : (
                                <XCircle aria-hidden className="text-muted-foreground size-4" />
                            )}
                            <span className="font-medium">{point.via}</span>
                            {entryPoints.preferred === point.kind ? (
                                <Badge variant="outline">recommended</Badge>
                            ) : null}
                            {point.available ? (
                                <Badge variant="outline">
                                    {point.sources} member
                                    {point.sources === 1 ? '' : 's'} behind it
                                </Badge>
                            ) : null}
                        </div>
                        <p className="text-muted-foreground mt-1 text-sm">
                            {point.detail}
                        </p>
                        {point.available && point.target !== null ? (
                            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                                <span>
                                    Dial <Mono>{point.target}</Mono>
                                </span>
                                {point.hostHeader !== null ? (
                                    <span>
                                        with{' '}
                                        <Mono>{`Host: ${point.hostHeader}`}</Mono>
                                    </span>
                                ) : null}
                            </div>
                        ) : null}
                    </li>
                ))}
            </ul>
        </section>
    )
}
