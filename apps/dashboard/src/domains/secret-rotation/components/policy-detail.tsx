'use client'

import { useState } from 'react'

import type {
    SecretLease,
    SecretRotationPolicy,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    InlineAlert,
    KeyValueList,
    Missing,
    Panel,
    ReadError,
    SkeletonRows,
    StatusMark,
    Time,
    type AlertTone,
} from '@deployer/ui/dashboard'

import { isForbiddenError, isNotFound } from '@/lib/errors/http-errors'

import { copy } from '../copy'
import {
    useDeleteSecretRotationPolicy,
    useRotateSecretRotationNow,
    useSecretRotationLeases,
    useSecretRotationPolicy,
    useSecretRotationRuns,
    useUpdateSecretRotationPolicy,
} from '../hooks'
import {
    isConflictError,
    isUnsupportedPolicy,
    leaseRevealAvailability,
    LEASE_STATUS,
    POLICY_STATUS,
    policyIsPausable,
    runDetailSummary,
    RUN_STATUS,
    TARGET_KIND_LABELS,
    targetRefSummary,
} from '../model'

import { RevealLeaseDialog } from './reveal-lease-dialog'

/**
 * One policy's detail: facts, pause/resume and delete via update/delete,
 * rotate-now with the real run status, the leases table (one-time reveal only
 * while available) and the credential-free run ledger.
 */
export function SecretRotationPolicyDetail({
    policyId,
    canManage,
    onClose,
    onEdit,
}: {
    readonly policyId: string
    readonly canManage: boolean
    readonly onClose: () => void
    readonly onEdit: (policy: SecretRotationPolicy) => void
}) {
    const policyQuery = useSecretRotationPolicy(policyId)
    const leases = useSecretRotationLeases(policyId)
    const runs = useSecretRotationRuns(policyId)
    const updateToggle = useUpdateSecretRotationPolicy()
    const rotate = useRotateSecretRotationNow()
    const remove = useDeleteSecretRotationPolicy({
        onDone: () => {
            setConfirmingDelete(false)
            onClose()
        },
    })
    const [confirmingDelete, setConfirmingDelete] = useState(false)
    const [revealingLease, setRevealingLease] = useState<SecretLease | null>(
        null
    )

    if (policyQuery.isPending && policyQuery.data === undefined) {
        return (
            <Panel title={copy.detail.title} padded>
                <SkeletonRows rows={5} />
            </Panel>
        )
    }
    if (policyQuery.data === undefined && isForbiddenError(policyQuery.error)) {
        return (
            <Panel title={copy.detail.title} padded>
                <InlineAlert title={copy.reads.deniedTitle}>
                    {copy.reads.deniedMessage(copy.reads.policyWhat)}
                </InlineAlert>
            </Panel>
        )
    }
    if (policyQuery.data === undefined && isNotFound(policyQuery.error)) {
        return (
            <Panel title={copy.detail.title} padded>
                <Missing
                    what={copy.detail.missingWhat}
                    hint={copy.detail.missingHint}
                    action={{
                        label: copy.detail.backToPolicies,
                        onClick: onClose,
                    }}
                />
            </Panel>
        )
    }
    if (policyQuery.data === undefined) {
        return (
            <Panel title={copy.detail.title} padded>
                {policyQuery.isError ? (
                    <ReadError
                        what={copy.reads.policyWhat}
                        onRetry={() => {
                            void policyQuery.refetch()
                        }}
                    />
                ) : (
                    <SkeletonRows rows={5} />
                )}
            </Panel>
        )
    }

    const policy = policyQuery.data
    const status = POLICY_STATUS[policy.status]
    const leaseRows = leases.data?.data ?? []
    const runRows = runs.data?.data ?? []
    const leasesDenied =
        leases.data === undefined && isForbiddenError(leases.error)
    const leasesFailed =
        leases.data === undefined && leases.isError && !leasesDenied
    const leasesStale = leases.isError && leases.data !== undefined
    const runsDenied = runs.data === undefined && isForbiddenError(runs.error)
    const runsFailed = runs.data === undefined && runs.isError && !runsDenied
    const runsStale = runs.isError && runs.data !== undefined
    const toggleError = updateToggle.error
    const toggleConflict =
        toggleError !== null &&
        toggleError !== undefined &&
        isConflictError(toggleError)
    const toggleErrorText =
        toggleError === null || toggleError === undefined
            ? null
            : toggleConflict
              ? copy.form.staleConflictMessage
              : errorMessage(toggleError)
    const rotateErrorText =
        rotate.error === null || rotate.error === undefined
            ? null
            : errorMessage(rotate.error)
    const rotateStatus = rotate.data?.status
    const rotateAlertTone: AlertTone =
        rotateStatus === undefined || rotateStatus === 'succeeded'
            ? 'info'
            : rotateStatus === 'failed' || rotateStatus === 'unsupported'
              ? 'danger'
              : 'warn'

    return (
        <div className="space-y-4">
            <Panel
                title={copy.detail.title}
                meta={<StatusMark tone={status.tone} word={status.word} />}
                description={copy.detail.description}
                actions={
                    <>
                        <Button size="sm" variant="secondary" onClick={onClose}>
                            {copy.detail.back}
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={policyQuery.isFetching}
                            onClick={() => {
                                void policyQuery.refetch()
                                void leases.refetch()
                                void runs.refetch()
                            }}
                        >
                            {copy.detail.refreshDetail}
                        </Button>
                        {canManage ? (
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                    onEdit(policy)
                                }}
                            >
                                {copy.detail.editButton}
                            </Button>
                        ) : null}
                        {canManage && policyIsPausable(policy) ? (
                            <Button
                                size="sm"
                                variant="secondary"
                                loading={updateToggle.pending}
                                onClick={() => {
                                    updateToggle.mutate({
                                        policyId: policy.id,
                                        body: {
                                            enabled: !policy.enabled,
                                            rowVersion: policy.rowVersion,
                                        },
                                    })
                                }}
                            >
                                {policy.enabled
                                    ? copy.detail.pauseButton
                                    : copy.detail.resumeButton}
                            </Button>
                        ) : null}
                        {canManage ? (
                            <>
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    loading={rotate.pending}
                                    onClick={() => {
                                        rotate.mutate(policy.id)
                                    }}
                                >
                                    {rotate.pending
                                        ? copy.detail.rotateNowRunning
                                        : copy.detail.rotateNowLabel}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="danger"
                                    onClick={() => {
                                        setConfirmingDelete(true)
                                    }}
                                >
                                    {copy.detail.deleteButton}
                                </Button>
                            </>
                        ) : null}
                    </>
                }
                padded
            >
                <div className="space-y-4">
                    {isUnsupportedPolicy(policy) ? (
                        <InlineAlert
                            tone="warn"
                            title={copy.detail.unsupportedTitle}
                        >
                            {policy.unsupportedReason ??
                                copy.detail.unsupportedMessage}
                        </InlineAlert>
                    ) : null}
                    {toggleErrorText === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={
                                toggleConflict
                                    ? copy.form.staleConflictTitle
                                    : copy.detail.actionFailedTitle
                            }
                        >
                            {toggleErrorText}
                        </InlineAlert>
                    )}
                    {rotateErrorText === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={copy.detail.actionFailedTitle}
                        >
                            {rotateErrorText}
                        </InlineAlert>
                    )}
                    {rotate.data === undefined ? null : (
                        <InlineAlert
                            tone={rotateAlertTone}
                            title={copy.detail.rotateNowTitle}
                        >
                            <div className="space-y-1">
                                <StatusMark
                                    tone={RUN_STATUS[rotate.data.status].tone}
                                    word={RUN_STATUS[rotate.data.status].word}
                                />
                                <p>
                                    {copy.detail.rotateNowOutcome(
                                        rotate.data.status,
                                        rotate.data.error
                                    )}
                                </p>
                                <p>
                                    {rotate.data.status === 'succeeded'
                                        ? copy.detail.rotateNowSucceeded
                                        : copy.detail.rotateNowNotSucceeded}
                                </p>
                            </div>
                        </InlineAlert>
                    )}
                    <KeyValueList
                        items={[
                            {
                                label: copy.detail.fields.id,
                                value: policy.id,
                                mono: true,
                            },
                            {
                                label: copy.detail.fields.targetKind,
                                value: TARGET_KIND_LABELS[policy.targetKind],
                            },
                            {
                                label: copy.detail.fields.targetRef,
                                value:
                                    targetRefSummary(
                                        policy.targetKind,
                                        policy.targetRef
                                    ) ?? copy.common.placeholder,
                            },
                            {
                                label: copy.detail.fields.intervalSeconds,
                                value: String(policy.intervalSeconds),
                            },
                            {
                                label: copy.detail.fields.leaseTtlSeconds,
                                value: String(policy.leaseTtlSeconds),
                            },
                            {
                                label: copy.detail.fields.status,
                                value: (
                                    <StatusMark
                                        tone={status.tone}
                                        word={status.word}
                                    />
                                ),
                            },
                            {
                                label: copy.detail.fields.enabled,
                                value: policy.enabled
                                    ? copy.common.yes
                                    : copy.common.no,
                            },
                            {
                                label: copy.detail.fields.lastRotatedAt,
                                value:
                                    policy.lastRotatedAt === null ? (
                                        <span className="text-muted-foreground">
                                            {copy.policies.never}
                                        </span>
                                    ) : (
                                        <Time
                                            value={policy.lastRotatedAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                            {
                                label: copy.detail.fields.nextRotationAt,
                                value:
                                    policy.nextRotationAt === null ? (
                                        <span className="text-muted-foreground">
                                            {copy.common.placeholder}
                                        </span>
                                    ) : (
                                        <Time
                                            value={policy.nextRotationAt}
                                            mode="absolute"
                                        />
                                    ),
                            },
                            {
                                label: copy.detail.fields.lastOutcome,
                                value:
                                    policy.lastOutcome ??
                                    copy.common.placeholder,
                            },
                            {
                                label: copy.detail.fields.unsupportedReason,
                                value: policy.unsupportedReason ?? '',
                                hidden: policy.unsupportedReason === null,
                            },
                            {
                                label: copy.detail.fields.rowVersion,
                                value: String(policy.rowVersion),
                            },
                            {
                                label: copy.detail.fields.createdBy,
                                value:
                                    policy.createdBy ?? copy.common.placeholder,
                                mono: policy.createdBy !== null,
                            },
                            {
                                label: copy.detail.fields.createdAt,
                                value: (
                                    <Time
                                        value={policy.createdAt}
                                        mode="absolute"
                                    />
                                ),
                            },
                            {
                                label: copy.detail.fields.updatedAt,
                                value: (
                                    <Time
                                        value={policy.updatedAt}
                                        mode="absolute"
                                    />
                                ),
                            },
                        ]}
                    />
                </div>
            </Panel>

            <Panel
                title={copy.detail.leasesTitle}
                meta={
                    leases.data === undefined
                        ? undefined
                        : copy.detail.leasesCount(leaseRows.length)
                }
                description={copy.detail.leasesDescription}
            >
                {leasesStale ? (
                    <div className="p-4">
                        <InlineAlert tone="warn" title={copy.reads.staleTitle}>
                            {copy.reads.staleMessage}
                        </InlineAlert>
                    </div>
                ) : null}
                <DataTable
                    caption={copy.detail.leasesCaption}
                    rows={leaseRows}
                    getRowId={(lease) => lease.id}
                    maxHeight="none"
                    minWidth={960}
                    pending={leases.isFetching}
                    error={
                        leasesDenied ? (
                            <InlineAlert title={copy.reads.deniedTitle}>
                                {copy.reads.deniedMessage(
                                    copy.reads.leasesWhat
                                )}
                            </InlineAlert>
                        ) : leasesFailed ? (
                            <ReadError
                                what={copy.reads.leasesWhat}
                                onRetry={() => {
                                    void leases.refetch()
                                }}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={copy.detail.leasesEmptyTitle}
                            hint={copy.detail.leasesEmptyHint}
                        />
                    }
                    columns={[
                        {
                            id: 'status',
                            header: copy.detail.leaseColumns.status,
                            cell: (lease) => (
                                <StatusMark
                                    tone={LEASE_STATUS[lease.status].tone}
                                    word={LEASE_STATUS[lease.status].word}
                                />
                            ),
                        },
                        {
                            id: 'issuedAt',
                            header: copy.detail.leaseColumns.issuedAt,
                            cell: (lease) => (
                                <Time value={lease.issuedAt} mode="absolute" />
                            ),
                        },
                        {
                            id: 'expiresAt',
                            header: copy.detail.leaseColumns.expiresAt,
                            cell: (lease) => (
                                <Time value={lease.expiresAt} mode="absolute" />
                            ),
                        },
                        {
                            id: 'hasCredential',
                            header: copy.detail.leaseColumns.hasCredential,
                            cell: (lease) =>
                                lease.hasCredential
                                    ? copy.detail.credentialAvailable
                                    : copy.detail.credentialNone,
                        },
                        {
                            id: 'revealedAt',
                            header: copy.detail.leaseColumns.revealedAt,
                            cell: (lease) =>
                                lease.revealedAt === null ? (
                                    <span className="text-muted-foreground">
                                        {copy.detail.notRevealed}
                                    </span>
                                ) : (
                                    <Time
                                        value={lease.revealedAt}
                                        mode="absolute"
                                    />
                                ),
                        },
                        {
                            id: 'lastError',
                            header: copy.detail.leaseColumns.lastError,
                            cell: (lease) =>
                                lease.lastError ?? copy.common.placeholder,
                        },
                        {
                            id: 'actions',
                            header: copy.detail.leaseColumns.actions,
                            cell: (lease) => {
                                const availability =
                                    leaseRevealAvailability(lease)
                                if (availability === 'available') {
                                    if (!canManage) {
                                        return (
                                            <span className="text-muted-foreground text-sm">
                                                {
                                                    copy.detail
                                                        .credentialAvailable
                                                }
                                            </span>
                                        )
                                    }
                                    return (
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => {
                                                setRevealingLease(lease)
                                            }}
                                        >
                                            {copy.reveal.action}
                                        </Button>
                                    )
                                }
                                return (
                                    <span className="text-muted-foreground text-sm">
                                        {availability === 'revealed'
                                            ? copy.detail.revealed
                                            : copy.detail.credentialNone}
                                    </span>
                                )
                            },
                        },
                    ]}
                />
            </Panel>

            <Panel
                title={copy.detail.runsTitle}
                meta={
                    runs.data === undefined
                        ? undefined
                        : copy.detail.runsCount(runRows.length)
                }
                description={copy.detail.runsDescription}
            >
                {runsStale ? (
                    <div className="p-4">
                        <InlineAlert tone="warn" title={copy.reads.staleTitle}>
                            {copy.reads.staleMessage}
                        </InlineAlert>
                    </div>
                ) : null}
                <DataTable
                    caption={copy.detail.runsCaption}
                    rows={runRows}
                    getRowId={(run) => run.id}
                    maxHeight="none"
                    minWidth={960}
                    pending={runs.isFetching}
                    error={
                        runsDenied ? (
                            <InlineAlert title={copy.reads.deniedTitle}>
                                {copy.reads.deniedMessage(copy.reads.runsWhat)}
                            </InlineAlert>
                        ) : runsFailed ? (
                            <ReadError
                                what={copy.reads.runsWhat}
                                onRetry={() => {
                                    void runs.refetch()
                                }}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={copy.detail.runsEmptyTitle}
                            hint={copy.detail.runsEmptyHint}
                        />
                    }
                    columns={[
                        {
                            id: 'status',
                            header: copy.detail.runColumns.status,
                            cell: (run) => (
                                <StatusMark
                                    tone={RUN_STATUS[run.status].tone}
                                    word={RUN_STATUS[run.status].word}
                                />
                            ),
                        },
                        {
                            id: 'attempt',
                            header: copy.detail.runColumns.attempt,
                            align: 'end',
                            cell: (run) => String(run.attempt),
                        },
                        {
                            id: 'startedAt',
                            header: copy.detail.runColumns.startedAt,
                            cell: (run) => (
                                <Time value={run.startedAt} mode="absolute" />
                            ),
                        },
                        {
                            id: 'finishedAt',
                            header: copy.detail.runColumns.finishedAt,
                            cell: (run) =>
                                run.finishedAt === null ? (
                                    <span className="text-muted-foreground">
                                        {copy.common.placeholder}
                                    </span>
                                ) : (
                                    <Time
                                        value={run.finishedAt}
                                        mode="absolute"
                                    />
                                ),
                        },
                        {
                            id: 'error',
                            header: copy.detail.runColumns.error,
                            cell: (run) => run.error ?? copy.common.placeholder,
                        },
                        {
                            id: 'lease',
                            header: copy.detail.runColumns.lease,
                            cell: (run) =>
                                run.leaseId === null ? (
                                    <span className="text-muted-foreground">
                                        {copy.common.placeholder}
                                    </span>
                                ) : (
                                    <span className="font-mono text-xs">
                                        {run.leaseId}
                                    </span>
                                ),
                        },
                        {
                            id: 'detail',
                            header: copy.detail.runColumns.detail,
                            cell: (run) =>
                                runDetailSummary(run.detail) ??
                                copy.common.placeholder,
                        },
                    ]}
                />
            </Panel>

            <ConfirmDialog
                open={confirmingDelete}
                onOpenChange={setConfirmingDelete}
                title={copy.delete.title(policy.name)}
                consequence={copy.delete.consequence}
                confirmLabel={copy.delete.confirmLabel}
                pending={remove.pending}
                onConfirm={() => remove.mutateAsync(policy.id)}
            />

            {revealingLease === null ? null : (
                <RevealLeaseDialog
                    lease={revealingLease}
                    onClose={() => {
                        setRevealingLease(null)
                    }}
                />
            )}
        </div>
    )
}
