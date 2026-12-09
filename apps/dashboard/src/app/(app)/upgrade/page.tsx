'use client'

import { Play, RefreshCw, Rocket, Undo2 } from 'lucide-react'
import { useState } from 'react'

import type {
    UpgradeChannel,
    UpgradePlan,
    UpgradeStep,
} from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    EmptyState,
    InlineAlert,
    KeyValueList,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import {
    useApplyUpgrade,
    useBeginUpgrade,
    usePlanUpgrade,
    useRollbackUpgrade,
    useUpgradeStatus,
    useUpgradeUpdates,
} from '@/domains/upgrade/hooks'
import {
    actionLabel,
    completedSteps,
    confirmationFor,
    isUpgradeForbidden,
    isUpgradeOperator,
    plannedRunHasNoPlan,
    statusVersionLabel,
    stepProgress,
    updateSourceLabel,
    upgradeActions,
    upgradeStatusMark,
    type UpgradeIntent,
} from '@/domains/upgrade/model'
import { useSession } from '@/lib/auth'

/**
 * Platform upgrade.
 *
 * ── WHAT THIS PAGE CAN AND CANNOT DO ───────────────────────────────────────
 * The orchestrator owns the journal and the coordinator. The console can record a
 * plan, begin it and then apply the operation the coordinator issued. It cannot
 * resolve a release, verify a backup, pull images or replace the orchestrator:
 * `deployer upgrade` (the CLI/release path) owns those steps. Apply therefore
 * refuses unless the orchestrator already runs the target release and every
 * planned image is present.
 *
 * The orchestrator exposes no upgrade stream, no channel list and no changelog.
 * Status is read on demand and reread every five seconds only while a run is in
 * flight; the page says "not exposed" rather than inventing either.
 */
export default function UpgradePage() {
    const { data: session } = useSession()
    const operator = isUpgradeOperator(session?.user.role)
    // A non-operator may ask the server once; the answer is then shown as a real denial
    // instead of refetching a disabled query that never leaves the client.
    const [permissionChecked, setPermissionChecked] = useState(false)
    const canRead = operator || permissionChecked
    const statusQuery = useUpgradeStatus(canRead)
    const updatesQuery = useUpgradeUpdates(canRead)
    const status = statusQuery.data ?? null
    const updates = updatesQuery.data ?? null
    const [plan, setPlan] = useState<UpgradePlan | null>(null)
    const [pending, setPending] = useState<UpgradeIntent | null>(null)
    const [channel, setChannel] = useState<UpgradeChannel>('stable')
    const channelState =
        updates?.channels.find((entry) => entry.channel === channel) ?? null

    const planMutation = usePlanUpgrade()
    const beginMutation = useBeginUpgrade()
    const applyMutation = useApplyUpgrade()
    const rollbackMutation = useRollbackUpgrade()
    const mutationPending =
        planMutation.pending ||
        beginMutation.pending ||
        applyMutation.pending ||
        rollbackMutation.pending

    const statusDenied =
        statusQuery.isError && isUpgradeForbidden(statusQuery.error)
    const updatesDenied =
        updatesQuery.isError && isUpgradeForbidden(updatesQuery.error)
    const actions = operator ? upgradeActions(plan, status) : []
    const confirmation = pending === null ? null : confirmationFor(pending)
    const progress = status === null ? null : stepProgress(status.steps)
    const mark = status === null ? null : upgradeStatusMark(status.status)
    const planAction = actions.find((action) => action.kind === 'plan')

    async function runPending() {
        if (pending === null) return
        if (pending.kind === 'plan') {
            const created = await planMutation.mutateAsync()
            setPlan(created)
        } else if (pending.kind === 'begin') {
            await beginMutation.mutateAsync(pending.planId)
        } else if (pending.kind === 'apply') {
            await applyMutation.mutateAsync(pending.operationId)
        } else {
            await rollbackMutation.mutateAsync(pending.operationId)
        }
        setPending(null)
    }

    return (
        <PageFrame>
            <PageHeader
                title="Upgrade"
                description="The orchestrator’s upgrade journal: plan, begin and apply the operation it issued, or roll a failed run back. Release resolution, image pulls and the orchestrator replacement stay with the release/CLI path."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                void statusQuery.refetch()
                            }}
                            loading={statusQuery.isFetching}
                            disabled={!operator}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {planAction ? (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setPending(planAction)
                                }}
                                disabled={mutationPending}
                            >
                                <Rocket aria-hidden />
                                {actionLabel(planAction)}
                            </Button>
                        ) : null}
                    </>
                }
            />

            {!operator && !statusDenied && !updatesDenied ? (
                <InlineAlert
                    tone="warn"
                    title="Platform administration only"
                    action={
                        <Button
                            variant="secondary"
                            loading={statusQuery.isFetching}
                            onClick={() => {
                                setPermissionChecked(true)
                            }}
                        >
                            Check with the server
                        </Button>
                    }
                >
                    The upgrade surface requires a platform admin or operator
                    role. This account’s role says otherwise; checking with the
                    server shows its answer rather than assuming one.
                </InlineAlert>
            ) : null}

            {statusDenied || updatesDenied ? (
                <InlineAlert tone="danger" title="The server refused this read">
                    The upgrade journal requires platform administration. The
                    server answered 403 for this account, so no status or update
                    data is shown and every mutation would be refused too. Ask
                    an administrator for the role if you need this page.
                </InlineAlert>
            ) : null}

            {canRead &&
            !statusDenied &&
            statusQuery.isError &&
            status === null ? (
                <ReadError
                    what="the platform upgrade status"
                    onRetry={() => {
                        void statusQuery.refetch()
                    }}
                />
            ) : null}

            {canRead && status === null && statusQuery.isPending ? (
                <Panel title="Current run" padded>
                    <p className="text-muted-foreground text-sm">
                        Reading the orchestrator’s upgrade journal…
                    </p>
                </Panel>
            ) : null}

            {status !== null && mark !== null ? (
                <>
                    {plannedRunHasNoPlan(status) && plan === null ? (
                        <InlineAlert
                            tone="warn"
                            title="A planned run has no plan id"
                        >
                            The status names a planned run but exposes no plan
                            id, so this console cannot begin it. Run{' '}
                            <code>deployer upgrade</code> from the CLI, or plan
                            again to record a new plan this session can begin.
                        </InlineAlert>
                    ) : null}
                    <Panel
                        title="Current run"
                        meta={<StatusMark tone={mark.tone} word={mark.word} />}
                        description="The coordinator’s latest journal row. A status read names the latest run; the plan id and image map are only in the plan response."
                        padded
                    >
                        <KeyValueList
                            items={[
                                {
                                    label: 'State',
                                    value: (
                                        <StatusMark
                                            tone={mark.tone}
                                            word={mark.word}
                                        />
                                    ),
                                },
                                {
                                    label: statusVersionLabel(status),
                                    value:
                                        status.currentVersion ?? 'Not reported',
                                },
                                {
                                    label: 'Target version',
                                    value:
                                        status.targetVersion ??
                                        'No target recorded',
                                },
                                {
                                    label: 'Operation',
                                    value: status.operationId,
                                    mono: true,
                                },
                                {
                                    label: 'Detail',
                                    value: status.detail ?? 'No detail',
                                },
                                {
                                    label: 'Read at',
                                    value: <Time value={status.generatedAt} />,
                                },
                            ]}
                        />

                        {progress === null ? null : (
                            <div className="mt-4 space-y-1.5">
                                <ProgressBar
                                    value={progress}
                                    label="Upgrade steps completed"
                                    tone={
                                        status.status === 'succeeded'
                                            ? 'live'
                                            : 'motion'
                                    }
                                    showValue
                                />
                                <p className="text-muted-foreground text-xs">
                                    {String(completedSteps(status.steps))} of{' '}
                                    {String(status.steps.length)} steps done.
                                    Failed and rolled-back runs have no stage
                                    history, so no percentage is drawn for them.
                                </p>
                            </div>
                        )}

                        {operator && actions.length > 0 ? (
                            <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
                                {actions.map((action) => (
                                    <Button
                                        key={actionKey(action)}
                                        variant={
                                            action.kind === 'apply'
                                                ? 'primary'
                                                : action.kind === 'rollback'
                                                  ? 'danger'
                                                  : 'secondary'
                                        }
                                        onClick={() => {
                                            setPending(action)
                                        }}
                                        disabled={mutationPending}
                                    >
                                        {iconFor(action)}
                                        {actionLabel(action)}
                                    </Button>
                                ))}
                            </div>
                        ) : null}
                    </Panel>

                    {status.status === 'failed' ? (
                        <InlineAlert tone="danger" title="The run failed">
                            {status.detail ??
                                'The orchestrator recorded no detail for this failure.'}
                        </InlineAlert>
                    ) : null}

                    {status.status === 'rolled_back' ? (
                        <InlineAlert
                            tone="warn"
                            title="The run was rolled back"
                        >
                            {status.detail ??
                                'The orchestrator marked the run rolled back but recorded no detail.'}{' '}
                            Images are not restored by the journal; the release
                            or CLI path owns that.
                        </InlineAlert>
                    ) : null}

                    {status.warnings.length > 0 ? (
                        <InlineAlert
                            tone={
                                status.status === 'failed'
                                    ? 'danger'
                                    : status.status === 'rolled_back'
                                      ? 'warn'
                                      : 'info'
                            }
                            title="What this state does and does not say"
                        >
                            <ul className="list-disc space-y-1 pl-4">
                                {status.warnings.map((warning) => (
                                    <li key={warning}>{warning}</li>
                                ))}
                            </ul>
                        </InlineAlert>
                    ) : null}

                    <Panel
                        title="Ordered steps"
                        description="The canonical order from the coordinator’s status enum. A failed or rolled-back run replaces its stage with the terminal status, so those steps are shown as unknown rather than guessed."
                        padded
                    >
                        <StepList steps={status.steps} />
                    </Panel>
                </>
            ) : null}

            <Panel
                title="Latest plan"
                meta={plan?.planId}
                description="A plan is read once when it is created. The status read does not expose a plan lookup, so a reload cannot recover this plan id or its image map; plan again to inspect one."
                padded
            >
                {plan === null ? (
                    <EmptyState
                        title="No plan in this session"
                        hint="The current run may name a target version and operation id, but not the plan id or images. Create a plan to see what the orchestrator resolved."
                        action={
                            operator && planAction ? (
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setPending(planAction)
                                    }}
                                    disabled={mutationPending}
                                >
                                    <Rocket aria-hidden />
                                    {actionLabel(planAction)}
                                </Button>
                            ) : undefined
                        }
                    />
                ) : (
                    <div className="space-y-4">
                        <KeyValueList
                            items={[
                                {
                                    label: 'Plan',
                                    value: plan.planId,
                                    mono: true,
                                },
                                {
                                    label: 'Current version',
                                    value:
                                        plan.currentVersion ?? 'Not reported',
                                },
                                {
                                    label: 'Target version',
                                    value: plan.targetVersion,
                                },
                                {
                                    label: 'Image source',
                                    value: plan.imageSource,
                                },
                                {
                                    label: 'Created at',
                                    value: <Time value={plan.generatedAt} />,
                                },
                            ]}
                        />

                        {plan.images.length === 0 ? (
                            <InlineAlert
                                tone="warn"
                                title="No image map in this plan"
                            >
                                The orchestrator resolved no images for this
                                plan. Apply will not check image presence; it
                                still requires the running release to match the
                                target.
                            </InlineAlert>
                        ) : (
                            <div className="space-y-2">
                                <h3 className="font-medium">Target images</h3>
                                <ul className="divide-border divide-y rounded-lg border">
                                    {plan.images.map((image) => (
                                        <li
                                            key={image.key}
                                            className="grid gap-1 px-3 py-2 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-3"
                                        >
                                            <span className="text-muted-foreground">
                                                {image.key}
                                            </span>
                                            <span className="font-mono text-xs break-all">
                                                {image.ref}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {plan.warnings.length > 0 ? (
                            <InlineAlert tone="info" title="Before you begin">
                                <ul className="list-disc space-y-1 pl-4">
                                    {plan.warnings.map((warning) => (
                                        <li key={warning}>{warning}</li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : null}

                        <StepList steps={plan.steps} />
                    </div>
                )}
            </Panel>

            <Panel
                title="Updates and changelog"
                meta={
                    updates === null ? null : (
                        <StatusMark
                            tone={
                                channelState?.updateAvailable
                                    ? 'motion'
                                    : channelState?.latest === null
                                      ? 'idle'
                                      : 'live'
                            }
                            word={
                                channelState === null
                                    ? 'Unknown'
                                    : channelState.latest === null
                                      ? 'No source'
                                      : channelState.updateAvailable
                                        ? 'Update available'
                                        : 'Up to date'
                            }
                        />
                    )
                }
                description="Read from the release channel documents the deployment publishes. This is an advisory: the CLI verifies the signed manifest and every image digest before it changes anything."
                padded
            >
                {!operator ? (
                    <p className="text-muted-foreground text-sm">
                        The update check is part of the platform-operations
                        surface. The BFF refuses it for any other role.
                    </p>
                ) : null}

                {canRead &&
                !updatesDenied &&
                updatesQuery.isError &&
                updates === null ? (
                    <ReadError
                        what="the release channels"
                        onRetry={() => {
                            void updatesQuery.refetch()
                        }}
                    />
                ) : null}

                {canRead && updates === null && updatesQuery.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the release channel documents…
                    </p>
                ) : null}

                {updates !== null ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            {(
                                [
                                    { channel: 'stable', label: 'Stable' },
                                    { channel: 'beta', label: 'Beta' },
                                ] as const
                            ).map((entry) => (
                                <Button
                                    key={entry.channel}
                                    size="sm"
                                    variant={
                                        entry.channel === channel
                                            ? 'primary'
                                            : 'secondary'
                                    }
                                    onClick={() => {
                                        setChannel(entry.channel)
                                    }}
                                >
                                    {entry.label}
                                </Button>
                            ))}
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                    void updatesQuery.refetch()
                                }}
                                loading={updatesQuery.isFetching}
                            >
                                <RefreshCw aria-hidden />
                                Check now
                            </Button>
                        </div>

                        <KeyValueList
                            items={[
                                {
                                    label: 'Running version',
                                    value:
                                        updates.currentVersion ??
                                        'Not reported',
                                },
                                { label: 'Channel', value: channel },
                                {
                                    label: 'Newest',
                                    value:
                                        channelState?.latest?.version ??
                                        'No release document',
                                },
                                {
                                    label: 'Checked at',
                                    value: <Time value={updates.checkedAt} />,
                                },
                                {
                                    label: 'Source',
                                    value:
                                        updates.sourceUrls.length > 1
                                            ? `${updateSourceLabel(updates.source)} (${String(updates.sourceUrls.length)} documents)`
                                            : updateSourceLabel(updates.source),
                                },
                            ]}
                        />

                        {channelState?.latest === null ? (
                            <InlineAlert
                                tone="warn"
                                title={`No ${channel} release to show`}
                            >
                                {channelState.detail ??
                                    `No ${channel} release document is configured.`}
                            </InlineAlert>
                        ) : channelState?.updateAvailable ? (
                            <InlineAlert
                                tone="info"
                                title={`${channelState.latest.version} is available`}
                            >
                                You are running{' '}
                                {updates.currentVersion ?? 'an unknown version'}
                                . Run <code>deployer upgrade --check</code> to
                                resolve and verify the release, then{' '}
                                <code>deployer upgrade</code> to apply it. This
                                console does not pull images or replace the
                                orchestrator.
                            </InlineAlert>
                        ) : (
                            <InlineAlert
                                tone="info"
                                title="Up to date on this channel"
                            >
                                The newest {channel} release is{' '}
                                {channelState?.latest?.version ??
                                    'not recorded'}
                                ; the running version is{' '}
                                {updates.currentVersion ?? 'not reported'}.
                            </InlineAlert>
                        )}

                        <div className="space-y-2">
                            <h3 className="font-medium">Changelog</h3>
                            {channelState === null ||
                            channelState.changelog.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No newer release with notes on this channel.
                                </p>
                            ) : (
                                <ol className="divide-border divide-y rounded-lg border">
                                    {channelState.changelog.map((release) => (
                                        <li
                                            key={release.version}
                                            className="space-y-1 px-3 py-3"
                                        >
                                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                                                <span className="font-medium">
                                                    {release.version}
                                                </span>
                                                <span className="text-muted-foreground text-xs">
                                                    {release.publishedAt ===
                                                    null ? (
                                                        'Publish date not recorded'
                                                    ) : (
                                                        <Time
                                                            value={
                                                                release.publishedAt
                                                            }
                                                        />
                                                    )}
                                                </span>
                                            </div>
                                            {release.notes.length === 0 ? (
                                                <p className="text-muted-foreground text-sm">
                                                    The release document carries
                                                    no notes for this version.
                                                </p>
                                            ) : (
                                                <ul className="list-disc space-y-1 pl-4 text-sm">
                                                    {release.notes.map(
                                                        (note) => (
                                                            <li key={note}>
                                                                {note}
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            )}
                                        </li>
                                    ))}
                                </ol>
                            )}
                        </div>

                        {updates.warnings.length > 0 ? (
                            <InlineAlert
                                tone="info"
                                title="What this check does and does not say"
                            >
                                <ul className="list-disc space-y-1 pl-4">
                                    {updates.warnings.map((warning) => (
                                        <li key={warning}>{warning}</li>
                                    ))}
                                </ul>
                            </InlineAlert>
                        ) : null}
                    </div>
                ) : null}
            </Panel>

            <ConfirmDialog
                open={pending !== null}
                onOpenChange={(open) => {
                    if (!open) setPending(null)
                }}
                title={confirmation?.title ?? 'Confirm upgrade action'}
                consequence={
                    confirmation?.consequence ??
                    'Confirm the upgrade action before it runs.'
                }
                confirmLabel={confirmation?.confirmLabel ?? 'Confirm'}
                destructive={confirmation?.destructive ?? true}
                pending={mutationPending}
                onConfirm={runPending}
            >
                {pending?.kind === 'apply' ? (
                    <p className="text-muted-foreground text-sm">
                        The running version must already be the target and the
                        planned images must be on this node. The coordinator
                        refuses a mismatch; the console cannot bypass that
                        check.
                    </p>
                ) : null}
                {pending?.kind === 'rollback' ? (
                    <p className="text-muted-foreground text-sm">
                        After a rollback, the plan stays on this screen. Begin
                        starts a new operation for it if you want to retry the
                        target; the release/CLI path owns restoring the previous
                        orchestrator image.
                    </p>
                ) : null}
            </ConfirmDialog>
        </PageFrame>
    )
}

function actionKey(intent: UpgradeIntent): string {
    return intent.kind === 'plan'
        ? 'plan'
        : intent.kind === 'begin'
          ? `begin:${intent.planId}`
          : intent.kind === 'apply'
            ? `apply:${intent.operationId}`
            : `rollback:${intent.operationId}`
}

function iconFor(intent: UpgradeIntent) {
    if (intent.kind === 'plan') return <Rocket aria-hidden />
    if (intent.kind === 'begin' || intent.kind === 'apply') {
        return <Play aria-hidden />
    }
    return <Undo2 aria-hidden />
}

function StepList({ steps }: { steps: readonly UpgradeStep[] }) {
    return (
        <ol className="space-y-3">
            {steps.map((step, index) => {
                const state = stepState(step)
                return (
                    <li key={step.id} className="flex items-start gap-3">
                        <span className="text-muted-foreground w-5 shrink-0 pt-0.5 text-right font-mono text-xs">
                            {String(index + 1)}
                        </span>
                        <div className="min-w-0 space-y-0.5">
                            <p className="font-medium">{step.label}</p>
                            <StatusMark tone={state.tone} word={state.word} />
                            {step.detail === null ? null : (
                                <p className="text-muted-foreground text-sm">
                                    {step.detail}
                                </p>
                            )}
                        </div>
                    </li>
                )
            })}
        </ol>
    )
}

function stepState(step: UpgradeStep): {
    tone: 'idle' | 'motion' | 'live' | 'fault'
    word: string
} {
    if (step.state === 'done') return { tone: 'live', word: 'Done' }
    if (step.state === 'active') return { tone: 'motion', word: 'In progress' }
    if (step.state === 'unknown') return { tone: 'idle', word: 'Unknown' }
    return { tone: 'idle', word: 'Pending' }
}
