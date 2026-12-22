'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { FeatureFlag } from '@deployer/bff-contracts/modules/flags'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    PageFrame,
    PageHeader,
    Panel,
    Switch,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useDeleteFeatureFlag,
    useFeatureFlags,
    useToggleFeatureFlag,
} from '@/domains/flags/hooks'
import {
    buildScopeChoices,
    rolloutSummary,
    scopeLabel,
    valueSummary,
} from '@/domains/flags/model'
import { useTree } from '@/domains/tree/core/store'

import { SourceGate } from '../_components/source-gate'

import { FlagEvaluatePanel } from './_components/evaluate-panel'
import { FeatureFlagSheet } from './_components/feature-flag-sheet'
import { FlagAuditPanel } from './_components/flag-audit-panel'
import { FlagSchedulesPanel } from './_components/flag-schedules-panel'

export default function FeatureFlagsPage() {
    const query = useFeatureFlags()
    const tree = useTree()
    const toggle = useToggleFeatureFlag()
    const [sheet, setSheet] = useState<FeatureFlag | null | undefined>(
        undefined
    )
    const [doomed, setDoomed] = useState<FeatureFlag | null>(null)
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const remove = useDeleteFeatureFlag((flag) => {
        setDoomed(null)
        setSelectedId((current) => (current === flag.id ? null : current))
    })

    const flags = query.data?.items ?? []
    const choices = buildScopeChoices(tree.state)
    const selected = flags.find((flag) => flag.id === selectedId) ?? null
    // Flag configuration is platform-administrator only. A member who opens the
    // route sees the denial, not an outage, and is not offered a control that
    // would only answer 403.
    const denied =
        query.isError &&
        query.data === undefined &&
        isForbiddenError(query.error)

    const columns: DataTableColumn<FeatureFlag>[] = [
        {
            id: 'key',
            header: 'Flag',
            primary: true,
            cell: (flag) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-mono text-sm font-medium">
                        {flag.key}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {flag.name}
                    </span>
                </span>
            ),
        },
        {
            id: 'kind',
            header: 'Kind',
            hideBelow: 'md',
            cell: (flag) => <Badge>{flag.kind}</Badge>,
        },
        {
            id: 'scope',
            header: 'Scope',
            cell: (flag) => (
                <span className="text-sm">
                    {scopeLabel(flag.scopeKind, flag, choices)}
                </span>
            ),
        },
        {
            id: 'value',
            header: 'Value',
            hideBelow: 'lg',
            cell: (flag) => (
                <span className="text-muted-foreground font-mono text-xs">
                    {valueSummary(flag.kind, flag.value)}
                </span>
            ),
        },
        {
            id: 'rollout',
            header: 'Rollout',
            align: 'end',
            hideBelow: 'md',
            cell: (flag) => (
                <span className="text-muted-foreground text-sm">
                    {rolloutSummary(flag.rolloutPercentage)}
                </span>
            ),
        },
        {
            id: 'enabled',
            header: 'Enabled',
            cell: (flag) => (
                <Switch
                    checked={flag.enabled}
                    disabled={toggle.isPending}
                    onCheckedChange={(enabled) => {
                        toggle.mutate({ flag, enabled })
                    }}
                    aria-label={
                        flag.enabled
                            ? `Disable ${flag.key}`
                            : `Enable ${flag.key}`
                    }
                />
            ),
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Feature flags"
                description="Persisted flags with a typed value and a scope. Evaluation is server-side and deterministic: a refusal returns the caller's fallback, never an invented default."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {denied ? null : (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                New flag
                            </Button>
                        )}
                    </>
                }
            />

            <Panel
                title="Flags"
                description="A broader scope applies everywhere; a project, environment or service row overrides it. Disabling a row is a kill switch at that scope."
            >
                <SourceGate
                    what="the feature flags"
                    pending={query.isPending}
                    failed={
                        query.isError && query.data === undefined && !denied
                    }
                    denied={denied}
                    onRetry={() => {
                        void query.refetch()
                    }}
                >
                    <DataTable<FeatureFlag>
                        caption="Feature flags"
                        rows={flags}
                        getRowId={(flag) => flag.id}
                        columns={columns}
                        onRowClick={(flag) => {
                            setSelectedId(flag.id)
                        }}
                        empty={
                            <EmptyState
                                title="No feature flag yet"
                                hint="Create a platform flag, then add a project, environment or service override when a narrower scope needs a different value."
                                action={
                                    <Button
                                        variant="primary"
                                        onClick={() => {
                                            setSheet(null)
                                        }}
                                    >
                                        New flag
                                    </Button>
                                }
                            />
                        }
                        rowActions={(flag) => [
                            {
                                label: 'Edit',
                                onSelect: () => {
                                    setSheet(flag)
                                },
                            },
                            {
                                label: 'Audit',
                                onSelect: () => {
                                    setSelectedId(flag.id)
                                },
                            },
                            {
                                label: 'Delete',
                                tone: 'danger',
                                separatorBefore: true,
                                onSelect: () => {
                                    setDoomed(flag)
                                },
                            },
                        ]}
                        rowActionsLabel={(flag) => `Actions for ${flag.key}`}
                    />
                </SourceGate>
            </Panel>

            {denied || query.data === undefined ? null : (
                <FlagEvaluatePanel flags={flags} choices={choices} />
            )}

            {denied ? null : (
                <FlagAuditPanel
                    flagId={selected?.id ?? null}
                    flagKey={selected?.key ?? null}
                />
            )}

            {denied || query.data === undefined ? null : (
                <FlagSchedulesPanel flags={flags} />
            )}

            {selected !== null ? (
                <p className="text-muted-foreground text-xs">
                    Selected <span className="font-mono">{selected.key}</span> ·
                    last changed <Time value={selected.updatedAt} />
                </p>
            ) : null}

            {sheet !== undefined ? (
                <FeatureFlagSheet
                    key={sheet?.id ?? 'new'}
                    flag={sheet}
                    choices={choices}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Delete ${doomed?.key ?? 'feature flag'}?`}
                consequence="The flag stops being evaluated everywhere it applies. Its audit history is kept, but the row and its scoped value are gone."
                confirmLabel="Delete flag"
                destructive
                pending={remove.pending}
                onConfirm={() => {
                    if (doomed === null) return
                    remove.mutate({ flag: doomed })
                }}
            />
        </PageFrame>
    )
}
