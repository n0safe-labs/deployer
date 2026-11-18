'use client'

import { ShieldCheck } from 'lucide-react'

import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { cn } from '@/lib/utils'

import { publicLanePaused } from './network-copy'

type Tone = 'yes' | 'no' | 'paused' | 'unknown'

const TONE_CLASS: Record<Tone, string> = {
    yes: 'bg-status-live',
    no: 'bg-status-idle',
    paused: 'bg-status-pending',
    unknown: 'bg-status-idle',
}

/**
 * Exposure — three plain answers derived by the API from the lanes and the edge
 * descriptor, so this card cannot disagree with what the supervisors do.
 *
 * A paused lane is `no — paused`, not a bare `no`: the difference is whether one
 * action brings the internet back. A check that cannot answer is `not checked`,
 * never `no`.
 */
export function ExposureLedger({ ingress }: { ingress: IngressState }) {
    const { exposure, lanes } = ingress
    const paused = publicLanePaused(lanes)
    const noPublicLane = lanes.public === null
    const edgeUnreadable = !noPublicLane && ingress.edge.active === null

    const rows: { label: string; word: string; tone: Tone }[] = [
        {
            label: 'Off this machine',
            word: exposure.reachableOffMachine ? 'yes' : 'no',
            tone: exposure.reachableOffMachine ? 'yes' : 'no',
        },
        {
            label: 'From the internet',
            word: exposure.reachableFromInternet
                ? 'yes'
                : paused
                  ? 'no — paused'
                  : noPublicLane
                    ? 'no — no public lane'
                    : 'no',
            tone: exposure.reachableFromInternet ? 'yes' : paused ? 'paused' : 'no',
        },
        {
            label: 'Third-party account',
            word: exposure.usesProviderAccount
                ? (ingress.edge.active?.provider?.label ??
                  ingress.edge.active?.providerId ??
                  'yes')
                : edgeUnreadable
                  ? 'not checked'
                  : 'none',
            tone: exposure.usesProviderAccount
                ? 'yes'
                : edgeUnreadable
                  ? 'unknown'
                  : 'no',
        },
    ]

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <ShieldCheck className="size-4" />
                    Exposure
                </CardTitle>
                <CardDescription>What the current lanes add up to.</CardDescription>
            </CardHeader>
            <CardContent>
                <ul className="flex flex-col gap-2 text-sm">
                    {rows.map((row) => (
                        <li
                            key={row.label}
                            className="flex items-center justify-between gap-4"
                        >
                            <span>{row.label}</span>
                            <span className="flex items-center gap-1.5">
                                <span
                                    aria-hidden="true"
                                    className={cn(
                                        'size-2 rounded-full',
                                        TONE_CLASS[row.tone]
                                    )}
                                />
                                {row.word}
                            </span>
                        </li>
                    ))}
                </ul>
            </CardContent>
        </Card>
    )
}
