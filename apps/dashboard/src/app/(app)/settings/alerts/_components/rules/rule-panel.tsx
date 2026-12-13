'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    AlertRule,
    AlertRulesOverview,
} from '@deployer/bff-contracts/modules/alerts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
} from '@deployer/ui/dashboard'

import { useDeleteAlertRule } from '../alert-control-hooks'
import { conditionWords } from '../alert-words'
import { AlertRuleSheet } from './rule-sheet'

function targetWords(rule: AlertRule): string {
    switch (rule.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${rule.projectId ?? '—'}`
        case 'service':
            return `Service ${rule.serviceId ?? '—'}`
    }
}

function routingWords(rule: AlertRule): string {
    if (rule.routing.allChannels) return 'Every accepting channel'
    if (rule.routing.channelIds.length === 0) return 'No channel'
    return `${String(rule.routing.channelIds.length)} channel${
        rule.routing.channelIds.length === 1 ? '' : 's'
    }`
}

/**
 * Alerts → Rules.
 *
 * The firing badge is the server's last evaluation, not a guess: the same
 * overview composes the snapshot and dispatches what fired, so a rule shown as
 * firing is a rule the pager has seen.
 */
export function AlertRulePanel({
    overview,
    pending,
    error,
    onRetry,
}: {
    overview: AlertRulesOverview | undefined
    pending: boolean
    error: boolean
    onRetry: () => void
}) {
    const [sheet, setSheet] = useState<AlertRule | null | 'new'>(null)
    const [doomed, setDoomed] = useState<AlertRule | null>(null)
    const remove = useDeleteAlertRule(() => {
        setDoomed(null)
    })

    return (
        <Panel
            title="Alert rules"
            description="Conditions, targets and routing for the alerts this platform sends. An event rule narrows the fixed notification vocabulary; a signal rule evaluates the platform's own metric, health, SLO, budget and engine signals."
            meta={
                overview === undefined
                    ? undefined
                    : `${String(overview.firingCount)} firing · ${String(
                          overview.rules.length
                      )} rules`
            }
            actions={
                <>
                    <Button
                        variant="secondary"
                        loading={pending}
                        onClick={onRetry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                    <Button
                        variant="primary"
                        onClick={() => {
                            setSheet('new')
                        }}
                        disabled={overview === undefined}
                    >
                        <Plus aria-hidden />
                        Add rule
                    </Button>
                </>
            }
        >
            {error && overview === undefined ? (
                <div className="p-4">
                    <ReadError what="alert rules" onRetry={onRetry} />
                </div>
            ) : pending && overview === undefined ? (
                <div className="p-4">
                    <SkeletonRows rows={3} />
                </div>
            ) : (
                <DataTable
                    caption="Alert rules"
                    rows={overview?.rules ?? []}
                    getRowId={(row) => row.id}
                    columns={[
                        {
                            id: 'name',
                            header: 'Rule',
                            primary: true,
                            cell: (row) => (
                                <span className="flex flex-col">
                                    <span className="font-medium">
                                        {row.name}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {conditionWords(row.condition)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'target',
                            header: 'Target',
                            hideBelow: 'md',
                            cell: (row) => targetWords(row),
                        },
                        {
                            id: 'severity',
                            header: 'Severity',
                            hideBelow: 'sm',
                            cell: (row) => (
                                <StatusMark
                                    tone={
                                        row.severity === 'critical'
                                            ? 'fault'
                                            : 'idle'
                                    }
                                    word={row.severity}
                                />
                            ),
                        },
                        {
                            id: 'routing',
                            header: 'Routing',
                            hideBelow: 'lg',
                            cell: (row) => routingWords(row),
                        },
                        {
                            id: 'cooldown',
                            header: 'Cooldown',
                            align: 'end',
                            hideBelow: 'lg',
                            cell: (row) => `${String(row.cooldownSeconds)}s`,
                        },
                        {
                            id: 'state',
                            header: 'State',
                            cell: (row) =>
                                !row.enabled ? (
                                    <StatusMark tone="idle" word="Disabled" />
                                ) : row.firing ? (
                                    <StatusMark tone="fault" word="Firing" />
                                ) : (
                                    <StatusMark tone="live" word="Armed" />
                                ),
                        },
                    ]}
                    rowActions={(row) => [
                        {
                            label: 'Edit rule',
                            onSelect: () => {
                                setSheet(row)
                            },
                        },
                        {
                            label: 'Delete rule',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setDoomed(row)
                            },
                        },
                    ]}
                    rowActionsLabel={(row) => `Actions for ${row.name}`}
                    empty={
                        <EmptyState
                            title="No alert rule"
                            hint="A rule names the condition, target and severity the platform should page on. Without one, platform alerts still reach every accepting channel; a rule makes them specific."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setSheet('new')
                                    }}
                                    disabled={overview === undefined}
                                >
                                    Add rule
                                </Button>
                            }
                        />
                    }
                />
            )}

            {sheet === null || overview === undefined ? null : (
                <AlertRuleSheet
                    rule={sheet === 'new' ? null : sheet}
                    overview={overview}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            )}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={
                    doomed === null
                        ? 'Delete this rule?'
                        : `Delete ${doomed.name}?`
                }
                consequence="The next event falls back to the channel matrix without this rule's routing, severity and cooldown. History is kept in the audit log."
                confirmLabel="Delete rule"
                pending={remove.isPending}
                onConfirm={async () => {
                    if (doomed !== null) await remove.mutateAsync(doomed.id)
                }}
            />
        </Panel>
    )
}
