'use client'

import type { ReactNode } from 'react'

import type { DiagnosticBundle } from '@deployer/bff-contracts/modules/diagnostics'
import {
    EmptyState,
    InlineAlert,
    Num,
    Panel,
    Time,
} from '@deployer/ui/dashboard'

import { deriveTriage } from '@/domains/diagnostics/model'
import { AppLink } from '@/lib/nav/app-link'

function PanelSection({
    title,
    children,
}: {
    title: string
    children: ReactNode
}) {
    return (
        <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{title}</h3>
            {children}
        </section>
    )
}

/**
 * The bundle's own triage: what this one snapshot suggests looking at first.
 *
 * The disclaimer is the first line, always. A health section that was not
 * collected leaves the down-services question open instead of answering "no
 * service is down", and every suggestion links to the live screen that can
 * act — the bundle is a snapshot, never current state.
 */
export function TriagePanel({ bundle }: { bundle: DiagnosticBundle | null }) {
    if (bundle === null) {
        return (
            <Panel title="Triage from this bundle">
                <EmptyState
                    title="Nothing to triage yet"
                    hint="Collect a bundle or select one from history to triage it."
                />
            </Panel>
        )
    }

    const triage = deriveTriage(bundle)
    const healthSection = bundle.sections.find(
        (section) => section.id === 'health'
    )
    const healthCollected =
        bundle.health !== null &&
        (healthSection === undefined || healthSection.status === 'collected')
    const healthUnknown = triage.unknowns.find(
        (unknown) => unknown.section === 'health'
    )
    const errorsUnknown = triage.unknowns.find(
        (unknown) => unknown.section === 'recent-errors'
    )

    return (
        <Panel
            title="Triage from this bundle"
            description="Derived from this one collected bundle. The live screens linked below are the source of truth for current state."
            padded
        >
            <div className="flex flex-col gap-6">
                <div className="flex flex-col gap-1">
                    <p className="text-muted-foreground text-sm">
                        {triage.disclaimer}
                    </p>
                    <p className="text-muted-foreground text-xs">
                        From bundle{' '}
                        <span className="font-mono">
                            {triage.generatedFrom.supportReference}
                        </span>{' '}
                        · collected{' '}
                        <Time value={triage.generatedFrom.createdAt} />
                    </p>
                </div>

                <PanelSection title="Required services reported down">
                    {!healthCollected ? (
                        <p className="text-muted-foreground text-sm">
                            {healthUnknown?.message ??
                                'Health was not collected — which services are down is unknown from this bundle.'}
                        </p>
                    ) : triage.downServices.length === 0 ? (
                        <p className="text-sm">
                            No required service is reported down in this bundle.
                        </p>
                    ) : (
                        <ul className="flex flex-col gap-2">
                            {triage.downServices.map((service) => (
                                <li
                                    key={service.name}
                                    className="flex flex-wrap items-baseline gap-x-2 text-sm"
                                >
                                    <span className="font-medium">
                                        {service.name}
                                    </span>
                                    <span className="text-muted-foreground">
                                        {service.reason ?? 'No reason recorded'}
                                        {service.latencyMs === null
                                            ? ''
                                            : ` · ${String(service.latencyMs)} ms`}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </PanelSection>

                <PanelSection title="Recent changes in this bundle">
                    {triage.recentChanges.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            No deployment or activity was recorded near
                            collection time.
                        </p>
                    ) : (
                        <ul className="flex flex-col gap-2">
                            {triage.recentChanges.map((change, index) => (
                                <li
                                    key={`${change.kind}:${change.at}:${change.label}:${String(index)}`}
                                    className="flex flex-wrap items-baseline gap-x-2 text-sm"
                                >
                                    <span className="font-medium">
                                        {change.label}
                                    </span>
                                    {change.detail === null ? null : (
                                        <span className="text-muted-foreground">
                                            {change.detail}
                                        </span>
                                    )}
                                    <span className="text-muted-foreground text-xs">
                                        <Time value={change.at} />
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </PanelSection>

                <PanelSection title="Repeated errors">
                    {triage.repeatedErrors.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {errorsUnknown?.message ??
                                'No error repeats in this bundle.'}
                        </p>
                    ) : (
                        <ul className="flex flex-col gap-3">
                            {triage.repeatedErrors.map((error) => (
                                <li
                                    key={`${error.fingerprint}:${error.firstAt}`}
                                    className="flex flex-col gap-0.5"
                                >
                                    <span className="text-sm break-words">
                                        {error.example}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        <Num value={error.count} />× ·{' '}
                                        {error.serviceName ?? 'unknown service'}{' '}
                                        · <Time value={error.firstAt} /> –{' '}
                                        <Time value={error.lastAt} />
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </PanelSection>

                {triage.unknowns.length === 0 ? null : (
                    <InlineAlert
                        tone="warn"
                        title="Not collected in this bundle"
                    >
                        <ul className="flex list-disc flex-col gap-1 ps-4 text-sm">
                            {triage.unknowns.map((unknown) => (
                                <li key={unknown.section}>
                                    {unknown.message}
                                    {unknown.reason === null
                                        ? ''
                                        : ` (${unknown.reason})`}
                                </li>
                            ))}
                        </ul>
                    </InlineAlert>
                )}

                <PanelSection title="Suggested next steps">
                    <ul className="flex flex-col gap-3">
                        {triage.suggestions.map((suggestion) => (
                            <li
                                key={`${suggestion.href}:${suggestion.title}`}
                                className="flex flex-col gap-0.5"
                            >
                                <AppLink
                                    href={suggestion.href}
                                    className="text-primary font-medium underline-offset-2 hover:underline"
                                >
                                    {suggestion.title}
                                </AppLink>
                                <span className="text-muted-foreground text-sm">
                                    {suggestion.detail}
                                </span>
                            </li>
                        ))}
                    </ul>
                </PanelSection>
            </div>
        </Panel>
    )
}
