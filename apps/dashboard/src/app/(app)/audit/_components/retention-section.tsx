'use client'

import { useState } from 'react'

import type {
    PlatformAuditLegalHold,
    PlatformAuditRetentionPolicy,
    RetentionScope,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Field,
    FormSheet,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Switch,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useApproveLegalHold,
    useCreateLegalHold,
    useDryRunRetention,
    useEnforceRetention,
    useLegalHolds,
    usePlatformAuditRetention,
    usePlatformAuditRetentionPolicies,
    useRejectLegalHold,
    useReleaseLegalHold,
    useUpdateRetentionPolicy,
} from '@/domains/platform-audit/hooks'
import {
    canDecideHold,
    canReleaseHold,
    formatNullableCount,
    formatRunTrigger,
    legalHoldDecisionSummary,
    legalHoldOrganizationLabel,
    legalHoldStatusLabel,
    legalHoldStatusTone,
    retentionScopeEnforceNote,
    runCountsLabel,
} from '@/domains/platform-audit/model'
import { RETENTION_COPY } from '@/domains/platform-audit/platform-audit-copy'

const SCOPES: readonly RetentionScope[] = [
    'platform_audit',
    'auth_audit',
    'runtime_logs',
    'metric_samples',
    'metric_rollups',
    'docker_activity',
    'request_events',
    'log_drain_deliveries',
]

const SCOPE_LABEL: Record<RetentionScope, string> = {
    platform_audit: 'Platform audit',
    auth_audit: 'Auth audit',
    runtime_logs: 'Runtime logs',
    metric_samples: 'Metric samples (raw)',
    metric_rollups: 'Metric rollups',
    docker_activity: 'Docker runtime activity',
    request_events: 'Request events',
    log_drain_deliveries: 'Log drain deliveries',
}

const LONG_WINDOW_SCOPES: readonly RetentionScope[] = [
    'platform_audit',
    'auth_audit',
    'runtime_logs',
]

function minimumDays(scope: RetentionScope): number {
    return LONG_WINDOW_SCOPES.includes(scope) ? 7 : 1
}

function defaultDays(scope: RetentionScope): number {
    if (scope === 'runtime_logs') return 7
    if (LONG_WINDOW_SCOPES.includes(scope)) return 365
    if (scope === 'metric_rollups') return 30
    return 7
}

function defaultHours(scope: RetentionScope): number {
    return 48
}

/**
 * Retention policies, the enforcement ledger and legal holds.
 *
 * `blockedByHold` is shown next to `deleted` on purpose: a prune that stopped at a
 * held row deleted less than the eligible prefix, and reporting only the smaller
 * number would look like a complete run.
 */
export function RetentionSection() {
    const retention = usePlatformAuditRetention()
    const policies = usePlatformAuditRetentionPolicies()
    const holds = useLegalHolds({})
    const enforce = useEnforceRetention()
    const dryRun = useDryRunRetention()
    const [outcomeSource, setOutcomeSource] = useState<'enforce' | 'dry'>(
        'enforce'
    )
    const [creating, setCreating] = useState(false)
    const [releasing, setReleasing] = useState<PlatformAuditLegalHold | null>(
        null
    )
    const [releaseReason, setReleaseReason] = useState('')
    const [releaseError, setReleaseError] = useState<string | undefined>(
        undefined
    )
    const [deciding, setDeciding] = useState<{
        hold: PlatformAuditLegalHold
        kind: 'approve' | 'reject'
    } | null>(null)
    const [decisionReason, setDecisionReason] = useState('')
    const [decisionError, setDecisionError] = useState<string | undefined>(
        undefined
    )
    const release = useReleaseLegalHold()
    const approve = useApproveLegalHold()
    const reject = useRejectLegalHold()

    const status = retention.data
    const holdRows = holds.data?.items ?? []
    const outcomeRuns =
        outcomeSource === 'dry' ? dryRun.data?.runs : enforce.data?.runs
    const decisionIsReject = deciding?.kind === 'reject'
    const decisionPending = decisionIsReject ? reject.pending : approve.pending
    const decisionInvalid = decisionIsReject && decisionReason.trim() === ''

    return (
        <div className="space-y-4">
            <Panel
                title="Retention"
                description="One row per trail. The stored policy wins over the environment fallback from the next read onward."
                padded
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            variant="secondary"
                            loading={dryRun.pending}
                            onClick={() => {
                                setOutcomeSource('dry')
                                dryRun.mutate()
                            }}
                        >
                            {RETENTION_COPY.dryRun}
                        </Button>
                        <Button
                            variant="secondary"
                            loading={enforce.pending}
                            onClick={() => {
                                setOutcomeSource('enforce')
                                enforce.mutate()
                            }}
                        >
                            Run enforcement now
                        </Button>
                    </div>
                }
                footer={
                    status?.lastFailure ? (
                        <InlineAlert
                            tone="danger"
                            title="The last enforcement run failed"
                        >
                            {status.lastFailure.error ??
                                `Run ${String(status.lastFailure.id)} failed without a message.`}
                        </InlineAlert>
                    ) : status?.lastRun?.status === 'degraded' ? (
                        <InlineAlert
                            tone="warn"
                            title="The last enforcement run was degraded"
                        >
                            {status.lastRun.error ??
                                `Run ${String(status.lastRun.id)} could not check every target.`}
                            {status.lastRun.notChecked.length > 0
                                ? ` Not checked: ${status.lastRun.notChecked.join(', ')}.`
                                : ''}
                            {status.lastRun.scope === 'runtime_logs' ? (
                                <p className="mt-1 text-sm">
                                    {RETENTION_COPY.runtimeLogsDegradedNote}
                                </p>
                            ) : null}
                        </InlineAlert>
                    ) : status?.lastRun ? (
                        <p className="text-muted-foreground text-sm">
                            Last run{' '}
                            <Time
                                value={
                                    status.lastRun.finishedAt ??
                                    status.lastRun.startedAt
                                }
                            />{' '}
                            · status{' '}
                            <span className="font-mono">
                                {status.lastRun.status}
                            </span>{' '}
                            · {RETENTION_COPY.triggerPrefix}{' '}
                            {formatRunTrigger(status.lastRun.trigger)} · deleted{' '}
                            {status.lastRun.deleted ?? 'unknown'} · blocked by
                            hold {status.lastRun.blockedByHold ?? 0}
                            {status.lastRun.notChecked.length > 0
                                ? ` · not checked ${status.lastRun.notChecked.join(', ')}`
                                : ''}
                            .
                        </p>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            No enforcement run recorded yet.
                        </p>
                    )
                }
            >
                {retention.isError ? (
                    <ReadError
                        what="the retention status"
                        onRetry={() => void retention.refetch()}
                    />
                ) : status === undefined ? null : (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusMark
                                tone={status.usable ? 'live' : 'fault'}
                                word={
                                    status.usable
                                        ? 'Usable window'
                                        : 'Configuration needs attention'
                                }
                            />
                            <Badge>{status.source}</Badge>
                            <span className="text-muted-foreground text-sm">
                                Effective {status.retentionDays ?? '—'} days,
                                cutoff{' '}
                                {status.cutoff === null ? (
                                    'none'
                                ) : (
                                    <Time value={status.cutoff} />
                                )}
                                .
                            </span>
                        </div>
                        {status.configurationError ? (
                            <InlineAlert
                                tone="danger"
                                title="Retention configuration is unusable"
                            >
                                {status.configurationError}
                            </InlineAlert>
                        ) : null}
                        {policies.isError ? (
                            <ReadError
                                what="the retention policies"
                                onRetry={() => void policies.refetch()}
                            />
                        ) : policies.data === undefined ? null : policies.data
                              .items.length === 0 ? (
                            <EmptyState
                                title="No retention policy stored"
                                hint="The environment fallback is in use. Save a policy to make the window explicit."
                            />
                        ) : (
                            <div className="space-y-3">
                                {SCOPES.map((scope) => {
                                    const policy = policies.data.items.find(
                                        (item) => item.scope === scope
                                    )
                                    return (
                                        <PolicyEditor
                                            key={`${scope}-${policy?.updatedAt ?? 'default'}`}
                                            scope={scope}
                                            policy={policy ?? null}
                                        />
                                    )
                                })}
                            </div>
                        )}
                        {outcomeRuns !== undefined ? (
                            <div className="space-y-2 rounded-md border p-3">
                                <p className="text-sm font-medium">
                                    {outcomeSource === 'dry'
                                        ? RETENTION_COPY.dryRunOutcomesTitle
                                        : 'Last manual enforcement outcomes'}
                                </p>
                                <ul className="space-y-1 text-sm">
                                    {outcomeRuns.map((run) => (
                                        <li
                                            key={`${run.scope}-${String(run.id)}`}
                                            className="flex flex-wrap items-center gap-2"
                                        >
                                            <Badge>{run.scope}</Badge>
                                            <span className="font-mono">
                                                {run.status}
                                            </span>
                                            <Badge>
                                                {formatRunTrigger(run.trigger)}
                                            </Badge>
                                            <span
                                                className="text-muted-foreground"
                                                title={runCountsLabel(run)}
                                            >
                                                {RETENTION_COPY.eligibleLabel}{' '}
                                                {formatNullableCount(
                                                    run.eligible
                                                )}
                                                {' · '}
                                                deleted{' '}
                                                {run.deleted === null
                                                    ? '—'
                                                    : run.deleted}{' '}
                                                · blocked{' '}
                                                {run.blockedByHold === null
                                                    ? '—'
                                                    : run.blockedByHold}
                                                {run.notChecked.length > 0
                                                    ? ` · not checked ${run.notChecked.join(', ')}`
                                                    : ''}
                                                {run.error === null
                                                    ? ''
                                                    : ` · ${run.error}`}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                                {outcomeRuns.some(
                                    (run) =>
                                        run.scope === 'runtime_logs' &&
                                        run.status === 'degraded'
                                ) ? (
                                    <InlineAlert
                                        tone="warn"
                                        title={
                                            RETENTION_COPY.runtimeLogsDegradedTitle
                                        }
                                    >
                                        {RETENTION_COPY.runtimeLogsDegradedNote}
                                    </InlineAlert>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                )}
            </Panel>

            <Panel
                title="Legal holds"
                description="A hold freezes matching evidence until it is released. Released rows are kept as history."
                actions={
                    <Button
                        variant="secondary"
                        onClick={() => {
                            setCreating(true)
                        }}
                    >
                        Create hold
                    </Button>
                }
            >
                {holds.isError ? (
                    <div className="p-4">
                        <ReadError
                            what="the legal holds"
                            onRetry={() => void holds.refetch()}
                        />
                    </div>
                ) : (
                    <DataTable
                        caption="Legal holds"
                        rows={holdRows}
                        getRowId={(hold) => hold.id}
                        minWidth={1040}
                        columns={[
                            {
                                id: 'scope',
                                header: 'Trail',
                                primary: true,
                                cell: (hold) => <Badge>{hold.scope}</Badge>,
                            },
                            {
                                id: 'subject',
                                header: 'Holds',
                                cell: (hold) =>
                                    hold.actorUserId ??
                                    hold.resourceId ??
                                    hold.projectId ??
                                    '—',
                            },
                            {
                                id: 'organization',
                                header: RETENTION_COPY.organizationHeader,
                                hideBelow: 'md',
                                cell: (hold) =>
                                    legalHoldOrganizationLabel(hold),
                            },
                            {
                                id: 'window',
                                header: 'Window',
                                hideBelow: 'md',
                                cell: (hold) =>
                                    hold.windowFrom === null &&
                                    hold.windowTo === null ? (
                                        'From the beginning'
                                    ) : (
                                        <span className="text-sm">
                                            {hold.windowFrom === null ? (
                                                'beginning'
                                            ) : (
                                                <Time value={hold.windowFrom} />
                                            )}{' '}
                                            →{' '}
                                            {hold.windowTo === null ? (
                                                'now'
                                            ) : (
                                                <Time value={hold.windowTo} />
                                            )}
                                        </span>
                                    ),
                            },
                            {
                                id: 'reason',
                                header: 'Reason',
                                hideBelow: 'sm',
                                cell: (hold) => (
                                    <span className="block max-w-72 truncate text-sm">
                                        {hold.reason}
                                    </span>
                                ),
                            },
                            {
                                id: 'status',
                                header: 'Status',
                                cell: (hold) => (
                                    <StatusMark
                                        tone={legalHoldStatusTone(hold)}
                                        word={legalHoldStatusLabel(hold.status)}
                                    />
                                ),
                            },
                            {
                                id: 'decision',
                                header: RETENTION_COPY.decisionHeader,
                                hideBelow: 'sm',
                                cell: (hold) => (
                                    <span
                                        className="block max-w-72 truncate text-sm"
                                        title={legalHoldDecisionSummary(hold)}
                                    >
                                        {legalHoldDecisionSummary(hold)}
                                    </span>
                                ),
                            },
                            {
                                id: 'created',
                                header: 'Created',
                                align: 'end',
                                cell: (hold) => <Time value={hold.createdAt} />,
                            },
                            {
                                id: 'actions',
                                header: 'Actions',
                                align: 'end',
                                cell: (hold) =>
                                    canDecideHold(hold) ? (
                                        <span className="flex justify-end gap-1">
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                onClick={() => {
                                                    setDecisionError(undefined)
                                                    setDecisionReason('')
                                                    setDeciding({
                                                        hold,
                                                        kind: 'approve',
                                                    })
                                                }}
                                            >
                                                {RETENTION_COPY.approve}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                onClick={() => {
                                                    setDecisionError(undefined)
                                                    setDecisionReason('')
                                                    setDeciding({
                                                        hold,
                                                        kind: 'reject',
                                                    })
                                                }}
                                            >
                                                {RETENTION_COPY.reject}
                                            </Button>
                                        </span>
                                    ) : canReleaseHold(hold) ? (
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            onClick={() => {
                                                setReleaseError(undefined)
                                                setReleaseReason('')
                                                setReleasing(hold)
                                            }}
                                        >
                                            Release
                                        </Button>
                                    ) : (
                                        <span className="text-muted-foreground text-sm">
                                            {hold.releasedBy ?? '—'}
                                        </span>
                                    ),
                            },
                        ]}
                        empty={
                            <EmptyState
                                title="No legal hold"
                                hint="A hold is the narrow, reviewable way to protect evidence from retention."
                            />
                        }
                    />
                )}
            </Panel>

            <CreateHoldSheet open={creating} onOpenChange={setCreating} />

            <FormSheet
                open={releasing !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setReleasing(null)
                        setReleaseError(undefined)
                    }
                }}
                title="Release this legal hold"
                description="Matching evidence becomes eligible for retention again. The hold row is kept with who released it and why."
                submitLabel="Release hold"
                pending={release.pending}
                error={releaseError}
                onSubmit={(event) => {
                    event.preventDefault()
                    if (releasing === null || !canReleaseHold(releasing)) return
                    setReleaseError(undefined)
                    release.mutate(
                        {
                            id: releasing.id,
                            reason:
                                releaseReason.trim() === ''
                                    ? 'Released from the audit panel'
                                    : releaseReason.trim(),
                        },
                        {
                            onSuccess: () => {
                                setReleasing(null)
                            },
                            onError: (cause) => {
                                setReleaseError(
                                    cause instanceof Error
                                        ? cause.message
                                        : RETENTION_COPY.releaseHoldFailed
                                )
                            },
                        }
                    )
                }}
            >
                <Field label="Reason">
                    <TextInput
                        value={releaseReason}
                        onChange={(event) => {
                            setReleaseReason(event.target.value)
                        }}
                        placeholder="Why the hold can end"
                    />
                </Field>
            </FormSheet>

            <FormSheet
                open={deciding !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setDeciding(null)
                        setDecisionError(undefined)
                    }
                }}
                title={
                    decisionIsReject
                        ? RETENTION_COPY.rejectHoldTitle
                        : RETENTION_COPY.approveHoldTitle
                }
                description={
                    decisionIsReject
                        ? RETENTION_COPY.rejectHoldDescription
                        : RETENTION_COPY.approveHoldDescription
                }
                submitLabel={
                    decisionIsReject
                        ? RETENTION_COPY.rejectHoldSubmit
                        : RETENTION_COPY.approveHoldSubmit
                }
                pending={decisionPending}
                submitDisabled={decisionInvalid}
                error={decisionError}
                onSubmit={(event) => {
                    event.preventDefault()
                    if (deciding === null) return
                    if (deciding.kind === 'reject' && decisionInvalid) return
                    setDecisionError(undefined)
                    const close = () => {
                        setDeciding(null)
                        setDecisionReason('')
                    }
                    if (deciding.kind === 'approve') {
                        approve.mutate(
                            {
                                id: deciding.hold.id,
                                ...(decisionReason.trim() === ''
                                    ? {}
                                    : { reason: decisionReason.trim() }),
                            },
                            {
                                onSuccess: close,
                                onError: (cause) => {
                                    setDecisionError(
                                        cause instanceof Error
                                            ? cause.message
                                            : RETENTION_COPY.approveHoldFailed
                                    )
                                },
                            }
                        )
                    } else {
                        reject.mutate(
                            {
                                id: deciding.hold.id,
                                reason: decisionReason.trim(),
                            },
                            {
                                onSuccess: close,
                                onError: (cause) => {
                                    setDecisionError(
                                        cause instanceof Error
                                            ? cause.message
                                            : RETENTION_COPY.rejectHoldFailed
                                    )
                                },
                            }
                        )
                    }
                }}
            >
                <Field
                    label={
                        decisionIsReject
                            ? RETENTION_COPY.rejectReasonLabel
                            : RETENTION_COPY.approveReasonLabel
                    }
                    hint={
                        decisionIsReject
                            ? RETENTION_COPY.rejectReasonHint
                            : RETENTION_COPY.approveReasonHint
                    }
                >
                    <TextInput
                        value={decisionReason}
                        onChange={(event) => {
                            setDecisionReason(event.target.value)
                        }}
                        placeholder={
                            decisionIsReject
                                ? RETENTION_COPY.rejectReasonPlaceholder
                                : RETENTION_COPY.approveReasonPlaceholder
                        }
                    />
                </Field>
            </FormSheet>
        </div>
    )
}

function PolicyEditor({
    scope,
    policy,
}: {
    scope: RetentionScope
    policy: PlatformAuditRetentionPolicy | null
}) {
    const update = useUpdateRetentionPolicy()
    const [enabled, setEnabled] = useState(policy?.enabled ?? true)
    const [days, setDays] = useState(
        String(policy?.retentionDays ?? defaultDays(scope))
    )
    const [hours, setHours] = useState(
        String(
            policy?.retentionHours ??
                (policy === null
                    ? defaultHours(scope)
                    : policy.retentionDays * 24)
        )
    )
    const [maxRows, setMaxRows] = useState(
        policy?.maxRows === null || policy?.maxRows === undefined
            ? ''
            : String(policy.maxRows)
    )

    const isHourScope = scope === 'metric_samples'
    const parsedDays = Number(days)
    const parsedHours = Number(hours)
    const parsedMaxRows = maxRows === '' ? null : Number(maxRows)
    const invalid = isHourScope
        ? !Number.isInteger(parsedHours) || parsedHours < 1 || parsedHours > 720
        : !Number.isInteger(parsedDays) ||
          parsedDays < minimumDays(scope) ||
          parsedDays > 3_650 ||
          (scope === 'runtime_logs' &&
              parsedMaxRows !== null &&
              (!Number.isInteger(parsedMaxRows) || parsedMaxRows < 10_000))

    return (
        <form
            className="flex flex-wrap items-end gap-3 rounded-md border p-3"
            onSubmit={(event) => {
                event.preventDefault()
                if (invalid) return
                update.mutate({
                    scope,
                    enabled,
                    retentionDays: isHourScope
                        ? Math.max(1, Math.ceil(parsedHours / 24))
                        : parsedDays,
                    ...(isHourScope ? { retentionHours: parsedHours } : {}),
                    maxRows: scope === 'runtime_logs' ? parsedMaxRows : null,
                })
            }}
        >
            <div className="min-w-40 flex-1">
                <p className="text-sm font-medium">{SCOPE_LABEL[scope]}</p>
                <p className="text-muted-foreground text-sm">
                    {policy === null ? (
                        scope === 'metric_samples' ? (
                            'No stored row; the environment fallback (or default 48 h) is active.'
                        ) : (
                            'No stored row; the environment fallback or documented default is active.'
                        )
                    ) : (
                        <>
                            Last changed <Time value={policy.updatedAt} />
                            {policy.updatedBy === null
                                ? '.'
                                : ` by ${policy.updatedBy}.`}
                        </>
                    )}
                </p>
                {retentionScopeEnforceNote(scope) === null ? null : (
                    <p className="text-muted-foreground text-xs">
                        {retentionScopeEnforceNote(scope)}
                    </p>
                )}
            </div>
            <Field label="Enabled">
                <Switch
                    checked={enabled}
                    onCheckedChange={setEnabled}
                    aria-label={`${SCOPE_LABEL[scope]} retention enabled`}
                />
            </Field>
            {isHourScope ? (
                <Field label="Hours">
                    <TextInput
                        type="number"
                        min={1}
                        max={720}
                        className="w-28"
                        value={hours}
                        onChange={(event) => {
                            setHours(event.target.value)
                        }}
                    />
                </Field>
            ) : (
                <Field label="Days">
                    <TextInput
                        type="number"
                        min={minimumDays(scope)}
                        max={3_650}
                        className="w-28"
                        value={days}
                        onChange={(event) => {
                            setDays(event.target.value)
                        }}
                    />
                </Field>
            )}
            {scope === 'runtime_logs' ? (
                <Field label="Max rows">
                    <TextInput
                        type="number"
                        min={10_000}
                        className="w-36"
                        value={maxRows}
                        onChange={(event) => {
                            setMaxRows(event.target.value)
                        }}
                        placeholder="No cap"
                    />
                </Field>
            ) : null}
            <Button
                type="submit"
                variant="secondary"
                loading={update.pending}
                disabled={invalid}
            >
                Save
            </Button>
        </form>
    )
}

function CreateHoldSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const create = useCreateLegalHold()
    const [scope, setScope] = useState<'platform_audit' | 'auth_audit'>(
        'platform_audit'
    )
    const [organizationId, setOrganizationId] = useState('')
    const [actorUserId, setActorUserId] = useState('')
    const [resourceId, setResourceId] = useState('')
    const [projectId, setProjectId] = useState('')
    const [reason, setReason] = useState('')
    const [error, setError] = useState<string | undefined>(undefined)

    const subjectCount = [actorUserId, resourceId, projectId].filter(
        (value) => value.trim() !== ''
    ).length
    const invalid = reason.trim() === '' || subjectCount === 0

    return (
        <FormSheet
            open={open}
            onOpenChange={onOpenChange}
            title="Create a legal hold"
            description="Name at least one subject. A hold that names nothing is refused: it would freeze a whole trail."
            submitLabel="Create hold"
            pending={create.pending}
            submitDisabled={invalid}
            error={error}
            onSubmit={(event) => {
                event.preventDefault()
                if (invalid) return
                setError(undefined)
                create.mutate(
                    {
                        scope,
                        reason: reason.trim(),
                        ...(organizationId.trim() === ''
                            ? {}
                            : { organizationId: organizationId.trim() }),
                        ...(actorUserId.trim() === ''
                            ? {}
                            : { actorUserId: actorUserId.trim() }),
                        ...(resourceId.trim() === ''
                            ? {}
                            : { resourceId: resourceId.trim() }),
                        ...(projectId.trim() === ''
                            ? {}
                            : { projectId: projectId.trim() }),
                    },
                    {
                        onSuccess: () => {
                            setReason('')
                            setOrganizationId('')
                            setActorUserId('')
                            setResourceId('')
                            setProjectId('')
                            onOpenChange(false)
                        },
                        onError: (cause) => {
                            setError(
                                cause instanceof Error
                                    ? cause.message
                                    : 'The hold could not be created.'
                            )
                        },
                    }
                )
            }}
        >
            <p className="text-muted-foreground text-sm">
                {RETENTION_COPY.pendingHoldNote}
            </p>
            <Field label="Trail">
                <Select
                    value={scope}
                    onValueChange={(value) => {
                        setScope(value as 'platform_audit' | 'auth_audit')
                    }}
                    options={[
                        { value: 'platform_audit', label: 'Platform audit' },
                        { value: 'auth_audit', label: 'Auth audit' },
                    ]}
                />
            </Field>
            <Field
                label={RETENTION_COPY.organizationIdLabel}
                hint={RETENTION_COPY.organizationIdHint}
                optional
            >
                <TextInput
                    value={organizationId}
                    onChange={(event) => {
                        setOrganizationId(event.target.value)
                    }}
                    placeholder={RETENTION_COPY.organizationIdPlaceholder}
                />
            </Field>
            <Field label="Actor user id">
                <TextInput
                    value={actorUserId}
                    onChange={(event) => {
                        setActorUserId(event.target.value)
                    }}
                    placeholder="Everything this account did"
                />
            </Field>
            <Field label="Resource id">
                <TextInput
                    value={resourceId}
                    onChange={(event) => {
                        setResourceId(event.target.value)
                    }}
                    placeholder="Everything about this resource"
                />
            </Field>
            <Field label="Project id">
                <TextInput
                    value={projectId}
                    onChange={(event) => {
                        setProjectId(event.target.value)
                    }}
                    placeholder="Everything in this project"
                />
            </Field>
            <Field label="Reason">
                <TextInput
                    value={reason}
                    onChange={(event) => {
                        setReason(event.target.value)
                    }}
                    placeholder="What evidence must be preserved, and why"
                />
            </Field>
        </FormSheet>
    )
}
