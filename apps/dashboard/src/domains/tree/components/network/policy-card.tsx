'use client'

import { Lock, Trash2 } from 'lucide-react'

import { Button, StatusBadge } from '@deployer/ui/dashboard'

import { policyParts } from '../../network/network'

import type { NetworkPolicy, TreeState } from '../../core/types'

/**
 * One rule, read as a sentence: "Deny calls from any service to shop-db on any port". The effect is a
 * word and a shape, never only a colour. A rule set in a group above is read only and says where it
 * comes from; a rule set here can be removed (the toast that follows offers Undo).
 */
export function PolicyCard({
    state,
    policy,
    inheritedFrom,
    onRemove,
}: {
    state: TreeState
    policy: NetworkPolicy
    /** The name of the group above that set this rule. Makes the card read only. */
    inheritedFrom?: string
    /** Offered only for a rule set in this group. */
    onRemove?: () => void
}) {
    const parts = policyParts(state, policy)
    const sentence = `${parts.effect} calls from ${parts.from} to ${parts.to} on ${parts.port}`
    return (
        <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <StatusBadge
                tone={policy.effect === 'deny' ? 'fault' : 'live'}
                word={parts.effect}
                className="min-w-[4.5rem]"
            />
            <p className="min-w-0 flex-1 text-sm">
                calls from <strong className="font-medium">{parts.from}</strong>{' '}
                to <strong className="font-medium">{parts.to}</strong> on{' '}
                <strong className="font-medium">{parts.port}</strong>
            </p>
            {inheritedFrom === undefined ? null : (
                <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm">
                    <Lock aria-hidden className="size-3.5" />
                    {`from ${inheritedFrom}`}
                    <span className="sr-only">
                        , set in a group above and read only
                    </span>
                </span>
            )}
            {onRemove === undefined ? null : (
                <Button
                    variant="quiet"
                    size="sm"
                    iconStart={<Trash2 aria-hidden />}
                    aria-label={`Remove rule: ${sentence}`}
                    onClick={onRemove}
                >
                    Remove
                </Button>
            )}
        </li>
    )
}

const STEPS = [
    { title: 'Deny wins', text: 'A matching deny rule blocks the call.' },
    { title: 'Exposure', text: 'The port must reach the caller.' },
    { title: 'Explicit allow', text: 'A matching allow rule lets it through.' },
    { title: 'Binding', text: 'A binding to the port lets it through.' },
    { title: 'Boundary stance', text: 'Otherwise the boundary decides.' },
] as const

/** How a call is decided, once, as five numbered steps in the order the platform checks them. */
export function DecisionLegend() {
    return (
        <div className="border-border border-b px-4 py-3">
            <p className="text-sm font-medium">How a call is decided</p>
            <ol className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-5">
                {STEPS.map((step, index) => (
                    <li
                        key={step.title}
                        className="flex items-start gap-2 text-sm"
                    >
                        <span
                            aria-hidden
                            className="border-border bg-muted mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums"
                        >
                            {index + 1}
                        </span>
                        <span className="min-w-0">
                            <span className="block font-medium">
                                {step.title}
                            </span>
                            <span className="text-muted-foreground block text-xs">
                                {step.text}
                            </span>
                        </span>
                    </li>
                ))}
            </ol>
        </div>
    )
}
