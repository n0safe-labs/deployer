import type {
    StatusPageIncident,
    StatusPageOverall,
    StatusPageServiceState,
    StatusPageView,
} from '@deployer/bff-contracts'
import {
    EmptyState,
    InlineAlert,
    Panel,
    StatusBadge,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'
import type { Tone } from '@deployer/ui/dashboard'

import {
    incidentUpdatesOf,
    publicCertificateWarning,
    statusIncidentStatusWord,
    uptimePercentLabel,
} from './model'

/**
 * What a visitor sees, rendered from the ONE server projection.
 *
 * Both `/status/<slug>` and the settings preview mount this component with the
 * `StatusPageView` the BFF composed. There is deliberately no second derivation in
 * the browser: a component's state, the incident list and the overall word arrive
 * decided, so the preview cannot show a page the public procedure would not serve.
 */

const OVERALL: Record<StatusPageOverall, { tone: Tone; word: string }> = {
    operational: { tone: 'live', word: 'Operational' },
    degraded: { tone: 'fault', word: 'Degraded' },
    major: { tone: 'fault', word: 'Major outage' },
    'not-checked': { tone: 'idle', word: 'Not checked' },
    'no-services': { tone: 'idle', word: 'No services' },
}

const SERVICE: Record<StatusPageServiceState, { tone: Tone; word: string }> = {
    operational: { tone: 'live', word: 'Operational' },
    degraded: { tone: 'fault', word: 'Degraded' },
    'not-checked': { tone: 'idle', word: 'Not checked' },
}

const SEVERITY: Record<
    StatusPageIncident['severity'],
    { tone: Tone; word: string }
> = {
    blocking: { tone: 'fault', word: 'Blocking' },
    action: { tone: 'idle', word: 'Needs action' },
}

export function StatusPageVisitorView({
    view,
    footer = false,
}: {
    view: StatusPageView
    /** The public page owns its footer; an embedded preview does not repeat it. */
    footer?: boolean
}) {
    const overall = OVERALL[view.overall]
    const incidents = [...view.incidents].sort((a, b) =>
        b.openedAt.localeCompare(a.openedAt)
    )

    return (
        <div className="flex flex-col gap-6">
            <header className="space-y-3">
                <p className="text-muted-foreground text-sm font-medium tracking-wide uppercase">
                    Service status
                </p>
                <h1 className="font-display text-3xl font-bold break-words sm:text-4xl">
                    {view.title}
                </h1>
                {view.message === '' ? null : (
                    <p className="text-muted-foreground max-w-prose">
                        {view.message}
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <StatusBadge tone={overall.tone} word={overall.word} />
                    <span className="text-muted-foreground text-sm">
                        Updated{' '}
                        <Time value={view.generatedAt} mode="absolute" />
                    </span>
                </div>
            </header>

            {view.notChecked.includes('incidents') ? (
                <InlineAlert tone="warn" title="Incidents were not checked">
                    The incident ledger did not answer, so this page cannot say
                    whether anything is open. The components below still reflect
                    their stored state.
                </InlineAlert>
            ) : null}

            {view.notChecked.includes('checks') ? (
                <InlineAlert tone="warn" title="Synthetic checks were not read">
                    The checker did not answer, so the components below cannot
                    say whether their published routes are answering. This is
                    not an all-clear.
                </InlineAlert>
            ) : null}

            <Panel
                title="Components"
                meta={
                    view.services.length === 1
                        ? '1 service'
                        : `${String(view.services.length)} services`
                }
            >
                {view.services.length === 0 ? (
                    <EmptyState
                        title="No component is published"
                        hint="A status page lists the stored services of the company tree. A service that exists only as a browser draft is not shown."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {view.services.map((service, index) => {
                            const state = SERVICE[service.state]
                            const certificate = publicCertificateWarning(
                                service.certificate
                            )
                            const measured =
                                service.uptime.day !== null ||
                                service.uptime.week !== null ||
                                service.uptime.month !== null
                            return (
                                <li
                                    key={`${service.name}-${String(index)}`}
                                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-medium break-words">
                                            {service.name}
                                        </p>
                                        {measured ? (
                                            <p className="text-muted-foreground text-sm">
                                                Uptime 24h{' '}
                                                {uptimePercentLabel(
                                                    service.uptime.day
                                                )}{' '}
                                                · 7d{' '}
                                                {uptimePercentLabel(
                                                    service.uptime.week
                                                )}{' '}
                                                · 30d{' '}
                                                {uptimePercentLabel(
                                                    service.uptime.month
                                                )}
                                            </p>
                                        ) : (
                                            <p className="text-muted-foreground text-sm">
                                                Uptime not measured yet.
                                            </p>
                                        )}
                                        {certificate === null ||
                                        service.certificate.expiresAt ===
                                            null ? null : (
                                            <p className="text-muted-foreground text-sm">
                                                {certificate === 'expired'
                                                    ? 'The TLS certificate expired on '
                                                    : 'The TLS certificate expires on '}
                                                <Time
                                                    value={
                                                        service.certificate
                                                            .expiresAt
                                                    }
                                                    mode="absolute"
                                                />
                                                .
                                            </p>
                                        )}
                                    </div>
                                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                                        {certificate === null ? null : (
                                            <StatusMark
                                                tone="fault"
                                                word={
                                                    certificate === 'expired'
                                                        ? 'Certificate expired'
                                                        : 'Certificate expiring'
                                                }
                                            />
                                        )}
                                        <StatusMark
                                            tone={state.tone}
                                            word={state.word}
                                        />
                                    </div>
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>

            <Panel
                title="Open incidents"
                meta={
                    incidents.length === 0
                        ? undefined
                        : incidents.length === 1
                          ? '1 open'
                          : `${String(incidents.length)} open`
                }
            >
                {incidents.length === 0 ? (
                    <EmptyState
                        title="No open incident"
                        hint="The ledger has nothing open. An incident opens when a channel pages for a failed release, a silent node or an edge fault."
                    />
                ) : (
                    <ul className="divide-border divide-y">
                        {incidents.map((incident, index) => {
                            const severity = SEVERITY[incident.severity]
                            const updates = incidentUpdatesOf(incident)
                            return (
                                <li
                                    key={`${incident.openedAt}-${String(index)}`}
                                    className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                                >
                                    <div className="min-w-0 space-y-1">
                                        <p className="font-medium break-words">
                                            {incident.title}
                                        </p>
                                        <p className="text-muted-foreground text-sm">
                                            Opened{' '}
                                            <Time value={incident.openedAt} />
                                        </p>
                                        {updates.length > 0 ? (
                                            <ol className="space-y-2 pt-1">
                                                {updates.map(
                                                    (update, updateIndex) => (
                                                        <li
                                                            key={`${update.at}-${String(updateIndex)}`}
                                                            className="space-y-0.5"
                                                        >
                                                            <p className="text-sm break-words">
                                                                {update.body}
                                                            </p>
                                                            <p className="text-muted-foreground text-xs">
                                                                {statusIncidentStatusWord(
                                                                    update.kind
                                                                )}{' '}
                                                                ·{' '}
                                                                <Time
                                                                    value={
                                                                        update.at
                                                                    }
                                                                />
                                                            </p>
                                                        </li>
                                                    )
                                                )}
                                            </ol>
                                        ) : null}
                                    </div>
                                    <StatusMark
                                        tone={severity.tone}
                                        word={severity.word}
                                    />
                                </li>
                            )
                        })}
                    </ul>
                )}
            </Panel>

            {footer ? (
                <footer className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>
                        This page reports synthetic check state, uptime,
                        certificate warnings and open incidents. It does not
                        show traffic or request history.
                    </span>
                    <span>Powered by Deployer</span>
                </footer>
            ) : null}
        </div>
    )
}
