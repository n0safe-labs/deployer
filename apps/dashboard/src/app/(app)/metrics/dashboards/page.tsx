'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    ObservabilityDashboard,
    ObservabilityDashboardUpdate,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    EmptyState,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Section,
    Skeleton,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useDeleteDashboard,
    useMetricCatalog,
    useObservabilityDashboards,
    useUpdateDashboard,
} from '@/domains/platform-metrics/hooks'
import { readErrorFacts } from '@/domains/platform-metrics/model'
import { RANGE_PRESETS } from '@/domains/platform-metrics/models/observability.model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Metrics, MetricsTraces } from '@/routes'

import { CreateDashboardSheet } from './_components/create-dashboard-sheet'
import { DashboardEditor } from './_components/dashboard-editor'
import { DashboardPanelView } from './_components/dashboard-panels'

const DASHBOARDS = { dashboard: param.string() }

function rangeLabel(seconds: number): string {
    const preset = RANGE_PRESETS.find((entry) => entry.seconds === seconds)
    return preset?.label ?? `Last ${String(Math.round(seconds / 60))} minutes`
}

/**
 * Saved metric views.
 *
 * The list, the editor and the preview are three views of one fact: the row in
 * `observability_dashboards` plus its panel set. The preview deliberately reads
 * the SAVED row, so editing a form never writes queries per keystroke.
 */
export default function DashboardsPage() {
    const { state, set } = useUrlState(DASHBOARDS)
    const list = useObservabilityDashboards()
    const catalog = useMetricCatalog()
    const update = useUpdateDashboard()
    const remove = useDeleteDashboard()

    const [createOpen, setCreateOpen] = useState(false)
    const [deleteTarget, setDeleteTarget] =
        useState<ObservabilityDashboard | null>(null)
    const [anchor, setAnchor] = useState(() => Date.now())

    const dashboards = list.data ?? []
    const selected =
        dashboards.find((dashboard) => dashboard.id === state.dashboard) ?? null

    const refresh = () => {
        setAnchor(Date.now())
        void list.refetch()
        void catalog.refetch()
    }

    return (
        <PageFrame>
            <PageHeader
                title="Dashboards"
                description="Saved metric views: a named window and the panel queries an operator wants to keep."
                meta={
                    list.data === undefined ? null : (
                        <span className="text-muted-foreground text-sm">
                            {String(dashboards.length)} saved
                        </span>
                    )
                }
                actions={
                    <>
                        <Button asChild variant="quiet">
                            <AppLink href={Metrics()}>Metrics</AppLink>
                        </Button>
                        <Button asChild variant="quiet">
                            <AppLink href={MetricsTraces()}>Traces</AppLink>
                        </Button>
                        <Button
                            variant="quiet"
                            onClick={refresh}
                            loading={list.isFetching || catalog.isFetching}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setCreateOpen(true)
                            }}
                        >
                            <Plus aria-hidden />
                            New dashboard
                        </Button>
                    </>
                }
            />

            {catalog.isError && isForbiddenError(catalog.error) ? (
                <InlineAlert
                    tone="warn"
                    title="You may not read the metric catalog"
                >
                    Panels cannot pick a metric until your role holds
                    analytics:read. The saved dashboards below are unaffected.
                </InlineAlert>
            ) : catalog.isError ? (
                <InlineAlert tone="warn" title="Metric catalog unavailable">
                    Panels cannot pick a metric until the catalog is readable.
                    The saved dashboards below are unaffected.
                </InlineAlert>
            ) : null}

            {list.isError && isForbiddenError(list.error) ? (
                <EmptyState
                    title="You may not read dashboards"
                    hint="The server refused this read. Saved metric views require the analytics:read capability; retrying will not change it."
                />
            ) : list.isError ? (
                <ReadError
                    what="the saved dashboards"
                    onRetry={() => {
                        void list.refetch()
                    }}
                    {...readErrorFacts(list.error)}
                />
            ) : list.data === undefined ? (
                <Skeleton className="h-64 w-full" />
            ) : dashboards.length === 0 ? (
                <Panel title="Saved dashboards" padded>
                    <EmptyState
                        title="No saved dashboard yet"
                        hint="A dashboard is a saved view of the stored metric history. Create one, then add panels for the metrics you keep checking."
                        action={
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setCreateOpen(true)
                                }}
                            >
                                New dashboard
                            </Button>
                        }
                    />
                </Panel>
            ) : (
                <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
                    <Panel title="Saved" meta={String(dashboards.length)}>
                        <ul className="divide-border divide-y">
                            {dashboards.map((dashboard) => (
                                <li
                                    key={dashboard.id}
                                    className="flex items-start justify-between gap-2 px-4 py-3"
                                >
                                    <button
                                        type="button"
                                        aria-current={
                                            dashboard.id === state.dashboard
                                                ? 'true'
                                                : undefined
                                        }
                                        onClick={() => {
                                            set({ dashboard: dashboard.id })
                                        }}
                                        className="min-w-0 text-left"
                                    >
                                        <span className="flex min-w-0 items-center gap-2">
                                            <span className="truncate font-medium">
                                                {dashboard.name}
                                            </span>
                                            {dashboard.isDefault ? (
                                                <Badge>Default</Badge>
                                            ) : null}
                                        </span>
                                        <span className="text-muted-foreground block text-xs">
                                            {String(dashboard.panels.length)}{' '}
                                            panel
                                            {dashboard.panels.length === 1
                                                ? ''
                                                : 's'}{' '}
                                            ·{' '}
                                            {rangeLabel(
                                                dashboard.timeRangeSeconds
                                            )}
                                        </span>
                                    </button>
                                    {dashboard.isDefault ? null : (
                                        <Button
                                            variant="quiet"
                                            size="sm"
                                            loading={update.pending}
                                            onClick={() => {
                                                update.mutate({
                                                    params: {
                                                        id: dashboard.id,
                                                    },
                                                    body: {
                                                        isDefault: true,
                                                    },
                                                })
                                            }}
                                        >
                                            Set default
                                        </Button>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </Panel>

                    <div className="space-y-4">
                        {selected === null ? (
                            <Panel title="Dashboard" padded>
                                <EmptyState
                                    title="Select a dashboard"
                                    hint="Choose one on the left to edit its window and panels, or create a new one."
                                />
                            </Panel>
                        ) : (
                            <>
                                <DashboardEditor
                                    key={`${selected.id}:${selected.updatedAt}`}
                                    dashboard={selected}
                                    metrics={catalog.data?.metrics ?? []}
                                    services={catalog.data?.services ?? []}
                                    pending={update.pending}
                                    onSave={(
                                        body: ObservabilityDashboardUpdate
                                    ) => {
                                        update.mutate({
                                            params: { id: selected.id },
                                            body,
                                        })
                                    }}
                                    onDelete={() => {
                                        setDeleteTarget(selected)
                                    }}
                                />

                                <Section
                                    title="Preview"
                                    description="The saved panels, queried over this dashboard's window. Save an edit to refresh the preview."
                                >
                                    {selected.panels.length === 0 ? (
                                        <Panel padded>
                                            <EmptyState
                                                title="This dashboard has no panels"
                                                hint="Add a panel above and save; the preview reads the saved set."
                                            />
                                        </Panel>
                                    ) : (
                                        <div className="space-y-4">
                                            {selected.panels.map((panel) => (
                                                <DashboardPanelView
                                                    key={panel.id}
                                                    dashboard={selected}
                                                    panel={panel}
                                                    anchor={anchor}
                                                />
                                            ))}
                                        </div>
                                    )}
                                </Section>
                            </>
                        )}
                    </div>
                </div>
            )}

            <CreateDashboardSheet
                open={createOpen}
                onOpenChange={setCreateOpen}
                onCreated={(dashboard) => {
                    set({ dashboard: dashboard.id })
                }}
            />

            {deleteTarget === null ? null : (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => {
                        if (!open) setDeleteTarget(null)
                    }}
                    title={`Delete dashboard ${deleteTarget.name}?`}
                    consequence={`“${deleteTarget.name}” and its ${String(deleteTarget.panels.length)} panel${deleteTarget.panels.length === 1 ? '' : 's'} are removed. The metrics they read are not touched.`}
                    confirmLabel="Delete dashboard"
                    confirmPhrase={deleteTarget.name}
                    pending={remove.pending}
                    onConfirm={async () => {
                        await remove.mutateAsync({
                            params: { id: deleteTarget.id },
                        })
                        if (state.dashboard === deleteTarget.id) {
                            set({ dashboard: '' })
                        }
                        setDeleteTarget(null)
                    }}
                />
            )}
        </PageFrame>
    )
}
