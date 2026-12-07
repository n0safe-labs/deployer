'use client'

import { useMemo, useState } from 'react'

import {
    Badge,
    Button,
    ConfirmDialog,
    EmptyState,
    MonoId,
    Panel,
    ReadError,
    SegmentedControl,
    SkeletonCard,
    SplitPane,
    Switch,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDrift,
    useRestoreRevision,
    useRevisionDiff,
    useRevisions,
    useServiceIdentity,
} from '@/domains/service-config/hooks'
import {
    diffStats,
    revisionDiffLines,
    type Revision,
} from '@/domains/service-config/model'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { DeployHookPanel } from './deploy-hook-panel'
import { DiffView, diffSummary } from './diff-view'
import { DriftTab } from './drift-tab'
import { ManifestTab } from './manifest-tab'

const VIEWS = ['revisions', 'manifest', 'drift'] as const
const HISTORY = {
    view: param.oneOf(VIEWS, 'revisions'),
    rev: param.string(),
}

export function HistoryView({ serviceId }: { serviceId: string }) {
    const { query, service } = useServiceIdentity(serviceId)
    if (!service) {
        return query.isPending ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError
                what="this service"
                onRetry={() => void query.refetch()}
            />
        )
    }
    return <HistoryTabs serviceId={serviceId} serviceName={service.name} />
}

function HistoryTabs({
    serviceId,
    serviceName,
}: {
    serviceId: string
    serviceName: string
}) {
    const { state, set } = useUrlState(HISTORY)
    const drift = useDrift(serviceId)
    const driftCount = drift.data?.items.length

    return (
        <>
            <SegmentedControl
                aria-label="History view"
                value={state.view}
                onValueChange={(next) => {
                    set({ view: next as (typeof VIEWS)[number], rev: '' })
                }}
                options={[
                    { value: 'revisions', label: 'Revisions' },
                    { value: 'manifest', label: 'Manifest' },
                    {
                        value: 'drift',
                        label: driftCount
                            ? `Drift (${String(driftCount)})`
                            : 'Drift',
                    },
                ]}
            />

            {state.view === 'revisions' ? (
                <RevisionsTab
                    serviceId={serviceId}
                    selectedId={state.rev}
                    onSelect={(rev) => {
                        set({ rev })
                    }}
                />
            ) : null}
            {state.view === 'manifest' ? (
                <ManifestTab serviceId={serviceId} serviceName={serviceName} />
            ) : null}
            {state.view === 'drift' ? <DriftTab serviceId={serviceId} /> : null}

            <DeployHookPanel serviceId={serviceId} />
        </>
    )
}

// ── revisions ────────────────────────────────────────────────────────────────

function RevisionsTab({
    serviceId,
    selectedId,
    onSelect,
}: {
    serviceId: string
    /** Empty: show the newest on a wide screen and the list on a phone. */
    selectedId: string
    onSelect: (id: string) => void
}) {
    const revisions = useRevisions(serviceId)
    const restore = useRestoreRevision(serviceId)
    const [restoring, setRestoring] = useState<Revision | null>(null)
    const [full, setFull] = useState(false)
    const list = revisions.data?.revisions ?? []

    const index =
        selectedId === ''
            ? 0
            : list.findIndex((revision) => revision.id === selectedId)
    const selected = index >= 0 ? list[index] : undefined
    const diff = useRevisionDiff(serviceId, selected?.id ?? null)
    const changes = useMemo(() => diff.data?.changes ?? [], [diff.data])
    const lines = useMemo(() => revisionDiffLines(changes), [changes])

    if (!revisions.data) {
        return revisions.isPending ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError
                what="the revisions"
                onRetry={() => void revisions.refetch()}
            />
        )
    }

    if (list.length === 0) {
        return (
            <EmptyState
                title="No revisions yet"
                hint="Every save of the Build or Runtime settings records a revision here."
            />
        )
    }

    const stats = diffStats(lines)
    const isHead = index === 0

    return (
        <>
            <SplitPane
                listWidth={380}
                detailOpen={selectedId !== ''}
                onBack={() => {
                    onSelect('')
                }}
                backLabel="Back to revisions"
                list={
                    <Panel title="Revisions" meta={String(list.length)}>
                        <ol className="divide-border divide-y">
                            {list.map((revision, position) => {
                                const active = position === index
                                return (
                                    <li key={revision.id}>
                                        <button
                                            type="button"
                                            aria-current={
                                                active ? 'true' : undefined
                                            }
                                            onClick={() => {
                                                onSelect(revision.id)
                                            }}
                                            className="hover:bg-muted aria-[current=true]:bg-muted flex w-full flex-col gap-1 px-4 py-3 text-left"
                                        >
                                            <span className="flex items-center gap-2">
                                                <span className="text-sm font-medium">
                                                    {revision.summary}
                                                </span>
                                                {position === 0 ? (
                                                    <Badge>Current</Badge>
                                                ) : null}
                                            </span>
                                            <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                                                <span
                                                    className="truncate font-mono"
                                                    title={revision.id}
                                                >
                                                    {revision.id.slice(0, 8)}
                                                </span>
                                                <span aria-hidden>·</span>
                                                <Time value={revision.at} />
                                                <span aria-hidden>·</span>
                                                <span className="truncate">
                                                    {revision.author ??
                                                        'System'}
                                                </span>
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ol>
                        <p className="text-muted-foreground border-border border-t px-4 py-3 text-sm">
                            Showing the newest {list.length} revisions. Older
                            revisions stay in the ledger but are not loaded
                            here.
                        </p>
                    </Panel>
                }
                detail={
                    selected ? (
                        <Panel
                            title={selected.summary}
                            meta={<MonoId value={selected.id} />}
                            actions={
                                <Button
                                    size="sm"
                                    disabled={isHead}
                                    onClick={() => {
                                        setRestoring(selected)
                                    }}
                                >
                                    Restore this revision
                                </Button>
                            }
                            padded
                        >
                            <div className="space-y-4">
                                <p className="text-muted-foreground text-sm">
                                    {selected.author ?? 'System'} ·{' '}
                                    <Time value={selected.at} mode="absolute" />
                                    {isHead
                                        ? ' · This is the current revision'
                                        : ''}
                                </p>
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <h3 className="text-sm font-medium">
                                        {diff.data?.from
                                            ? `Changes since ${diff.data.from}`
                                            : 'First revision'}
                                        <span className="text-muted-foreground font-normal">
                                            {' '}
                                            · {diffSummary(lines)}
                                        </span>
                                    </h3>
                                    <Switch
                                        label="Show unchanged lines"
                                        checked={full}
                                        onCheckedChange={setFull}
                                    />
                                </div>
                                {diff.isPending ? (
                                    <SkeletonCard lines={4} />
                                ) : diff.isError ? (
                                    <ReadError
                                        what="the changes in this revision"
                                        onRetry={() => void diff.refetch()}
                                    />
                                ) : stats.added + stats.removed === 0 ? (
                                    <p className="text-muted-foreground text-sm">
                                        {diff.data.from === null
                                            ? 'This is the first revision; there is no earlier state to compare.'
                                            : 'This revision did not change the configuration.'}
                                    </p>
                                ) : (
                                    <DiffView
                                        lines={lines}
                                        label={`Changes in revision ${selected.id}`}
                                        full={full}
                                    />
                                )}
                            </div>
                        </Panel>
                    ) : null
                }
            />

            <ConfirmDialog
                open={restoring !== null}
                onOpenChange={(open) => {
                    if (!open) setRestoring(null)
                }}
                title={`Restore revision ${restoring?.id ?? ''}?`}
                consequence="The Build and Runtime settings return to how they were in this revision, and a new revision is recorded. Running instances change on the next rollout."
                confirmLabel="Restore this revision"
                pending={restore.pending}
                onConfirm={() =>
                    restoring ? restore.mutateAsync(restoring.id) : undefined
                }
            />
        </>
    )
}
