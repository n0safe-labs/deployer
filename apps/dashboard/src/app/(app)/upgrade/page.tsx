'use client'

import { FileText, Play, RefreshCw, Rocket, Undo2 } from 'lucide-react'
import { useState } from 'react'

import type { UpgradePlan, UpgradeStep } from '@deployer/bff-contracts'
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
} from '@/domains/upgrade/hooks'
import {
    actionLabel,
    completedSteps,
    confirmationFor,
    isUpgradeOperator,
    stepProgress,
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
    const statusQuery = useUpgradeStatus(operator)
    const status = statusQuery.data ?? null
    const [plan, setPlan] = useState<UpgradePlan | null>(null)
    const [pending, setPending] = useState<UpgradeIntent | null>(null)

    const planMutation = usePlanUpgrade()
    const beginMutation = useBeginUpgrade()
    const applyMutation = useApplyUpgrade()
    const rollbackMutation = useRollbackUpgrade()
    const mutationPending =
        planMutation.pending ||
        beginMutation.pending ||
        applyMutation.pending ||
        rollbackMutation.pending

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

            {!operator ? (
                <InlineAlert
                    tone="warn"
                    title="Platform administration only"
                    action={
                        <Button
                            variant="secondary"
                            onClick={() => {
                                void statusQuery.refetch()
                            }}
                        >
                            Check again
                        </Button>
                    }
                >
                    The upgrade surface requires a platform admin or operator
                    role. The BFF refuses this read and every mutation for any
                    other role.
                </InlineAlert>
            ) : null}

            {operator && statusQuery.isError && status === null ? (
                <ReadError
                    what="the platform upgrade status"
                    onRetry={() => {
                        void statusQuery.refetch()
                    }}
                />
            ) : null}

            {operator && status === null && statusQuery.isPending ? (
                <Panel title="Current run" padded>
                    <p className="text-muted-foreground text-sm">
                        Reading the orchestrator’s upgrade journal…
                    </p>
                </Panel>
            ) : null}

            {status !== null && mark !== null ? (
                <>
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
                                    label: 'Current version',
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

            <Panel title="Changelog and channels" padded>
                <div className="flex items-start gap-3">
                    <FileText
                        aria-hidden
                        className="text-muted-foreground mt-0.5 size-4 shrink-0"
                    />
                    <div className="space-y-1">
                        <p className="font-medium">
                            Not exposed by the orchestrator upgrade contract
                        </p>
                        <p className="text-muted-foreground text-sm">
                            There is no channel list, changelog or release-note
                            procedure to read. This console does not invent one;
                            read the release manifest or the CLI’s release
                            output for notes.
                        </p>
                    </div>
                </div>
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
                        If the previous orchestrator and images have not been
                        restored yet, do that first. This action records the
                        rollback and reconverges; it cannot undo the image
                        replacement.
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
