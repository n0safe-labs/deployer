'use client'

import { useMemo, useState } from 'react'

import {
    useDrift,
    useRestoreRevision,
    useRevisions,
    useServiceIdentity,
} from '@/domains/service-config/hooks'
import {
    diffStats,
    lineDiff,
    type Revision,
    type ServiceIdentity,
} from '@/domains/service-config/model'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewBadge } from '@/mocks/preview-note'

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

import { DeployHookPanel } from './deploy-hook-panel'
import { DiffView, diffSummary } from './diff-view'
import { DriftTab } from './drift-tab'
import { ManifestTab } from './manifest-tab'

const VIEWS = ['revisions', 'manifest', 'drift'] as const
const HISTORY = {
    view: param.oneOf(VIEWS, 'revisions'),
    rev: param.string(),
}

export function HistoryView({ projectId, serviceId }: { projectId: string; serviceId: string }) {
    const { query, service, identity } = useServiceIdentity(serviceId)
    if (!service || !identity) {
        return query.isPending ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError what="this service" onRetry={() => void query.refetch()} />
        )
    }
    return <HistoryTabs serviceId={serviceId} serviceName={service.name} identity={identity} />
}

function HistoryTabs({
    serviceId,
    serviceName,
    identity,
}: {
    serviceId: string
    serviceName: string
    identity: ServiceIdentity
}) {
    const { state, set } = useUrlState(HISTORY)
    const drift = useDrift(serviceId, identity)
    const driftCount = drift.data?.length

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
                        label: driftCount ? `Drift (${String(driftCount)})` : 'Drift',
                    },
                ]}
            />

            {state.view === 'revisions' ? (
                <RevisionsTab
                    serviceId={serviceId}
                    identity={identity}
                    selectedId={state.rev}
                    onSelect={(rev) => {
                        set({ rev })
                    }}
                />
            ) : null}
            {state.view === 'manifest' ? (
                <ManifestTab serviceId={serviceId} serviceName={serviceName} identity={identity} />
            ) : null}
            {state.view === 'drift' ? <DriftTab serviceId={serviceId} identity={identity} /> : null}

            <DeployHookPanel serviceId={serviceId} identity={identity} />
        </>
    )
}

// ── revisions ────────────────────────────────────────────────────────────────

function RevisionsTab({
    serviceId,
    identity,
    selectedId,
    onSelect,
}: {
    serviceId: string
    identity: ServiceIdentity
    /** Empty: show the newest on a wide screen and the list on a phone. */
    selectedId: string
    onSelect: (id: string) => void
}) {
    const revisions = useRevisions(serviceId, identity)
    const restore = useRestoreRevision(serviceId, identity)
    const [restoring, setRestoring] = useState<Revision | null>(null)
    const [full, setFull] = useState(false)
    const list = useMemo(() => revisions.data ?? [], [revisions.data])

    const index = selectedId === '' ? 0 : list.findIndex((revision) => revision.id === selectedId)
    const selected = index >= 0 ? list[index] : undefined
    const previous = index >= 0 ? list[index + 1] : undefined
    const diff = useMemo(
        () => (selected ? lineDiff(previous?.manifest ?? '', selected.manifest) : []),
        [selected, previous]
    )

    if (!revisions.data) {
        return revisions.isPending ? (
            <SkeletonCard lines={8} />
        ) : (
            <ReadError what="the revisions" onRetry={() => void revisions.refetch()} />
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

    const stats = diffStats(diff)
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
                    <Panel title="Revisions" meta={String(list.length)} actions={<PreviewBadge />}>
                        <ol className="divide-border divide-y">
                            {list.map((revision, position) => {
                                const active = position === index
                                return (
                                    <li key={revision.id}>
                                        <button
                                            type="button"
                                            aria-current={active ? 'true' : undefined}
                                            onClick={() => {
                                                onSelect(revision.id)
                                            }}
                                            className="hover:bg-muted aria-[current=true]:bg-muted flex w-full flex-col gap-1 px-4 py-3 text-left"
                                        >
                                            <span className="flex items-center gap-2">
                                                <span className="font-mono text-sm">{revision.id}</span>
                                                {position === 0 ? <Badge>Current</Badge> : null}
                                            </span>
                                            <span className="text-sm">{revision.summary}</span>
                                            <span className="text-muted-foreground text-xs">
                                                {revision.author} · <Time value={revision.at} />
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ol>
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
                                    {selected.author} · <Time value={selected.at} mode="absolute" />
                                    {isHead ? ' · This is the current revision' : ''}
                                </p>
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <h3 className="text-sm font-medium">
                                        {previous
                                            ? `Changes since ${previous.id}`
                                            : 'First revision: everything is new'}
                                        <span className="text-muted-foreground font-normal">
                                            {' '}
                                            · {diffSummary(diff)}
                                        </span>
                                    </h3>
                                    <Switch
                                        label="Show unchanged lines"
                                        checked={full}
                                        onCheckedChange={setFull}
                                    />
                                </div>
                                {stats.added + stats.removed === 0 ? (
                                    <p className="text-muted-foreground text-sm">
                                        This revision did not change the manifest.
                                    </p>
                                ) : (
                                    <DiffView
                                        lines={diff}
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
                onConfirm={() => (restoring ? restore.mutateAsync(restoring.id) : undefined)}
            />
        </>
    )
}
