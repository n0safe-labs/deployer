'use client'

import { Activity, RefreshCw } from 'lucide-react'

import type {
    PlatformAlert,
    PlatformSloObjective,
} from '@deployer/bff-contracts'
import {
    Button,
    EmptyState,
    InlineAlert,
    KeyValueList,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Skeleton,
    StatusMark,
    Time,
    formatBytes,
    listSources,
    NotChecked,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import { MetricsObservabilityCompletionPanel } from '@/domains/metrics/components/metrics-observability-panels'
import { usePlatformMetrics } from '@/domains/platform-metrics/hooks'
import {
    alertHref,
    alertLabel,
    countLabel,
    isAlertSource,
    readErrorFacts,
    sloBudgetLabel,
    sloBurnLabel,
    sloKindLabel,
    sloObjectiveLabel,
    sloObservedLabel,
    sloStateLabel,
    sloStateTone,
    sourceLabel,
} from '@/domains/platform-metrics/model'
import { AppLink } from '@/lib/nav/app-link'
import {
    AccessKeys,
    Backups,
    Fleet,
    MetricsDashboards,
    MetricsTraces,
    NetworkCertificates,
    PlatformHealth,
    Releases,
    ReleasesQueue,
} from '@/routes'

import { StoredMetricsPanel } from './_components/stored-metrics'

function AlertRow({ alert }: { alert: PlatformAlert }) {
    const href = alertHref(alert.code)
    return (
        <li className="flex items-start justify-between gap-4 py-3">
            <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <StatusMark
                        tone={alert.severity === 'blocking' ? 'fault' : 'idle'}
                        word={
                            alert.severity === 'blocking'
                                ? 'Blocking'
                                : 'Action'
                        }
                    />
                    <span className="font-medium">
                        {alertLabel(alert.code)}
                    </span>
                    <span className="text-muted-foreground text-sm">
                        {alert.subject}
                    </span>
                </div>
                <p className="text-muted-foreground text-sm">{alert.message}</p>
                {alert.since === null ? null : (
                    <p className="text-muted-foreground text-xs">
                        Since <Time value={alert.since} />
                    </p>
                )}
            </div>
            <Button asChild size="sm" variant="quiet">
                <AppLink href={href}>Open</AppLink>
            </Button>
        </li>
    )
}

function SloRow({ objective }: { objective: PlatformSloObjective }) {
    return (
        <li className="flex flex-wrap items-start justify-between gap-3 py-3">
            <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <StatusMark
                        tone={sloStateTone(objective.state)}
                        word={sloStateLabel(objective.state)}
                    />
                    <span className="font-medium">{objective.subject}</span>
                    <span className="text-muted-foreground text-sm">
                        {sloKindLabel(objective.kind)}
                    </span>
                </div>
                <p className="text-muted-foreground text-sm">
                    Objective {sloObjectiveLabel(objective)} · observed{' '}
                    {sloObservedLabel(objective)} ·{' '}
                    {objective.samples === 0
                        ? 'no samples in the window'
                        : `${String(objective.samples)} samples`}
                </p>
            </div>
            <dl className="text-sm">
                <div className="flex items-baseline justify-end gap-2">
                    <dt className="text-muted-foreground">Budget left</dt>
                    <dd className="font-medium tabular-nums">
                        {sloBudgetLabel(objective)}
                    </dd>
                </div>
                <div className="text-muted-foreground flex items-baseline justify-end gap-2 text-xs">
                    <dt>Burn 1h / 6h / 24h</dt>
                    <dd className="tabular-nums">
                        {sloBurnLabel(objective.burnRate.oneHour)} /{' '}
                        {sloBurnLabel(objective.burnRate.sixHours)} /{' '}
                        {sloBurnLabel(objective.burnRate.day)}
                    </dd>
                </div>
            </dl>
        </li>
    )
}

export default function MetricsPage() {
    const query = usePlatformMetrics()
    const refresh = () => {
        void query.refetch()
    }
    const data = query.data
    const alertsIncomplete =
        data !== undefined &&
        [...data.notChecked, ...data.denied].some(isAlertSource)

    return (
        <PageFrame>
            <PageHeader
                title="Metrics"
                description="Live snapshot from the platform's services, plus stored history where the sampler has written it."
                meta={
                    data === undefined ? null : (
                        <>
                            Updated <Time value={data.generatedAt} />
                        </>
                    )
                }
                actions={
                    <>
                        <Button asChild variant="quiet">
                            <AppLink href={MetricsTraces()}>Traces</AppLink>
                        </Button>
                        <Button asChild variant="quiet">
                            <AppLink href={MetricsDashboards()}>
                                Dashboards
                            </AppLink>
                        </Button>
                        <Button asChild variant="quiet">
                            <AppLink href={PlatformHealth()}>
                                Platform health
                            </AppLink>
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={refresh}
                            loading={query.isFetching}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                    </>
                }
            />

            {query.isError && isForbiddenError(query.error) ? (
                <EmptyState
                    icon={Activity}
                    title="You may not read platform metrics"
                    hint="The server refused this read. Platform metrics require the analytics:read capability; retrying will not change it."
                />
            ) : query.isError ? (
                <ReadError
                    what="the platform metrics"
                    onRetry={refresh}
                    {...readErrorFacts(query.error)}
                />
            ) : data === undefined ? (
                <div
                    role="status"
                    aria-busy="true"
                    className="flex flex-col gap-4"
                >
                    <span className="sr-only">
                        Loading the platform metrics
                    </span>
                    <Skeleton className="h-32 w-full" />
                    <Skeleton className="h-64 w-full" />
                </div>
            ) : (
                <>
                    {data.notChecked.length > 0 ? (
                        <NotChecked
                            sources={data.notChecked.map(sourceLabel)}
                            onRetry={refresh}
                        >
                            What you see may be incomplete. A source that was
                            not checked is not the same as a zero.
                        </NotChecked>
                    ) : null}

                    {data.denied.length > 0 ? (
                        <InlineAlert
                            tone="warn"
                            title={`Not permitted: ${listSources(data.denied.map(sourceLabel))}`}
                        >
                            Your role may not read this block. Ask an operator
                            with the matching capability; retrying will not
                            change it.
                        </InlineAlert>
                    ) : null}

                    <Panel
                        title="Alert signals"
                        meta={`${String(data.alerts.length)} active`}
                        description="Thresholds: a node reported down, three consecutive failed deployments, an expiring certificate or API key inside 14 days, a failed or week-old backup, and a deployment blocked by the image scanner."
                    >
                        {data.alerts.length === 0 ? (
                            <EmptyState
                                icon={Activity}
                                title="No active alert signals"
                                hint={
                                    alertsIncomplete
                                        ? 'Some alert sources were not checked or were refused, so this is not a clean bill of health.'
                                        : 'Every alert source was checked and none crossed its threshold.'
                                }
                            />
                        ) : (
                            <ul className="divide-border divide-y px-4">
                                {data.alerts.map((alert, index) => (
                                    <AlertRow
                                        key={`${alert.code}:${alert.subject}:${alert.since ?? ''}:${String(index)}`}
                                        alert={alert}
                                    />
                                ))}
                            </ul>
                        )}
                    </Panel>

                    <StoredMetricsPanel />

                    <MetricsObservabilityCompletionPanel />

                    <Panel
                        title="SLOs and error budgets"
                        meta={
                            data.slo === null
                                ? 'Not checked'
                                : `${String(data.slo.exhausted)} exhausted · ${String(data.slo.atRisk)} at risk`
                        }
                        description="Thirty-day objectives computed from stored probe and release samples. Burn rate is the observed bad ratio divided by the budget's allowed bad ratio; a fast window above 14.4× is on course to spend the budget in two days. The evaluator considers at most 250 objectives."
                    >
                        {data.slo === null ? (
                            <p className="text-muted-foreground">Not checked</p>
                        ) : data.slo.objectives.length === 0 ? (
                            <EmptyState
                                icon={Activity}
                                title="No objectives to evaluate"
                                hint="An objective needs at least one stored probe or finished release in its window."
                            />
                        ) : (
                            <ul className="divide-border divide-y px-4">
                                {data.slo.objectives.map((objective) => (
                                    <SloRow
                                        key={objective.key}
                                        objective={objective}
                                    />
                                ))}
                            </ul>
                        )}
                    </Panel>

                    <div className="grid items-start gap-4 lg:grid-cols-2">
                        <Panel
                            title="Deployments"
                            padded
                            description="Every deployment attempt by status, platform-wide."
                            actions={
                                <Button asChild size="sm" variant="quiet">
                                    <AppLink href={Releases()}>Open</AppLink>
                                </Button>
                            }
                        >
                            {data.deployments === null ? (
                                <p className="text-muted-foreground">
                                    Not checked
                                </p>
                            ) : (
                                <KeyValueList
                                    items={[
                                        ...Object.entries(
                                            data.deployments.byStatus
                                        ).map(([status, value]) => ({
                                            label: status.replaceAll('_', ' '),
                                            value: String(value),
                                        })),
                                        {
                                            label: 'Total',
                                            value: String(
                                                data.deployments.total
                                            ),
                                        },
                                    ]}
                                />
                            )}
                        </Panel>

                        <Panel
                            title="Deployment queue"
                            padded
                            description="What is waiting, what a worker holds, and what will not retry without an operator."
                            actions={
                                <Button asChild size="sm" variant="quiet">
                                    <AppLink
                                        href={ReleasesQueue(
                                            undefined,
                                            undefined,
                                            'dead-letters'
                                        )}
                                    >
                                        Open
                                    </AppLink>
                                </Button>
                            }
                        >
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Ready',
                                        value: countLabel(
                                            data.queue?.ready,
                                            data.queue !== null
                                        ),
                                    },
                                    {
                                        label: 'Running',
                                        value: countLabel(
                                            data.queue?.running,
                                            data.queue !== null
                                        ),
                                    },
                                    {
                                        label: 'Dead',
                                        value: countLabel(
                                            data.queue?.dead,
                                            data.queue !== null
                                        ),
                                    },
                                ]}
                            />
                        </Panel>

                        <Panel
                            title="Inventory"
                            padded
                            description="Stored groups, projects and services."
                        >
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Groups',
                                        value: countLabel(
                                            data.inventory?.groups,
                                            data.inventory !== null
                                        ),
                                    },
                                    {
                                        label: 'Projects',
                                        value: countLabel(
                                            data.inventory?.projects,
                                            data.inventory !== null
                                        ),
                                    },
                                    {
                                        label: 'Services',
                                        value: countLabel(
                                            data.inventory?.services,
                                            data.inventory !== null
                                        ),
                                    },
                                ]}
                            />
                        </Panel>

                        <Panel
                            title="Fleet"
                            padded
                            description="Registry rows and the local Docker engine's inventory."
                            actions={
                                <Button asChild size="sm" variant="quiet">
                                    <AppLink href={Fleet()}>Open</AppLink>
                                </Button>
                            }
                        >
                            <KeyValueList
                                items={[
                                    {
                                        label: 'Registry active',
                                        value: countLabel(
                                            data.fleet.registry?.active,
                                            data.fleet.registry !== null
                                        ),
                                    },
                                    {
                                        label: 'Registry suspect',
                                        value: countLabel(
                                            data.fleet.registry?.suspect,
                                            data.fleet.registry !== null
                                        ),
                                    },
                                    {
                                        label: 'Engine active',
                                        value: countLabel(
                                            data.fleet.engine?.active,
                                            data.fleet.engine !== null
                                        ),
                                    },
                                    {
                                        label: 'Engine down',
                                        value: countLabel(
                                            data.fleet.engine?.down,
                                            data.fleet.engine !== null
                                        ),
                                    },
                                    {
                                        label: 'Managers / workers',
                                        value:
                                            data.fleet.engine === null
                                                ? 'Not checked'
                                                : `${String(data.fleet.engine.managers)} / ${String(data.fleet.engine.workers)}`,
                                    },
                                ]}
                            />
                        </Panel>

                        <Panel
                            title="Backups"
                            padded
                            description="The platform database dump, its destination and the last restore drill."
                            actions={
                                <Button asChild size="sm" variant="quiet">
                                    <AppLink href={Backups()}>Open</AppLink>
                                </Button>
                            }
                        >
                            {data.backups === null ? (
                                <p className="text-muted-foreground">
                                    Not checked
                                </p>
                            ) : (
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Last backup',
                                            value:
                                                data.backups.latest === null ? (
                                                    'No backup yet'
                                                ) : (
                                                    <span className="flex flex-wrap items-center gap-2">
                                                        <Time
                                                            value={
                                                                data.backups
                                                                    .latest
                                                                    .createdAt
                                                            }
                                                        />
                                                        <span className="text-muted-foreground text-xs">
                                                            {
                                                                data.backups
                                                                    .latest
                                                                    .status
                                                            }
                                                            {' · '}
                                                            {formatBytes(
                                                                data.backups
                                                                    .latest
                                                                    .sizeBytes
                                                            )}
                                                        </span>
                                                    </span>
                                                ),
                                        },
                                        {
                                            label: 'Last completed',
                                            value:
                                                data.backups.lastCompleted ===
                                                null ? (
                                                    'None'
                                                ) : (
                                                    <Time
                                                        value={
                                                            data.backups
                                                                .lastCompleted
                                                                .createdAt
                                                        }
                                                    />
                                                ),
                                        },
                                        {
                                            label: 'Last drill',
                                            value:
                                                data.backups.lastDrill ===
                                                null ? (
                                                    'Not drilled yet'
                                                ) : (
                                                    <span className="flex flex-wrap items-center gap-2">
                                                        <StatusMark
                                                            tone={
                                                                data.backups
                                                                    .lastDrill
                                                                    .status ===
                                                                'passed'
                                                                    ? 'live'
                                                                    : 'fault'
                                                            }
                                                            word={
                                                                data.backups
                                                                    .lastDrill
                                                                    .status
                                                            }
                                                        />
                                                        <Time
                                                            value={
                                                                data.backups
                                                                    .lastDrill
                                                                    .finishedAt
                                                            }
                                                        />
                                                    </span>
                                                ),
                                        },
                                        {
                                            label: 'Destination',
                                            value:
                                                data.backups.destination
                                                    .label ??
                                                (data.backups.destination
                                                    .configured
                                                    ? 'Configured'
                                                    : 'Local only'),
                                        },
                                        {
                                            label: 'Destination health',
                                            value:
                                                data.backups.destination
                                                    .healthy === null
                                                    ? 'Not checked'
                                                    : data.backups.destination
                                                            .healthy
                                                      ? 'Healthy'
                                                      : (data.backups
                                                            .destination
                                                            .reason ??
                                                        'Unreachable'),
                                        },
                                    ]}
                                />
                            )}
                        </Panel>

                        <Panel
                            title="Certificates"
                            padded
                            description="The last certificate each verified domain presented, as fleet probed it."
                            actions={
                                <Button asChild size="sm" variant="quiet">
                                    <AppLink href={NetworkCertificates()}>
                                        Open
                                    </AppLink>
                                </Button>
                            }
                        >
                            {data.certificates === null ? (
                                <p className="text-muted-foreground">
                                    Not checked
                                </p>
                            ) : (
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Valid',
                                            value: String(
                                                data.certificates.valid
                                            ),
                                        },
                                        {
                                            label: 'Expiring (fleet window)',
                                            value: String(
                                                data.certificates.expiring
                                            ),
                                        },
                                        {
                                            label: 'Expiring in 14 days',
                                            value: String(
                                                data.certificates.expiringSoon
                                            ),
                                        },
                                        {
                                            label: 'Expired',
                                            value: String(
                                                data.certificates.expired
                                            ),
                                        },
                                        {
                                            label: 'Missing',
                                            value: String(
                                                data.certificates.missing
                                            ),
                                        },
                                    ]}
                                />
                            )}
                        </Panel>

                        <Panel
                            title="Your API keys"
                            padded
                            description="The identity service exposes only the caller's own keys; this block is not a platform-wide token inventory."
                            actions={
                                <Button asChild size="sm" variant="quiet">
                                    <AppLink href={AccessKeys()}>Open</AppLink>
                                </Button>
                            }
                        >
                            {data.apiTokens === null ? (
                                <p className="text-muted-foreground">
                                    Not checked
                                </p>
                            ) : (
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Total',
                                            value: String(data.apiTokens.total),
                                        },
                                        {
                                            label: 'Expiring in 14 days',
                                            value: String(
                                                data.apiTokens.expiringSoon
                                            ),
                                        },
                                        {
                                            label: 'Expired',
                                            value: String(
                                                data.apiTokens.expired
                                            ),
                                        },
                                    ]}
                                />
                            )}
                        </Panel>
                    </div>

                    <p className="text-muted-foreground text-sm">
                        A Prometheus scrape reads the same snapshot at{' '}
                        <span className="font-mono">/metrics</span> on the API
                        origin. It requires a session or API key holding{' '}
                        <span className="font-mono">analytics:read</span>; the
                        ingress token alone carries no caller and cannot fan out
                        to the services.
                    </p>
                </>
            )}
        </PageFrame>
    )
}
