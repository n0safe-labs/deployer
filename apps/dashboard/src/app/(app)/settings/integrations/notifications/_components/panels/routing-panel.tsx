'use client'

import { useState } from 'react'

import type { NotificationRoute } from '@deployer/bff-contracts/modules/notifications'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
    Switch,
} from '@deployer/ui/dashboard'

import { useDeleteRoute, useRoutes, useUpdateRouteInline } from '../hooks'
import {
    readinessSummary,
    scopeWords,
    severityWords,
    windowWords,
} from '../model'
import { RouteSheet } from '../route-sheet'

function EnabledSwitch({ route }: { route: NotificationRoute }) {
    const update = useUpdateRouteInline()
    return (
        <Switch
            aria-label={`Send alerts through ${route.name}`}
            checked={route.enabled}
            disabled={update.pending}
            onCheckedChange={(enabled) => {
                update.mutate({ params: { id: route.id }, body: { enabled } })
            }}
        />
    )
}

function ChannelsCell({ route }: { route: NotificationRoute }) {
    const summary = readinessSummary(route.channels)
    return (
        <span className="flex flex-wrap items-center gap-2">
            {summary.needsSetup > 0 ? (
                <StatusMark tone="idle" word={summary.words} />
            ) : (
                <span>{summary.words}</span>
            )}
        </span>
    )
}

/**
 * Settings → Notifications → Routing rules.
 *
 * A row is a projection: the server writes one alert rule per event type, so the
 * channel readiness shown here is the fact that decides whether the projected
 * rule can actually deliver. The sheet's open state lives in the URL (`route`,
 * `newRoute`), like the channel sheet.
 */
export function RoutingRulesPanel({
    editingId,
    creating,
    onEdit,
    onCreate,
    onClose,
}: {
    editingId: string
    creating: boolean
    onEdit: (id: string) => void
    onCreate: () => void
    onClose: () => void
}) {
    const query = useRoutes()
    const remove = useDeleteRoute()
    const data = query.data
    const routes = data?.routes ?? []
    const [removing, setRemoving] = useState<NotificationRoute | null>(null)
    const editing =
        editingId === ''
            ? null
            : (routes.find((route) => route.id === editingId) ?? null)
    const sheetOpen = creating || editing !== null

    return (
        <>
            <Panel
                title="Routing rules"
                description="Which events page which channels, for one scope. Saving a rule writes the alert rules the dispatcher already evaluates; a channel that is not configured is reported as such, never called connected."
                meta={data === undefined ? undefined : String(routes.length)}
                actions={
                    <Button variant="primary" onClick={onCreate}>
                        Add rule
                    </Button>
                }
            >
                <DataTable<NotificationRoute>
                    caption="Notification routing rules"
                    rows={routes}
                    getRowId={(route) => route.id}
                    columns={[
                        {
                            id: 'name',
                            header: 'Rule',
                            primary: true,
                            cell: (route) => (
                                <div className="space-y-0.5">
                                    <button
                                        type="button"
                                        className="text-left font-medium hover:underline"
                                        onClick={() => {
                                            onEdit(route.id)
                                        }}
                                    >
                                        {route.name}
                                    </button>
                                    {route.description === null ? null : (
                                        <span className="text-muted-foreground block text-xs">
                                            {route.description}
                                        </span>
                                    )}
                                </div>
                            ),
                        },
                        {
                            id: 'scope',
                            header: 'Scope',
                            hideBelow: 'md',
                            cell: (route) => (
                                <span className="break-all">
                                    {scopeWords(route)}
                                </span>
                            ),
                        },
                        {
                            id: 'events',
                            header: 'Events',
                            cell: (route) => (
                                <div className="space-y-0.5">
                                    <Badge>
                                        {`${String(route.eventTypes.length)} event${
                                            route.eventTypes.length === 1
                                                ? ''
                                                : 's'
                                        }`}
                                    </Badge>
                                    <span className="text-muted-foreground block text-xs">
                                        {severityWords(route.severities)}
                                    </span>
                                </div>
                            ),
                        },
                        {
                            id: 'channels',
                            header: 'Channels',
                            hideBelow: 'md',
                            cell: (route) => <ChannelsCell route={route} />,
                        },
                        {
                            id: 'deadline',
                            header: 'Acknowledgement',
                            hideBelow: 'lg',
                            cell: (route) =>
                                route.acknowledgeWithinMinutes > 0 ? (
                                    <span className="flex flex-wrap items-center gap-2">
                                        <StatusMark
                                            tone="idle"
                                            word="Deadline"
                                        />
                                        <span>
                                            {windowWords(
                                                route.acknowledgeWithinMinutes
                                            )}
                                        </span>
                                    </span>
                                ) : (
                                    <span className="text-muted-foreground">
                                        No deadline
                                    </span>
                                ),
                        },
                        {
                            id: 'digest',
                            header: 'Digest',
                            hideBelow: 'lg',
                            cell: (route) =>
                                route.digestWindowMinutes > 0
                                    ? windowWords(route.digestWindowMinutes)
                                    : 'Immediate',
                        },
                        {
                            id: 'enabled',
                            header: 'Enabled',
                            cell: (route) => <EnabledSwitch route={route} />,
                        },
                    ]}
                    onRowClick={(route) => {
                        onEdit(route.id)
                    }}
                    rowActions={(route) => [
                        {
                            label: 'Edit rule',
                            onSelect: () => {
                                onEdit(route.id)
                            },
                        },
                        {
                            label: 'Delete rule',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setRemoving(route)
                            },
                        },
                    ]}
                    rowActionsLabel={(route) => `Actions for ${route.name}`}
                    loading={query.isPending}
                    error={
                        query.isError && data === undefined ? (
                            <ReadError
                                what="the routing rules"
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No routing rule yet"
                            hint="A rule narrows where pages go: this scope, these events, these channels, with an acknowledgement deadline or a digest window if you want one."
                            action={
                                <Button variant="primary" onClick={onCreate}>
                                    Add rule
                                </Button>
                            }
                        />
                    }
                    maxHeight="none"
                />
            </Panel>

            {sheetOpen && data !== undefined ? (
                <RouteSheet
                    key={editing?.id ?? 'new-route'}
                    open
                    route={editing}
                    events={data.events}
                    policies={data.escalationPolicies}
                    onOpenChange={(open) => {
                        if (!open) onClose()
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => {
                    if (!open) setRemoving(null)
                }}
                title={`Delete rule ${removing?.name ?? ''}?`}
                consequence="Its projected alert rules are deleted with it, and the deadlines and queued digests it opened are removed. Alerts already sent cannot be recalled."
                confirmLabel="Delete rule"
                destructive
                pending={remove.pending}
                onConfirm={() =>
                    removing === null
                        ? undefined
                        : remove
                              .mutateAsync({ params: { id: removing.id } })
                              .then(() => {
                                  setRemoving(null)
                              })
                              .catch(() => {
                                  // The mutation toast already said what broke.
                              })
                }
            />
        </>
    )
}
