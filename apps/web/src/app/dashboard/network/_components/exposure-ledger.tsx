'use client'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { cn } from '@/lib/utils'

import { deriveLaneState, publicLanePaused } from './network-copy'

type Tone = 'yes' | 'no' | 'paused' | 'unknown'

const TONE_CLASS: Record<Tone, string> = {
    yes: 'bg-status-live',
    no: 'bg-status-idle',
    paused: 'bg-status-pending',
    unknown: 'bg-status-idle',
}

/**
 * Exposure — what the lanes add up to, on one derivation.
 *
 * The internet line asks `deriveLaneState`, not `domains.public`: a paused lane
 * keeps its hostname, so a hostname proves the lane is configured, not reachable.
 * A check that cannot answer reads `not checked` — never `no`.
 */
export function ExposureLedger({ ingress }: { ingress: IngressState }) {
    const { exposure, lanes, domains } = ingress
    const publicState = deriveLaneState(ingress, 'public')
    const paused = publicLanePaused(lanes)
    const neverConfigured = lanes.public === null
    const edgeUnreadable = !neverConfigured && ingress.edge.active === null

    const internetWord =
        publicState === 'serving'
            ? 'yes'
            : publicState === 'unknown'
              ? 'not checked'
              : neverConfigured
                ? 'no — no public lane'
                : 'no — paused'
    const internetTone: Tone =
        publicState === 'serving'
            ? 'yes'
            : publicState === 'unknown'
              ? 'unknown'
              : paused
                ? 'paused'
                : 'no'

    const rows: { label: string; word: string; tone: Tone }[] = [
        {
            label: 'Off this machine',
            word: exposure.reachableOffMachine ? 'yes' : 'no',
            tone: exposure.reachableOffMachine ? 'yes' : 'no',
        },
        {
            label: 'From the internet',
            word: internetWord,
            tone: internetTone,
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

    const preview =
        publicState === 'serving' && domains.public !== null
            ? `Anyone on the internet can reach routes published on the public lane at *.${domains.public}.`
            : publicState === 'unknown'
              ? 'The API reports no edge for the public lane, so whether the internet can reach it is unverified.'
              : paused && domains.public !== null
                ? `Nothing is published to the internet while the public lane is paused; resuming restores *.${domains.public}.`
                : 'Nothing is published to the internet.'

    return (
        <section
            aria-labelledby="exposure-heading"
            className="border-border/60 border-t pt-4"
        >
            <h2
                id="exposure-heading"
                className="text-muted-foreground text-xs font-medium tracking-[0.18em] uppercase"
            >
                Exposure
            </h2>
            <dl className="divide-border/60 mt-2 divide-y text-sm">
                {rows.map((row) => (
                    <div
                        key={row.label}
                        className="flex items-center justify-between gap-4 py-2"
                    >
                        <dt>{row.label}</dt>
                        <dd className="flex items-center gap-1.5">
                            <span
                                aria-hidden="true"
                                className={cn(
                                    'size-2 rounded-full',
                                    TONE_CLASS[row.tone]
                                )}
                            />
                            {row.word}
                        </dd>
                    </div>
                ))}
            </dl>
            <p className="text-muted-foreground mt-2 max-w-prose text-sm">
                {preview}
            </p>
        </section>
    )
}
