'use client'

import { useState } from 'react'

import type {
    FeatureFlag,
    FeatureFlagDelegationScopeKind,
    FeatureFlagSchedule,
    FeatureFlagSchedulePatch,
} from '@deployer/bff-contracts/modules/flags'
import {
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    TextInput,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import {
    useApproveScheduledFlag,
    useCancelScheduledFlag,
    useCreateFlagDelegation,
    useDueFeatureFlagSchedules,
    useFeatureFlagDelegations,
    useFeatureFlagSchedules,
    useRejectScheduledFlag,
    useRevokeFlagDelegation,
    useScheduleFeatureFlag,
} from '@/domains/flags/hooks'
import {
    delegationScopeLabel,
    mergeSchedulePatchPreview,
    patchSummary,
    scheduleDueLabel,
    scheduleErrorMessage,
    scheduleFailureLabel,
    scheduleFailureMessage,
    scheduleStatusLabel,
    scheduleStatusTone,
} from '@/domains/flags/model'
import {
    DELEGATION_SCOPE_OPTIONS,
    FLAG_SCHEDULES_COPY as COPY,
} from '@/domains/flags/models/schedules-copy'

function parsePatchText(
    text: string
):
    | { readonly ok: true; readonly patch: FeatureFlagSchedulePatch }
    | { readonly ok: false } {
    try {
        const parsed: unknown = JSON.parse(text)
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed)
        ) {
            return { ok: false }
        }
        return { ok: true, patch: parsed as FeatureFlagSchedulePatch }
    } catch {
        return { ok: false }
    }
}

export function FlagSchedulesPanel({
    flags,
}: {
    readonly flags: readonly FeatureFlag[]
}) {
    const [selectedFlagId, setSelectedFlagId] = useState<string>('')
    const activeFlag =
        flags.find((flag) => flag.id === selectedFlagId) ?? flags[0] ?? null
    const flagId = activeFlag?.id ?? null

    const schedulesQuery = useFeatureFlagSchedules(flagId)
    const dueQuery = useDueFeatureFlagSchedules()
    const delegationsQuery = useFeatureFlagDelegations()

    const schedule = useScheduleFeatureFlag()
    const approve = useApproveScheduledFlag()
    const reject = useRejectScheduledFlag()
    const cancel = useCancelScheduledFlag()
    const createDelegation = useCreateFlagDelegation()
    const revokeDelegation = useRevokeFlagDelegation()

    const [scheduledFor, setScheduledFor] = useState<string>('')
    const [patchText, setPatchText] = useState<string>('{"enabled":false}')
    const [note, setNote] = useState<string>('')
    const [scheduleFormError, setScheduleFormError] = useState<string | null>(
        null
    )

    const [rejectReason, setRejectReason] = useState<string>('')
    const [cancelNote, setCancelNote] = useState<string>('')
    const [actionError, setActionError] = useState<string | null>(null)

    const [delegatorId, setDelegatorId] = useState<string>('')
    const [delegateId, setDelegateId] = useState<string>('')
    const [delegationScope, setDelegationScope] =
        useState<FeatureFlagDelegationScopeKind>('organization')
    const [delegationFlagId, setDelegationFlagId] = useState<string>('')
    const [delegationExpiresAt, setDelegationExpiresAt] = useState<string>('')
    const [delegationNote, setDelegationNote] = useState<string>('')
    const [delegationFormError, setDelegationFormError] = useState<
        string | null
    >(null)

    const patchPreview = parsePatchText(patchText)
    const preview =
        activeFlag !== null && patchPreview.ok
            ? mergeSchedulePatchPreview(activeFlag, patchPreview.patch)
            : null

    const submitSchedule = () => {
        setScheduleFormError(null)
        if (activeFlag === null) {
            setScheduleFormError(COPY.invalidFlag)
            return
        }
        if (!Number.isFinite(Date.parse(scheduledFor))) {
            setScheduleFormError(COPY.invalidTime)
            return
        }
        const parsedPatch = parsePatchText(patchText)
        if (!parsedPatch.ok) {
            setScheduleFormError(COPY.invalidPatch)
            return
        }
        schedule.mutate({
            flagId: activeFlag.id,
            body: {
                rowVersion: activeFlag.rowVersion,
                scheduledFor,
                patch: parsedPatch.patch,
                ...(note.trim() === '' ? {} : { note: note.trim() }),
            },
        })
    }

    const submitReject = (item: FeatureFlagSchedule) => {
        setActionError(null)
        if (rejectReason.trim() === '') {
            setActionError(COPY.rejectReasonRequired)
            return
        }
        reject.mutate({
            scheduleId: item.id,
            body: { reason: rejectReason.trim() },
        })
    }

    const submitCancel = (item: FeatureFlagSchedule) => {
        setActionError(null)
        cancel.mutate({
            scheduleId: item.id,
            body: cancelNote.trim() === '' ? {} : { note: cancelNote.trim() },
        })
    }

    const submitDelegation = () => {
        setDelegationFormError(null)
        if (!Number.isFinite(Date.parse(delegationExpiresAt))) {
            setDelegationFormError(COPY.invalidTime)
            return
        }
        if (delegationScope === 'flag' && delegationFlagId.trim() === '') {
            setDelegationFormError(COPY.delegationFlagHint)
            return
        }
        createDelegation.mutate({
            delegatorId: delegatorId.trim(),
            delegateId: delegateId.trim(),
            scopeKind: delegationScope,
            flagId: delegationScope === 'flag' ? delegationFlagId.trim() : null,
            expiresAt: delegationExpiresAt,
            ...(delegationNote.trim() === ''
                ? {}
                : { note: delegationNote.trim() }),
        })
    }

    const scheduleError =
        schedule.error ?? approve.error ?? reject.error ?? cancel.error

    const flagOptions = flags.map((flag) => ({
        value: flag.id,
        label: flag.key,
    }))

    return (
        <Panel
            title={COPY.panelTitle}
            description={COPY.panelDescription}
            padded
        >
            <div className="space-y-6">
                <div className="space-y-4">
                    <h3 className="text-sm font-medium">
                        {COPY.scheduleTitle}
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field
                            label={COPY.scheduleFlagLabel}
                            hint={COPY.scheduleFlagHint}
                        >
                            <Select
                                value={activeFlag?.id ?? ''}
                                onValueChange={setSelectedFlagId}
                                options={flagOptions}
                                placeholder={COPY.scheduleFlagPlaceholder}
                            />
                        </Field>
                        <Field
                            label={COPY.scheduledForLabel}
                            hint={COPY.scheduledForHint}
                        >
                            <TextInput
                                value={scheduledFor}
                                onChange={(event) => {
                                    setScheduledFor(event.target.value)
                                }}
                                placeholder={COPY.scheduledForPlaceholder}
                            />
                        </Field>
                        <Field label={COPY.patchLabel} hint={COPY.patchHint}>
                            <Textarea
                                value={patchText}
                                onChange={(event) => {
                                    setPatchText(event.target.value)
                                }}
                                placeholder={COPY.patchPlaceholder}
                            />
                        </Field>
                        <Field label={COPY.scheduleNoteLabel}>
                            <TextInput
                                value={note}
                                onChange={(event) => {
                                    setNote(event.target.value)
                                }}
                                placeholder={COPY.scheduleNotePlaceholder}
                            />
                        </Field>
                    </div>
                    {patchPreview.ok ? (
                        <p className="text-muted-foreground text-xs">
                            {patchSummary(patchPreview.patch)}
                        </p>
                    ) : null}
                    {preview === null ? null : (
                        <div className="rounded-md border p-3 text-xs">
                            <p className="font-medium">{COPY.previewTitle}</p>
                            <p className="text-muted-foreground font-mono">
                                {JSON.stringify(preview)}
                            </p>
                        </div>
                    )}
                    {scheduleFormError === null ? null : (
                        <InlineAlert tone="danger" title={COPY.scheduleRefused}>
                            {scheduleFormError}
                        </InlineAlert>
                    )}
                    {schedule.isError ? (
                        <InlineAlert tone="danger" title={COPY.scheduleRefused}>
                            {scheduleErrorMessage(schedule.error)}
                        </InlineAlert>
                    ) : null}
                    <Button
                        variant="primary"
                        loading={schedule.isPending}
                        disabled={activeFlag === null}
                        onClick={submitSchedule}
                    >
                        {COPY.scheduleSubmit}
                    </Button>
                </div>

                <div className="space-y-3">
                    <h3 className="text-sm font-medium">
                        {COPY.scheduleListTitle}
                    </h3>
                    {schedulesQuery.isPending ? (
                        <p className="text-muted-foreground text-sm">
                            {COPY.loading}
                        </p>
                    ) : schedulesQuery.isError ? (
                        <InlineAlert tone="danger" title={COPY.listRefused}>
                            {scheduleErrorMessage(schedulesQuery.error)}
                        </InlineAlert>
                    ) : (schedulesQuery.data?.items.length ?? 0) === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {COPY.scheduleListEmpty}
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {(schedulesQuery.data?.items ?? []).map((item) => {
                                const terminal =
                                    item.status !== 'pending_approval' &&
                                    item.status !== 'approved'
                                return (
                                    <li
                                        key={item.id}
                                        className="rounded-md border p-3 text-sm"
                                    >
                                        <div className="flex flex-wrap items-center gap-3">
                                            <StatusMark
                                                tone={scheduleStatusTone(
                                                    item.status
                                                )}
                                                word={scheduleStatusLabel(
                                                    item.status
                                                )}
                                            />
                                            <span className="font-mono text-xs">
                                                {item.id}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {patchSummary(item.patch)}
                                            </span>
                                        </div>
                                        <div className="text-muted-foreground mt-2 flex flex-wrap gap-3 text-xs">
                                            <span>
                                                {scheduleDueLabel(
                                                    item.scheduledFor,
                                                    new Date()
                                                )}
                                            </span>
                                            <span>
                                                <Time
                                                    value={item.scheduledFor}
                                                />
                                            </span>
                                            <span>
                                                {`${COPY.versionPrefix}${String(item.baseRowVersion)}`}
                                            </span>
                                            <span>
                                                {`${COPY.requestedByColumn} ${item.requestedBy}`}
                                            </span>
                                        </div>
                                        {item.failureCode === null ? null : (
                                            <p className="mt-2 text-xs text-destructive">
                                                {`${scheduleFailureLabel(item.failureCode)}: ${scheduleFailureMessage(item.failureCode)}`}
                                            </p>
                                        )}
                                        {terminal ? null : (
                                            <div className="mt-3 flex flex-wrap items-center gap-2">
                                                {item.status ===
                                                'pending_approval' ? (
                                                    <>
                                                        <Button
                                                            variant="secondary"
                                                            loading={
                                                                approve.isPending
                                                            }
                                                            onClick={() => {
                                                                setActionError(
                                                                    null
                                                                )
                                                                approve.mutate({
                                                                    scheduleId:
                                                                        item.id,
                                                                })
                                                            }}
                                                        >
                                                            {COPY.approve}
                                                        </Button>
                                                        <Button
                                                            variant="secondary"
                                                            loading={
                                                                reject.isPending
                                                            }
                                                            onClick={() => {
                                                                submitReject(
                                                                    item
                                                                )
                                                            }}
                                                        >
                                                            {COPY.reject}
                                                        </Button>
                                                    </>
                                                ) : null}
                                                <Button
                                                    variant="quiet"
                                                    loading={cancel.isPending}
                                                    onClick={() => {
                                                        submitCancel(item)
                                                    }}
                                                >
                                                    {COPY.cancel}
                                                </Button>
                                            </div>
                                        )}
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={COPY.rejectReasonLabel}>
                            <TextInput
                                value={rejectReason}
                                onChange={(event) => {
                                    setRejectReason(event.target.value)
                                }}
                                placeholder={COPY.rejectReasonPlaceholder}
                            />
                        </Field>
                        <Field label={COPY.cancelNoteLabel}>
                            <TextInput
                                value={cancelNote}
                                onChange={(event) => {
                                    setCancelNote(event.target.value)
                                }}
                                placeholder={COPY.cancelNotePlaceholder}
                            />
                        </Field>
                    </div>
                    {actionError === null && !scheduleError ? null : (
                        <InlineAlert tone="danger" title={COPY.actionRefused}>
                            {actionError ?? scheduleErrorMessage(scheduleError)}
                        </InlineAlert>
                    )}
                </div>

                <div className="space-y-3">
                    <h3 className="text-sm font-medium">{COPY.dueListTitle}</h3>
                    {dueQuery.isError ? (
                        <InlineAlert tone="danger" title={COPY.dueListRefused}>
                            {scheduleErrorMessage(dueQuery.error)}
                        </InlineAlert>
                    ) : (dueQuery.data?.items.length ?? 0) === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {COPY.dueListEmpty}
                        </p>
                    ) : (
                        <ul className="space-y-1 text-sm">
                            {(dueQuery.data?.items ?? []).map((item) => (
                                <li
                                    key={item.id}
                                    className="flex flex-wrap items-center gap-3"
                                >
                                    <StatusMark
                                        tone={scheduleStatusTone(item.status)}
                                        word={scheduleStatusLabel(item.status)}
                                    />
                                    <span className="font-mono text-xs">
                                        {item.flagId}
                                    </span>
                                    <span className="text-muted-foreground text-xs">
                                        {COPY.formatDue(
                                            scheduleDueLabel(
                                                item.scheduledFor,
                                                new Date()
                                            )
                                        )}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                <div className="space-y-3">
                    <h3 className="text-sm font-medium">
                        {COPY.delegationsTitle}
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {COPY.delegationsDescription}
                    </p>
                    {delegationsQuery.isError ? (
                        <InlineAlert
                            tone="danger"
                            title={COPY.delegationsRefused}
                        >
                            {scheduleErrorMessage(delegationsQuery.error)}
                        </InlineAlert>
                    ) : (delegationsQuery.data?.items.length ?? 0) === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {COPY.delegationsEmpty}
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {(delegationsQuery.data?.items ?? []).map(
                                (delegation) => (
                                    <li
                                        key={delegation.id}
                                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm"
                                    >
                                        <div className="space-y-1">
                                            <p>
                                                {COPY.formatDelegation(
                                                    delegation.delegatorId,
                                                    delegation.delegateId,
                                                    delegationScopeLabel(
                                                        delegation.scopeKind,
                                                        delegation.flagId
                                                    )
                                                )}
                                            </p>
                                            <p className="text-muted-foreground text-xs">
                                                {delegation.revokedAt ===
                                                null ? (
                                                    <span>
                                                        {COPY.formatExpires(
                                                            delegation.expiresAt
                                                        )}
                                                    </span>
                                                ) : (
                                                    <span>
                                                        {COPY.formatRevoked(
                                                            delegation.revokedAt
                                                        )}
                                                    </span>
                                                )}
                                            </p>
                                        </div>
                                        {delegation.revokedAt === null ? (
                                            <Button
                                                variant="secondary"
                                                loading={
                                                    revokeDelegation.isPending
                                                }
                                                onClick={() => {
                                                    revokeDelegation.mutate(
                                                        delegation.id
                                                    )
                                                }}
                                            >
                                                {COPY.revoke}
                                            </Button>
                                        ) : null}
                                    </li>
                                )
                            )}
                        </ul>
                    )}
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field
                            label={COPY.delegatorLabel}
                            hint={COPY.delegatorHint}
                        >
                            <TextInput
                                value={delegatorId}
                                onChange={(event) => {
                                    setDelegatorId(event.target.value)
                                }}
                                placeholder={COPY.delegatorPlaceholder}
                            />
                        </Field>
                        <Field
                            label={COPY.delegateLabel}
                            hint={COPY.delegateHint}
                        >
                            <TextInput
                                value={delegateId}
                                onChange={(event) => {
                                    setDelegateId(event.target.value)
                                }}
                                placeholder={COPY.delegatePlaceholder}
                            />
                        </Field>
                        <Field
                            label={COPY.delegationScopeLabel}
                            hint={COPY.delegationScopeHint}
                        >
                            <Select
                                value={delegationScope}
                                onValueChange={(value) => {
                                    setDelegationScope(
                                        value as FeatureFlagDelegationScopeKind
                                    )
                                }}
                                options={DELEGATION_SCOPE_OPTIONS}
                            />
                        </Field>
                        <Field
                            label={COPY.delegationFlagLabel}
                            hint={COPY.delegationFlagHint}
                        >
                            <TextInput
                                value={delegationFlagId}
                                onChange={(event) => {
                                    setDelegationFlagId(event.target.value)
                                }}
                                placeholder={COPY.delegationFlagPlaceholder}
                                disabled={delegationScope !== 'flag'}
                            />
                        </Field>
                        <Field label={COPY.delegationExpiresLabel}>
                            <TextInput
                                value={delegationExpiresAt}
                                onChange={(event) => {
                                    setDelegationExpiresAt(event.target.value)
                                }}
                                placeholder={COPY.delegationExpiresPlaceholder}
                            />
                        </Field>
                        <Field label={COPY.delegationNoteLabel}>
                            <TextInput
                                value={delegationNote}
                                onChange={(event) => {
                                    setDelegationNote(event.target.value)
                                }}
                                placeholder={COPY.delegationNotePlaceholder}
                            />
                        </Field>
                    </div>
                    {delegationFormError === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={COPY.createDelegationRefused}
                        >
                            {delegationFormError}
                        </InlineAlert>
                    )}
                    {createDelegation.isError ? (
                        <InlineAlert
                            tone="danger"
                            title={COPY.createDelegationRefused}
                        >
                            {scheduleErrorMessage(createDelegation.error)}
                        </InlineAlert>
                    ) : null}
                    {revokeDelegation.isError ? (
                        <InlineAlert tone="danger" title={COPY.revokeRefused}>
                            {scheduleErrorMessage(revokeDelegation.error)}
                        </InlineAlert>
                    ) : null}
                    <Button
                        variant="primary"
                        loading={createDelegation.isPending}
                        onClick={submitDelegation}
                    >
                        {COPY.createDelegation}
                    </Button>
                </div>
            </div>
        </Panel>
    )
}
