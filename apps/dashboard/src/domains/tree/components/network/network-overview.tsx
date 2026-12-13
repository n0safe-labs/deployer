'use client'

import { Button, cn, InlineAlert, Section } from '@deployer/ui/dashboard'

import {
    stanceClauses,
    type NetworkSummary,
    type StanceClauseKey,
} from '../../network/network-summary'
import { serviceIntent } from '../../overview/readiness'
import { useReadiness } from '../setup/use-readiness'

import type { NetworkPage } from './network-nav'

const PUBLIC_INTENT = serviceIntent({ source: 'none', publicPorts: true })

/** Where "Change" goes for each clause of the stance sentence. */
const CHANGE_TARGET: Record<
    StanceClauseKey,
    { target: string; label: string }
> = {
    boundary: {
        target: 'settings:network',
        label: 'whether this group is a boundary',
    },
    stance: { target: 'settings:network', label: 'the default stance' },
    tls: { target: 'settings:network', label: 'mutual TLS' },
    domain: { target: 'settings:domains', label: 'the domain' },
}

const STEPS = [
    {
        title: 'Deny',
        text: 'A deny rule that matches ends it. Nothing overrides a deny.',
    },
    {
        title: 'Exposure',
        text: 'The port must reach the caller: its service, its group, an ancestor or the public.',
    },
    {
        title: 'Allow',
        text: 'An allow rule that matches lets the call through.',
    },
    {
        title: 'Binding',
        text: 'A binding from the caller to the port lets it through.',
    },
    {
        title: 'Boundary stance',
        text: 'Otherwise the boundary decides: open inside, or deny by default.',
    },
] as const

function plural(count: number, one: string, many: string): string {
    return count === 1 ? one : many
}

const LINK_BUTTON =
    'text-foreground hover:text-live focus-visible:outline-ring rounded-sm underline underline-offset-2 focus-visible:outline-2'

/**
 * The calm first page of the Network tab: the group's stance in a sentence, four figures that open
 * their page, what needs a look, and how a call is decided.
 */
export function NetworkOverview({
    groupId,
    summary,
    readOnly = false,
    onSelectPage,
    onNavigate,
}: {
    groupId: string
    summary: NetworkSummary
    readOnly?: boolean
    onSelectPage: (page: NetworkPage) => void
    onNavigate?: ((target: string) => void) | undefined
}) {
    const { requirements, isPending } = useReadiness(groupId, PUBLIC_INTENT)
    const setup = isPending
        ? []
        : requirements.filter(
              (entry) =>
                  (entry.id === 'net.domain' || entry.id === 'net.dns') &&
                  entry.state === 'unmet' &&
                  entry.blocking
          )

    const figures = [
        {
            page: 'routes',
            n: summary.publicRoutes,
            label: plural(
                summary.publicRoutes,
                'public route',
                'public routes'
            ),
        },
        {
            page: 'policies',
            n: summary.rules,
            label: plural(summary.rules, 'rule', 'rules'),
        },
        {
            page: 'bindings',
            n: summary.bindings,
            label: plural(summary.bindings, 'binding', 'bindings'),
        },
        {
            page: 'bindings',
            n: summary.crossings,
            label: plural(summary.crossings, 'crossing', 'crossings'),
        },
    ] as const satisfies readonly {
        page: NetworkPage
        n: number
        label: string
    }[]

    return (
        <div className="space-y-8">
            <Section title="Where this group stands">
                <p className="max-w-prose leading-7">
                    {stanceClauses(summary.stance).map((clause) => {
                        const change = CHANGE_TARGET[clause.key]
                        return (
                            <span key={clause.key}>
                                {clause.text}
                                {readOnly || onNavigate === undefined ? null : (
                                    <>
                                        {' '}
                                        <button
                                            type="button"
                                            className={cn(
                                                LINK_BUTTON,
                                                'text-sm'
                                            )}
                                            onClick={() => {
                                                onNavigate(change.target)
                                            }}
                                        >
                                            Change
                                            <span className="sr-only">
                                                {' '}
                                                {change.label}
                                            </span>
                                        </button>
                                    </>
                                )}{' '}
                            </span>
                        )
                    })}
                </p>
            </Section>

            {setup.length === 0 || readOnly ? null : (
                <InlineAlert
                    tone="info"
                    title="Public routes need a little setup"
                    action={
                        onNavigate === undefined ? undefined : (
                            <Button
                                size="sm"
                                onClick={() => {
                                    onNavigate('settings:domains')
                                }}
                            >
                                Open domain settings
                            </Button>
                        )
                    }
                >
                    {setup.map((entry) => (
                        <p key={entry.id}>{entry.why}</p>
                    ))}
                </InlineAlert>
            )}

            <ul
                aria-label="Network at a glance"
                className="bg-border border-border grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-4"
            >
                {figures.map((figure) => (
                    <li
                        key={figure.label.replace(/s$/, '')}
                        className="bg-card"
                    >
                        <button
                            type="button"
                            className="hover:bg-muted focus-visible:outline-ring block w-full px-4 py-3 text-left focus-visible:-outline-offset-2 focus-visible:outline-2"
                            onClick={() => {
                                onSelectPage(figure.page)
                            }}
                        >
                            <span className="font-display block text-[1.75rem] leading-8 font-semibold tabular-nums">
                                {figure.n}
                            </span>
                            <span className="text-muted-foreground text-sm">
                                {figure.label}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>

            <Section
                title="Needs a look"
                description={
                    summary.findingsCount === 0
                        ? undefined
                        : 'These come from the bindings of this group and everything below it.'
                }
            >
                {summary.findingsCount === 0 ? (
                    <p className="text-muted-foreground">
                        No network problems found. No binding crosses a boundary
                        or points at a port that cannot be reached.
                    </p>
                ) : (
                    <div className="space-y-3">
                        {summary.findings.map((finding) => (
                            <InlineAlert
                                key={finding.id}
                                tone="warn"
                                title={finding.title}
                                action={
                                    <Button
                                        size="sm"
                                        onClick={() => {
                                            onSelectPage('bindings')
                                        }}
                                    >
                                        Open bindings
                                    </Button>
                                }
                            >
                                {finding.detail}
                            </InlineAlert>
                        ))}
                    </div>
                )}
            </Section>

            <Section
                title="How a call is decided"
                description="The first step that settles the call wins. Steps run in this order."
            >
                <ol className="grid gap-4 sm:grid-cols-5 sm:gap-3">
                    {STEPS.map((step, index) => (
                        <li
                            key={step.title}
                            className="border-border border-t-2 pt-3"
                        >
                            <p className="flex items-center gap-2 font-medium">
                                <span
                                    aria-hidden
                                    className="bg-muted text-muted-foreground grid size-6 shrink-0 place-items-center rounded-full text-xs tabular-nums"
                                >
                                    {index + 1}
                                </span>
                                {step.title}
                            </p>
                            <p className="text-muted-foreground mt-1 text-sm">
                                {step.text}
                            </p>
                        </li>
                    ))}
                </ol>
            </Section>
        </div>
    )
}
