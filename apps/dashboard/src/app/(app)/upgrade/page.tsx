'use client'

import { Play, RefreshCw, Rocket, ShieldCheck, Undo2 } from 'lucide-react'
import { useState } from 'react'

import type {
    UpgradeChannel,
    UpgradePreflight,
    UpgradeRunRecord,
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
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useApplyUpgrade,
    useBeginUpgrade,
    usePlanUpgrade,
    useRollbackUpgrade,
    useUpgradePreflight,
    useUpgradeRuns,
    useUpgradeStatus,
    useUpgradeUpdates,
} from '@/domains/upgrade/hooks'
import {
    UPGRADE_CHANNELS,
    actionLabel,
    completedSteps,
    confirmationFor,
    isUpgradeForbidden,
    isUpgradeOperator,
    plannedRunHasNoPlan,
    preflightChecksView,
    preflightReadyCopy,
    preflightSummary,
    releaseStanding,
    runAttemptsLabel,
    runBackupLabel,
    runChannelLabel,
    runOriginLabel,
    serviceUpgradeRows,
    statusVersionLabel,
    stepProgress,
    updateSourceLabel,
    upgradeActions,
    upgradeChannelDescription,
    upgradeStepMark,
    upgradeStatusMark,
    upgradeStatusRead,
    type UpgradeIntent,
    type UpgradePlanRead,
    type UpgradeStatusRead,
} from '@/domains/upgrade/model'
import { useSession } from '@/lib/auth'

/**
 * Platform upgrade.
 *
 * ── WHAT THIS PAGE CAN AND CANNOT DO ───────────────────────────────────────
 * The orchestrator owns the journal and the coordinator. The console can run
 * the preflight it can actually prove, record a plan, take the platform backup
 * and then apply the operation the coordinator issued. It cannot read the
 * node's image store or filesystem, and it does not replace the orchestrator:
 * `deployer upgrade` (the CLI/release path) owns what happens outside the tier.
 * The preflight says which checks are unknown instead of drawing them green.
 *
 * The orchestrator exposes no upgrade stream. Status is read on demand and
 * reread after every mutation; the page says "not exposed" rather than
 * inventing one.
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
    const runsQuery = useUpgradeRuns(10, canRead)
    const status = upgradeStatusRead(statusQuery.data)
    const updates = updatesQuery.data ?? null
    const runs = runsQuery.data?.runs ?? []
    const [plan, setPlan] = useState<UpgradePlanRead | null>(null)
    const [plannedChannel, setPlannedChannel] =
        useState<UpgradeChannel>('stable')
    const [pending, setPending] = useState<UpgradeIntent | null>(null)
    const [channel, setChannel] = useState<UpgradeChannel>('stable')
    const [targetVersion, setTargetVersion] = useState('')
    const channelState =
        updates?.channels.find((entry) => entry.channel === channel) ?? null

    const planMutation = usePlanUpgrade()
    const beginMutation = useBeginUpgrade()
    const applyMutation = useApplyUpgrade()
    const rollbackMutation = useRollbackUpgrade()
    const preflightMutation = useUpgradePreflight()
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
    const standing = releaseStanding(status)
    const rows = serviceUpgradeRows(status, plan)
    const showStandingDetail =
        standing.kind === 'mixed' || standing.kind === 'partial'
    const planAction = actions.find((action) => action.kind === 'plan')
    const preflight =
        preflightMutation.data ?? plan?.preflight ?? status?.preflight ?? null
    const currentRun = findCurrentRun(status, plan, runs)
    const checks = preflight === null ? [] : preflightChecksView(preflight)
    const preflightMark = preflightMarkFor(preflight)

    async function runPending() {
        if (pending === null) return
        if (pending.kind === 'plan') {
            const created = await planMutation.mutateAsync(channel)
            setPlan(created)
            setPlannedChannel(channel)
        } else if (pending.kind === 'begin') {
            await beginMutation.mutateAsync(pending.planId)
        } else if (pending.kind === 'apply') {
            await applyMutation.mutateAsync(pending.operationId)
        } else {
            await rollbackMutation.mutateAsync(pending.operationId)
        }
        setPending(null)
    }

    function runPreflight() {
        preflightMutation.mutate({
            channel,
            ...(targetVersion.trim().length === 0
                ? {}
                : { targetVersion: targetVersion.trim() }),
        })
    }

    return (
        <PageFrame>
            <PageHeader
                title="Upgrade"
                description="The control plane’s upgrade record: run the preflight, plan, begin with a platform backup, then apply the operation the orchestrator issued. Release resolution and image pulls stay with the release/CLI path."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                void statusQuery.refetch()
                                void runsQuery.refetch()
                            }}
                            loading={
                                statusQuery.isFetching || runsQuery.isFetching
                            }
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
                        description="The control plane’s latest recorded run. A status read names the latest run; the plan id and image map are only in the plan response."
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
                                    label: 'Deployed release',
                                    value: (
                                        <span className="flex flex-wrap items-center gap-2">
                                            <span className="font-mono break-all">
                                                {status.deployedReleaseVersion ??
                                                    'No deployed release recorded'}
                                            </span>
                                            <StatusMark
                                                tone={standing.tone}
                                                word={standing.word}
                                            />
                                        </span>
                                    ),
                                },
                                {
                                    label: 'Operation',
                                    value: status.operationId,
                                    mono: true,
                                },
                                {
                                    label: 'Backup',
                                    value:
                                        status.backupId ??
                                        'No verified backup recorded',
                                    mono: status.backupId !== null,
                                },
                                ...(status.backupVerifiedAt === null
                                    ? []
                                    : [
                                          {
                                              label: 'Backup verified',
                                              value: (
                                                  <Time
                                                      value={
                                                          status.backupVerifiedAt
                                                      }
                                                  />
                                              ),
                                          },
                                      ]),
                                ...(currentRun === null
                                    ? []
                                    : [
                                          {
                                              label: 'Attempts',
                                              value: runAttemptsLabel(
                                                  currentRun.attempts
                                              ),
                                          },
                                          {
                                              label: 'Recorded',
                                              value: (
                                                  <span className="flex flex-wrap gap-2">
                                                      <Time
                                                          value={
                                                              currentRun.createdAt
                                                          }
                                                      />
                                                      <span className="text-muted-foreground">
                                                          updated{' '}
                                                          <Time
                                                              value={
                                                                  currentRun.updatedAt
                                                              }
                                                          />
                                                      </span>
                                                  </span>
                                              ),
                                          },
                                      ]),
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

                        {rows.length > 0 ? (
                            <div className="mt-4 space-y-2">
                                <h3 className="font-medium">Services</h3>
                                <ul className="divide-border divide-y rounded-lg border">
                                    {rows.map((row) => (
                                        <li
                                            key={row.name}
                                            className="space-y-1 px-3 py-2"
                                        >
                                            <p className="font-medium">
                                                {row.name}
                                            </p>
                                            <p className="text-sm">
                                                <span className="text-muted-foreground">
                                                    Deployed:{' '}
                                                </span>
                                                {row.deployedVersion ??
                                                    'Not reported'}
                                            </p>
                                            {row.deployedImage ? (
                                                <p className="font-mono text-xs break-all">
                                                    {row.deployedImage}
                                                </p>
                                            ) : null}
                                            <p className="text-sm">
                                                <span className="text-muted-foreground">
                                                    Target:{' '}
                                                </span>
                                                {row.targetVersion ??
                                                    'Not in this plan'}
                                            </p>
                                            {row.targetImage ? (
                                                <p className="font-mono text-xs break-all">
                                                    {row.targetImage}
                                                </p>
                                            ) : null}
                                            {row.migration ? (
                                                <p className="text-sm">
                                                    <span className="text-muted-foreground">
                                                        Migration:{' '}
                                                    </span>
                                                    {row.migration}
                                                </p>
                                            ) : null}
                                        </li>
                                    ))}
                                </ul>
                                {showStandingDetail ? (
                                    <p className="text-muted-foreground text-sm">
                                        {standing.detail}
                                    </p>
                                ) : null}
                            </div>
                        ) : null}

                        {rows.length === 0 && showStandingDetail ? (
                            <p className="text-muted-foreground mt-4 text-sm">
                                {standing.detail}
                            </p>
                        ) : null}

                        {(status.deployedReleaseVersion ?? null) !== null &&
                        (status.deployedServices ?? []).length === 0 ? (
                            <InlineAlert
                                tone="warn"
                                title="Release recorded without service details"
                                className="mt-4"
                            >
                                The orchestrator records{' '}
                                <span className="font-mono break-all">
                                    {status.deployedReleaseVersion}
                                </span>{' '}
                                as the deployed release but reports no
                                per-service versions. The console does not
                                invent them.
                            </InlineAlert>
                        ) : null}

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
                                    Failed, rolled-back and unknown stages have
                                    no determinate percentage, so none is drawn.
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
                        description="The canonical order from the coordinator’s status enum. A recognised failure code marks the failing step; a failed or rolled-back run the console cannot place stays unknown rather than guessed. The backup step is green only when this control plane recorded the backup."
                        padded
                    >
                        <StepList steps={status.steps} />
                    </Panel>
                </>
            ) : null}

            <Panel
                title="Preflight"
                meta={
                    <StatusMark
                        tone={preflightMark.tone}
                        word={preflightMark.word}
                    />
                }
                description="What the control plane can verify before an upgrade. Images and disk belong to the node and the CLI, so they are reported unknown here — never green."
                actions={
                    <Button
                        variant="secondary"
                        onClick={runPreflight}
                        loading={preflightMutation.pending}
                        disabled={!operator || !canRead}
                    >
                        <ShieldCheck aria-hidden />
                        Run preflight
                    </Button>
                }
                padded
            >
                {!operator ? (
                    <p className="text-muted-foreground text-sm">
                        The preflight is part of the platform-operations
                        surface. The BFF refuses it for any other role.
                    </p>
                ) : null}

                <div className="space-y-4">
                    <div className="flex flex-wrap items-end gap-3">
                        <div className="space-y-1.5">
                            <span className="text-muted-foreground text-sm">
                                Channel
                            </span>
                            <div className="flex flex-wrap gap-2">
                                {UPGRADE_CHANNELS.map((entry) => (
                                    <Button
                                        key={entry.channel}
                                        size="sm"
                                        variant={
                                            entry.channel === channel
                                                ? 'primary'
                                                : 'secondary'
                                        }
                                        aria-pressed={entry.channel === channel}
                                        onClick={() => {
                                            setChannel(entry.channel)
                                        }}
                                        title={entry.description}
                                    >
                                        {entry.label}
                                    </Button>
                                ))}
                            </div>
                        </div>
                        <div className="min-w-48 space-y-1.5">
                            <label
                                className="text-muted-foreground text-sm"
                                htmlFor="upgrade-target-version"
                            >
                                Target version
                            </label>
                            <TextInput
                                id="upgrade-target-version"
                                value={targetVersion}
                                placeholder="Newest on the channel"
                                mono
                                onChange={(event) => {
                                    setTargetVersion(event.target.value)
                                }}
                            />
                        </div>
                    </div>
                    <p className="text-muted-foreground text-xs">
                        {upgradeChannelDescription(channel)}
                    </p>

                    {preflight === null ? (
                        <EmptyState
                            title="No preflight yet"
                            hint="Run the preflight to record the version and migration comparison. Images and disk stay unknown: the control plane cannot read the node."
                        />
                    ) : (
                        <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <StatusMark
                                    tone={preflightMark.tone}
                                    word={preflightMark.word}
                                />
                                <span className="text-muted-foreground text-xs">
                                    {preflightSummary(preflight)}
                                </span>
                            </div>
                            <p className="text-muted-foreground text-sm">
                                {preflightReadyCopy(preflight)}
                            </p>
                            <ul className="divide-border divide-y rounded-lg border">
                                {checks.map((check) => (
                                    <li
                                        key={check.id}
                                        className="space-y-1 px-3 py-3"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="font-medium">
                                                {check.label}
                                            </span>
                                            <StatusMark
                                                tone={check.tone}
                                                word={check.word}
                                            />
                                        </div>
                                        <p className="text-muted-foreground text-sm">
                                            {check.detail}
                                        </p>
                                        {check.fix === null ? null : (
                                            <p className="text-sm">
                                                <span className="text-muted-foreground">
                                                    Fix:{' '}
                                                </span>
                                                {check.fix}
                                            </p>
                                        )}
                                    </li>
                                ))}
                            </ul>
                            <p className="text-muted-foreground text-xs">
                                Checked <Time value={preflight.checkedAt} />.
                                The CLI preflight on the node checks images and
                                disk; this console does not claim it did.
                            </p>
                        </div>
                    )}
                </div>
            </Panel>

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
                                    label: 'Channel',
                                    value: plannedChannel,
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

                        {plan.preflight === null ? (
                            <InlineAlert
                                tone="warn"
                                title="This plan carries no preflight"
                            >
                                The plan was recorded without a persisted
                                preflight, so the version and migration checks
                                are unknown for it. Run the preflight before
                                applying.
                            </InlineAlert>
                        ) : (
                            <div className="space-y-1 text-sm">
                                <p className="font-medium">
                                    Preflight at plan time
                                </p>
                                <p className="text-muted-foreground">
                                    {preflightSummary(plan.preflight)} —{' '}
                                    {preflightReadyCopy(plan.preflight)}
                                </p>
                            </div>
                        )}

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
                title="Recent runs"
                description="The control plane’s durable history, newest first. A run started by the CLI is mirrored here with no channel; its backup step stays unknown because this console did not verify it."
                padded
            >
                {!canRead ? (
                    <p className="text-muted-foreground text-sm">
                        The run history is part of the platform-operations
                        surface. The BFF refuses it for any other role.
                    </p>
                ) : runsQuery.isError ? (
                    <ReadError
                        what="the recorded upgrade runs"
                        onRetry={() => {
                            void runsQuery.refetch()
                        }}
                    />
                ) : runsQuery.isPending ? (
                    <p className="text-muted-foreground text-sm">
                        Reading the recorded upgrade runs…
                    </p>
                ) : runs.length === 0 ? (
                    <EmptyState
                        title="No runs recorded"
                        hint="Nothing has been planned or observed since this control plane started keeping history."
                    />
                ) : (
                    <ul className="divide-border divide-y rounded-lg border">
                        {runs.map((run) => (
                            <RunRow key={run.id} run={run} />
                        ))}
                    </ul>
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
                            {UPGRADE_CHANNELS.map((entry) => (
                                <Button
                                    key={entry.channel}
                                    size="sm"
                                    variant={
                                        entry.channel === channel
                                            ? 'primary'
                                            : 'secondary'
                                    }
                                    aria-pressed={entry.channel === channel}
                                    onClick={() => {
                                        setChannel(entry.channel)
                                    }}
                                    title={entry.description}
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

                        <p className="text-muted-foreground text-xs">
                            {upgradeChannelDescription(channel)}
                        </p>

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
                {pending?.kind === 'begin' ? (
                    <p className="text-muted-foreground text-sm">
                        Begin first takes a platform database backup and records
                        its id on the run. If the backup does not complete, the
                        upgrade does not begin. This console cannot prove a
                        backup the runtime did not take.
                    </p>
                ) : null}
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

function findCurrentRun(
    status: UpgradeStatusRead | null,
    plan: UpgradePlanRead | null,
    runs: readonly UpgradeRunRecord[]
): UpgradeRunRecord | null {
    if (status === null || status.status === 'idle') return null
    if (status.operationId !== null) {
        return (
            runs.find((run) => run.operationId === status.operationId) ?? null
        )
    }
    if (plan !== null) {
        return runs.find((run) => run.planId === plan.planId) ?? null
    }
    return (
        runs.find(
            (run) =>
                run.operationId === null &&
                run.targetVersion === status.targetVersion &&
                run.status === status.status
        ) ?? null
    )
}

function preflightMarkFor(preflight: UpgradePreflight | null): {
    tone: 'idle' | 'motion' | 'live' | 'fault'
    word: string
} {
    if (preflight === null) return { tone: 'idle', word: 'Not run' }
    if (preflight.targetVersion === null) {
        return { tone: 'idle', word: 'No target' }
    }
    if (preflight.checks.some((check) => check.outcome === 'failed')) {
        return { tone: 'fault', word: 'Failed' }
    }
    if (!preflight.ready) {
        return { tone: 'idle', word: 'Not verified' }
    }
    if (preflight.checks.some((check) => check.outcome === 'unknown')) {
        return { tone: 'idle', word: 'Ready with unknowns' }
    }
    return { tone: 'live', word: 'Ready' }
}

function RunRow({ run }: { run: UpgradeRunRecord }) {
    const mark = upgradeStatusMark(run.status)
    return (
        <li className="space-y-1 px-3 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                    {run.currentVersion ?? 'Unknown'} → {run.targetVersion}
                </span>
                <StatusMark tone={mark.tone} word={mark.word} />
            </div>
            <p className="text-muted-foreground text-xs">
                {runChannelLabel(run)} · {runOriginLabel(run)} ·{' '}
                {runAttemptsLabel(run.attempts)} · {runBackupLabel(run)} ·{' '}
                <Time value={run.createdAt} />
            </p>
            {run.detail === null ? null : (
                <p className="text-sm">{run.detail}</p>
            )}
        </li>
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
                const state = upgradeStepMark(step.state)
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
