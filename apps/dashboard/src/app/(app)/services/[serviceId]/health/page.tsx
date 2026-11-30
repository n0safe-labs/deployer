'use client'

import { useServiceRoute } from '../_components/params'
import { useState } from 'react'

import {
    useHealthConfig,
    useRunCheck,
    useSaveHealthConfig,
    useServiceHealth,
} from '@/domains/alerts/hooks'
import {
    HEALTH_RANGES,
    type HealthConfig,
    type HealthRange,
} from '@/domains/alerts/mock-data'
import { CHECK_TYPE_LABEL } from '@/domains/alerts/model'
import { useService } from '@/domains/services/hooks'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    KeyValueList,
    Panel,
    ReadError,
    Section,
    SegmentedControl,
    Select,
    Skeleton,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { ServiceFrame } from '../_components/service-frame'

/**
 * The service's health check: the settings, the recent runs and how the last day looks.
 *
 * The service and its `healthCheckPath` are REAL. The checks themselves are sample
 * data until the health service reports per-service results — see
 * `domains/alerts/hooks.ts`.
 */

const RANGE_LABEL: Record<HealthRange, string> = {
    '24h': '24 hours',
    '7d': '7 days',
    '30d': '30 days',
}

function ConfigPanel({
    serviceId,
    config,
}: {
    serviceId: string
    config: HealthConfig
}) {
    const [draft, setDraft] = useState<HealthConfig>(config)
    const save = useSaveHealthConfig(serviceId)
    const dirty = JSON.stringify(draft) !== JSON.stringify(config)
    const set = (patch: Partial<HealthConfig>) => {
        setDraft((current) => ({ ...current, ...patch }))
    }

    return (
        <Panel
            title="Check settings"
            description="What the platform requests, how often, and what counts as healthy."
            actions={
                <Button
                    size="sm"
                    disabled={!dirty || save.isPending}
                    onClick={() => save.mutate(draft)}
                >
                    Save
                </Button>
            }
        >
            <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Kind of check</span>
                        <Select
                            value={draft.type}
                            onValueChange={(value) =>
                                set({ type: value as HealthConfig['type'] })
                            }
                            options={(
                                Object.keys(CHECK_TYPE_LABEL) as (keyof typeof CHECK_TYPE_LABEL)[]
                            ).map((type) => ({
                                value: type,
                                label: CHECK_TYPE_LABEL[type],
                            }))}
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Path</span>
                        <TextInput
                            value={draft.path}
                            onChange={(event) => set({ path: event.target.value })}
                            className="font-mono"
                            placeholder="/health"
                        />
                    </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Expected status</span>
                        <TextInput
                            value={draft.expectedStatus}
                            onChange={(event) => set({ expectedStatus: event.target.value })}
                            placeholder="200-299"
                            className="font-mono"
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Every (seconds)</span>
                        <TextInput
                            type="number"
                            min={5}
                            value={String(draft.intervalSeconds)}
                            onChange={(event) =>
                                set({ intervalSeconds: Number(event.target.value) })
                            }
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Timeout (seconds)</span>
                        <TextInput
                            type="number"
                            min={1}
                            value={String(draft.timeoutSeconds)}
                            onChange={(event) =>
                                set({ timeoutSeconds: Number(event.target.value) })
                            }
                        />
                    </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Retries before unhealthy</span>
                        <TextInput
                            type="number"
                            min={0}
                            value={String(draft.retries)}
                            onChange={(event) => set({ retries: Number(event.target.value) })}
                        />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span className="font-medium">Grace period (seconds)</span>
                        <TextInput
                            type="number"
                            min={0}
                            value={String(draft.gracePeriodSeconds)}
                            onChange={(event) =>
                                set({ gracePeriodSeconds: Number(event.target.value) })
                            }
                        />
                    </label>
                </div>

                <p className="text-muted-foreground text-xs">
                    A failing check does not restart the service on its own: the deployment policy
                    decides that.
                </p>
            </div>
        </Panel>
    )
}

export default function ServiceHealthPage() {
    const { projectId, serviceId } = useServiceRoute()
    const service = useService(serviceId)
    const realPath = service.data?.service.healthCheckPath ?? null
    const config = useHealthConfig(serviceId, realPath)
    const [range, setRange] = useState<HealthRange>('24h')
    const health = useServiceHealth(serviceId, range, config.data)
    const runCheck = useRunCheck(serviceId, config.data)

    return (
        <ServiceFrame>
            {() => (
                <div className="space-y-6">
                    <PreviewNote what="Check results, latency and uptime">
                        <p>The service, its health path and the probe settings (type, port, interval, timeout, retries, grace, expected status) are real; check results are sample data.</p>
                    </PreviewNote>

                    {service.isError && service.data === undefined ? (
                        <ReadError
                            what="this service"
                            onRetry={() => void service.refetch()}
                        />
                    ) : null}

                    <Section
                        title="Now"
                        description="The latest result, and the check behind it."
                        actions={
                            <span className="flex items-center gap-2">
                                <SegmentedControl
                                    size="sm"
                                    aria-label="Time range"
                                    value={range}
                                    onValueChange={(value) => setRange(value as HealthRange)}
                                    options={HEALTH_RANGES.map((entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    }))}
                                />
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={runCheck.isPending}
                                    onClick={() => runCheck.mutate()}
                                >
                                    Run check now
                                </Button>
                            </span>
                        }
                    >
                        {health.isPending ? (
                            <Skeleton className="h-32 w-full" />
                        ) : (
                            <Panel title={RANGE_LABEL[range]}>
                                <KeyValueList
                                    items={[
                                        {
                                            label: 'Checks kept',
                                            value: String(health.data?.checks.length ?? 0),
                                        },
                                        {
                                            label: 'Last result',
                                            value:
                                                health.data?.checks[0] === undefined ? (
                                                    <span className="text-muted-foreground">
                                                        No check yet
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-2">
                                                        <StatusMark
                                                            tone={
                                                                health.data.checks[0].result ===
                                                                'pass'
                                                                    ? 'live'
                                                                    : 'fault'
                                                            }
                                                            word={health.data.checks[0].result}
                                                        />
                                                        <Time
                                                            value={health.data.checks[0].at}
                                                        />
                                                        <Badge>
                                                            {health.data.checks[0].latencyMs} ms
                                                        </Badge>
                                                    </span>
                                                ),
                                        },
                                        {
                                            label: 'Outages',
                                            value: String(health.data?.outages.length ?? 0),
                                        },
                                        {
                                            label: 'Check path',
                                            value: config.data?.path ?? realPath ?? '/',
                                            mono: true,
                                        },
                                    ]}
                                />
                            </Panel>
                        )}
                    </Section>

                    <Section
                        title="Recent checks"
                        description="Newest first. A manual check is marked as such."
                    >
                        {health.isPending ? (
                            <Skeleton className="h-40 w-full" />
                        ) : (health.data?.checks.length ?? 0) === 0 ? (
                            <EmptyState
                                title="No checks yet"
                                hint="Run one now, or wait for the first interval."
                            />
                        ) : (
                            <DataTable
                                caption="Recent health checks"
                                rows={health.data?.checks ?? []}
                                getRowId={(check) => check.id}
                                columns={[
                                    {
                                        id: 'at',
                                        header: 'When',
                                        primary: true,
                                        cell: (check) => (
                                            <span className="inline-flex items-center gap-2">
                                                <Time value={check.at} />
                                                {check.manual ? <Badge>manual</Badge> : null}
                                            </span>
                                        ),
                                    },
                                    {
                                        id: 'result',
                                        header: 'Result',
                                        cell: (check) => (
                                            <StatusMark
                                                tone={
                                                    check.result === 'pass' ? 'live' : 'fault'
                                                }
                                                word={check.result}
                                            />
                                        ),
                                    },
                                    {
                                        id: 'status',
                                        header: 'Status code',
                                        align: 'end',
                                        cell: (check) => check.statusCode ?? '—',
                                    },
                                    {
                                        id: 'latency',
                                        header: 'Latency',
                                        align: 'end',
                                        cell: (check) => `${String(check.latencyMs)} ms`,
                                    },
                                    { id: 'node', header: 'Node', cell: (check) => check.node },
                                ]}
                            />
                        )}
                    </Section>

                    {config.data === undefined ? (
                        <Skeleton className="h-40 w-full" />
                    ) : (
                        <ConfigPanel serviceId={serviceId} config={config.data} />
                    )}
                </div>
            )}
        </ServiceFrame>
    )
}
