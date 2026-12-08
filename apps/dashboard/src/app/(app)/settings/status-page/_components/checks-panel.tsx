'use client'

import {
    Button,
    Checkbox,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useRefreshStatusChecks,
    useSetStatusCheck,
    useStatusChecks,
} from '@/domains/status-page/hooks'
import {
    buildStatusCheckRows,
    certificateMark,
    checkStateMark,
    uptimeTripletLabel,
    type StatusCheckRow,
} from '@/domains/status-page/model'

interface ChecksPanelProps {
    /** The stored services the published page lists; checks are joined to them by id. */
    readonly services: readonly { readonly id: string; readonly name: string }[]
}

function countServices(count: number): string {
    return `${String(count)} ${count === 1 ? 'service' : 'services'}`
}

/**
 * Settings → Status page → Synthetic checks.
 *
 * The panel reads what fleet probed, shows the three uptime windows and the certificate,
 * and carries the operator's switch. Nothing polls: the fleet scheduler is the cadence,
 * "Run now" refreshes, and every toggle invalidates the status-page scope so the public
 * preview and this table cannot disagree after a change.
 */
export function ChecksPanel({ services }: ChecksPanelProps) {
    const ids = services.map((service) => service.id)
    const query = useStatusChecks(ids)
    const refresh = useRefreshStatusChecks()
    const setCheck = useSetStatusCheck()
    const rows = buildStatusCheckRows(services, query.data?.services)
    const pendingService = setCheck.isPending
        ? setCheck.variables.serviceId
        : null

    return (
        <Panel
            title="Synthetic checks"
            description="Fleet probes each enabled service on its verified public domain every five minutes, stores the status, latency and certificate facts, and keeps 30 days of history. A check cannot be pointed at an address you type: the target is the route the ingress publishes."
            meta={
                query.data === undefined
                    ? undefined
                    : countServices(rows.length)
            }
            actions={
                <Button
                    size="sm"
                    variant="secondary"
                    loading={refresh.isPending}
                    disabled={rows.length === 0}
                    onClick={() => {
                        refresh.mutate(ids)
                    }}
                >
                    Run now
                </Button>
            }
        >
            <DataTable
                caption="Synthetic checks of the published services"
                rows={rows}
                getRowId={(row) => row.serviceId}
                minWidth={960}
                loading={query.isPending}
                error={
                    query.isError && query.data === undefined ? (
                        <ReadError
                            what="the synthetic checks"
                            onRetry={() => {
                                void query.refetch()
                            }}
                        />
                    ) : undefined
                }
                columns={[
                    {
                        id: 'service',
                        header: 'Service',
                        primary: true,
                        cell: (row) => (
                            <span className="font-medium break-words">
                                {row.serviceName}
                            </span>
                        ),
                    },
                    {
                        id: 'state',
                        header: 'State',
                        cell: (row) => {
                            const mark = checkStateMark(
                                row.check?.state ?? 'not-checked'
                            )
                            return <StatusMark {...mark} />
                        },
                    },
                    {
                        id: 'uptime',
                        header: 'Uptime 24h / 7d / 30d',
                        hideBelow: 'lg',
                        cell: (row) =>
                            row.check === null ? (
                                <span className="text-muted-foreground">
                                    Unknown
                                </span>
                            ) : (
                                <span className="font-mono text-xs">
                                    {uptimeTripletLabel(row.check.uptime)}
                                </span>
                            ),
                    },
                    {
                        id: 'last',
                        header: 'Last check',
                        hideBelow: 'md',
                        cell: (row) =>
                            row.check?.last === null ||
                            row.check?.last === undefined ? (
                                <span className="text-muted-foreground">
                                    Never
                                </span>
                            ) : (
                                <span className="block">
                                    <Time
                                        value={row.check.last.observedAt}
                                        mode="absolute"
                                    />
                                    <span className="text-muted-foreground block text-xs">
                                        {row.check.last.outcome === 'up'
                                            ? `${String(row.check.last.latencyMs)}ms`
                                            : (row.check.last.error ??
                                              `HTTP ${String(
                                                  row.check.last.statusCode ??
                                                      '—'
                                              )}`)}
                                    </span>
                                </span>
                            ),
                    },
                    {
                        id: 'certificate',
                        header: 'Certificate',
                        hideBelow: 'lg',
                        cell: (row) => {
                            const mark = certificateMark(
                                row.check?.certificate ?? {
                                    state: 'unknown',
                                }
                            )
                            return (
                                <span className="block">
                                    <StatusMark {...mark} />
                                    {row.check?.certificate.expiresAt ==
                                    null ? null : (
                                        <span className="text-muted-foreground block text-xs">
                                            Expires{' '}
                                            <Time
                                                value={
                                                    row.check.certificate
                                                        .expiresAt
                                                }
                                                mode="absolute"
                                            />
                                        </span>
                                    )}
                                </span>
                            )
                        },
                    },
                    {
                        id: 'enabled',
                        header: 'Check',
                        align: 'end',
                        cell: (row: StatusCheckRow) => (
                            <Checkbox
                                aria-label={`Synthetic check for ${row.serviceName}`}
                                checked={row.check?.enabled ?? false}
                                disabled={pendingService === row.serviceId}
                                onCheckedChange={(enabled) => {
                                    setCheck.mutate({
                                        serviceId: row.serviceId,
                                        enabled,
                                    })
                                }}
                            />
                        ),
                    },
                    {
                        id: 'reasons',
                        header: 'Reasons',
                        hideBelow: 'lg',
                        cell: (row) =>
                            row.check === null ||
                            row.check.reasons.length === 0 ? (
                                <span className="text-muted-foreground">—</span>
                            ) : (
                                <span className="text-muted-foreground text-xs">
                                    {row.check.reasons.join(' ')}
                                </span>
                            ),
                    },
                ]}
                empty={
                    <EmptyState
                        title="No stored service to check"
                        hint="A synthetic check probes a published service's verified public domain. Add a service with a verified domain first."
                    />
                }
            />
        </Panel>
    )
}
