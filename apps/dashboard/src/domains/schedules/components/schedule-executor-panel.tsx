'use client'

import { useEffect, useState } from 'react'

import type { ServiceScheduleListRow } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import { scheduleExecutorCopy } from '../copy'
import {
    useConfigureScheduleExecutor,
    useDeleteScheduleExecutor,
    useResumeScheduleExecutor,
    useScheduleExecutorStatus,
    useSuspendScheduleExecutor,
    useSyncScheduleExecutor,
    useTriggerScheduleExecutor,
    useUpdateScheduleExecutor,
} from '../hooks'
import {
    buildScheduleExecutorModel,
    clientRefusalOf,
    scheduleExecutorConfigDraftOf,
    type ScheduleExecutorConfigDraft,
    type ScheduleExecutorMappingModel,
    type ScheduleExecutorRefusalModel,
    type ScheduleExecutorTone,
} from '../models/schedule-executor-model'

type ActionError = {
    readonly refusal: ScheduleExecutorRefusalModel | null
    readonly message: string
}

type OperationResultLike = {
    readonly operation: {
        readonly status: string
        readonly refusalCode: string | null
        readonly error: string | null
        readonly dependency: string | null
        readonly manualPath: string | null
    }
}

function readableMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message
    }
    if (typeof error === 'object' && error !== null) {
        const record = error as {
            message?: unknown
            data?: { message?: unknown; reason?: unknown } | null
        }
        if (
            typeof record.message === 'string' &&
            record.message.trim() !== ''
        ) {
            return record.message
        }
        if (
            typeof record.data?.reason === 'string' &&
            record.data.reason.trim() !== ''
        ) {
            return record.data.reason
        }
        if (
            typeof record.data?.message === 'string' &&
            record.data.message.trim() !== ''
        ) {
            return record.data.message
        }
    }
    return scheduleExecutorCopy.errorFallback
}

function statusToneOf(
    tone: ScheduleExecutorTone,
    status?: string
): 'live' | 'motion' | 'fault' | 'idle' {
    if (status === 'running') return 'motion'
    if (tone === 'success') return 'live'
    if (tone === 'danger') return 'fault'
    return 'idle'
}

function alertToneOf(tone: ScheduleExecutorTone): 'info' | 'warn' | 'danger' {
    if (tone === 'danger') return 'danger'
    if (tone === 'warning') return 'warn'
    return 'info'
}

function resultFailureOf(result: OperationResultLike): ActionError | null {
    if (result.operation.status === 'succeeded') return null
    const message = result.operation.error ?? scheduleExecutorCopy.resultFailed
    return {
        refusal: clientRefusalOf({
            data: {
                code:
                    result.operation.refusalCode ?? 'external_resource_failed',
                reason: message,
                dependency: result.operation.dependency,
                manualPath: result.operation.manualPath,
            },
        }),
        message,
    }
}

/**
 * External executor panel for one schedule.
 *
 * Reads the executor mapping and operation ledger once (refreshed explicitly or
 * after a mutation). Every click sends a fresh idempotency key; only `active`
 * mappings are called healthy. Actions are not hidden behind a platform
 * capability gate: the server enforces project roles and refusals are shown.
 */
export function ScheduleExecutorPanel({
    serviceId,
    schedule,
}: {
    serviceId: string
    schedule: ServiceScheduleListRow
}) {
    const statusQuery = useScheduleExecutorStatus(serviceId, schedule.id)
    const configureMutation = useConfigureScheduleExecutor(serviceId)
    const updateMutation = useUpdateScheduleExecutor(serviceId)
    const suspendMutation = useSuspendScheduleExecutor(serviceId)
    const resumeMutation = useResumeScheduleExecutor(serviceId)
    const triggerMutation = useTriggerScheduleExecutor(serviceId)
    const syncMutation = useSyncScheduleExecutor(serviceId)
    const deleteMutation = useDeleteScheduleExecutor(serviceId)

    const [draft, setDraft] = useState<ScheduleExecutorConfigDraft | null>(() =>
        scheduleExecutorConfigDraftOf(schedule)
    )
    const [confirm, setConfirm] = useState<'suspend' | 'delete' | null>(null)
    const [actionError, setActionError] = useState<ActionError | null>(null)

    useEffect(() => {
        setDraft(scheduleExecutorConfigDraftOf(schedule))
    }, [schedule])

    const model = buildScheduleExecutorModel({
        schedule: {
            placement: schedule.placement,
            kind: schedule.kind,
            expression: schedule.expression,
        },
        state: statusQuery.data ?? null,
        error: statusQuery.error,
    })
    const mappingModel = model.mapping
    const statusReady = statusQuery.data !== undefined
    const showLoading =
        statusQuery.isPending &&
        statusQuery.data === undefined &&
        !statusQuery.isError
    const busy =
        configureMutation.pending ||
        updateMutation.pending ||
        suspendMutation.pending ||
        resumeMutation.pending ||
        triggerMutation.pending ||
        syncMutation.pending ||
        deleteMutation.pending

    const setFailure = (error: unknown) => {
        setActionError({
            refusal: clientRefusalOf(error),
            message: readableMessage(error),
        })
    }
    const handleResult = (result: OperationResultLike) => {
        const failure = resultFailureOf(result)
        setActionError(failure)
    }
    const mappingRefOf = (mapping: ScheduleExecutorMappingModel) => ({
        provider: mapping.provider,
        rowVersion: mapping.rowVersion,
    })

    const runConfigure = () => {
        if (draft === null) return
        configureMutation.mutate(
            { scheduleId: schedule.id, draft },
            {
                onSuccess: handleResult,
                onError: setFailure,
            }
        )
    }
    const runUpdate = (mapping: ScheduleExecutorMappingModel) => {
        if (draft === null) return
        updateMutation.mutate(
            {
                scheduleId: schedule.id,
                draft,
                mapping: mappingRefOf(mapping),
            },
            {
                onSuccess: handleResult,
                onError: setFailure,
            }
        )
    }
    const runAction = (
        mutate: (input: {
            scheduleId: string
            mapping: {
                provider: ScheduleExecutorMappingModel['provider']
                rowVersion: number
            }
        }) => void,
        mapping: ScheduleExecutorMappingModel
    ) => {
        mutate({ scheduleId: schedule.id, mapping: mappingRefOf(mapping) })
    }
    const runDialogAction = async (
        mutateAsync: (input: {
            scheduleId: string
            mapping: {
                provider: ScheduleExecutorMappingModel['provider']
                rowVersion: number
            }
        }) => Promise<OperationResultLike>,
        mapping: ScheduleExecutorMappingModel
    ) => {
        const result = await mutateAsync({
            scheduleId: schedule.id,
            mapping: mappingRefOf(mapping),
        }).catch((error: unknown) => {
            setFailure(error)
            throw error
        })
        const failure = resultFailureOf(result)
        if (failure !== null) {
            setActionError(failure)
            throw new Error(failure.message)
        }
        setActionError(null)
    }

    const showConfigSection =
        statusReady &&
        draft !== null &&
        (model.canConfigure ||
            model.canCreateMapping ||
            (mappingModel !== null && mappingModel.actions.canUpdate))

    return (
        <Panel
            title={scheduleExecutorCopy.panelTitle}
            description={scheduleExecutorCopy.panelDescription}
            meta={
                <StatusMark
                    tone={
                        statusReady && mappingModel !== null
                            ? statusToneOf(mappingModel.tone)
                            : 'idle'
                    }
                    word={
                        !statusReady
                            ? scheduleExecutorCopy.loading
                            : mappingModel === null
                              ? scheduleExecutorCopy.statusUnconfigured
                              : mappingModel.statusLabel
                    }
                />
            }
            actions={
                <Button
                    variant="secondary"
                    onClick={() => {
                        void statusQuery.refetch()
                    }}
                    loading={statusQuery.isFetching}
                >
                    {scheduleExecutorCopy.refresh}
                </Button>
            }
            padded
        >
            {showLoading ? (
                <p className="text-muted-foreground text-sm">
                    {scheduleExecutorCopy.loading}
                </p>
            ) : (
                <div className="space-y-4">
                    {actionError === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={
                                actionError.refusal?.label ??
                                scheduleExecutorCopy.actionFailed
                            }
                        >
                            <div className="space-y-1">
                                <p>{actionError.message}</p>
                                {actionError.refusal?.dependency === null ||
                                actionError.refusal?.dependency ===
                                    undefined ? null : (
                                    <p>
                                        {scheduleExecutorCopy.refusalDependencyLine(
                                            actionError.refusal.dependency
                                        )}
                                    </p>
                                )}
                                {actionError.refusal?.manualPath === null ||
                                actionError.refusal?.manualPath ===
                                    undefined ? null : (
                                    <p>
                                        {scheduleExecutorCopy.refusalManualPathLine(
                                            actionError.refusal.manualPath
                                        )}
                                    </p>
                                )}
                            </div>
                        </InlineAlert>
                    )}

                    <div className="text-muted-foreground space-y-1 text-sm">
                        <p>
                            {scheduleExecutorCopy.providerLine(
                                model.providerLabel
                            )}
                        </p>
                        <p>
                            {scheduleExecutorCopy.placementLine(
                                model.placementLabel
                            )}
                        </p>
                    </div>

                    {model.notice === null ? null : (
                        <InlineAlert
                            tone={alertToneOf(model.notice.tone)}
                            title={model.notice.title}
                        >
                            {model.notice.detail}
                        </InlineAlert>
                    )}

                    {statusReady ? (
                        <>
                            <section className="space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h3 className="text-sm font-medium">
                                        {scheduleExecutorCopy.mappingTitle}
                                    </h3>
                                    {mappingModel === null ? null : (
                                        <StatusMark
                                            tone={statusToneOf(
                                                mappingModel.tone
                                            )}
                                            word={mappingModel.statusLabel}
                                        />
                                    )}
                                </div>
                                {mappingModel === null ? (
                                    <p className="text-muted-foreground text-sm">
                                        {scheduleExecutorCopy.mappingEmpty}
                                    </p>
                                ) : (
                                    <div className="space-y-3">
                                        {mappingModel.refusal ===
                                        null ? null : (
                                            <InlineAlert
                                                tone="danger"
                                                title={
                                                    mappingModel.refusal.label
                                                }
                                            >
                                                <div className="space-y-1">
                                                    <p>
                                                        {
                                                            mappingModel.refusal
                                                                .detail
                                                        }
                                                    </p>
                                                    {mappingModel.refusal
                                                        .dependency ===
                                                    null ? null : (
                                                        <p>
                                                            {scheduleExecutorCopy.refusalDependencyLine(
                                                                mappingModel
                                                                    .refusal
                                                                    .dependency
                                                            )}
                                                        </p>
                                                    )}
                                                    {mappingModel.refusal
                                                        .manualPath ===
                                                    null ? null : (
                                                        <p>
                                                            {scheduleExecutorCopy.refusalManualPathLine(
                                                                mappingModel
                                                                    .refusal
                                                                    .manualPath
                                                            )}
                                                        </p>
                                                    )}
                                                </div>
                                            </InlineAlert>
                                        )}
                                        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping.jobName
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.jobName === ''
                                                        ? scheduleExecutorCopy.placeholder
                                                        : mappingModel.jobName}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping.clusterId
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.clusterId ===
                                                    ''
                                                        ? scheduleExecutorCopy.placeholder
                                                        : mappingModel.clusterId}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping.namespace
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.namespace ===
                                                    ''
                                                        ? scheduleExecutorCopy.placeholder
                                                        : mappingModel.namespace}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping.datacenter
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.datacenter ===
                                                    ''
                                                        ? scheduleExecutorCopy.placeholder
                                                        : mappingModel.datacenter}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping
                                                            .externalName
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.externalName ??
                                                        scheduleExecutorCopy.placeholder}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping.specHash
                                                    }
                                                </dt>
                                                <dd className="font-mono">
                                                    {mappingModel.specHash ===
                                                    ''
                                                        ? scheduleExecutorCopy.placeholder
                                                        : mappingModel.specHash.slice(
                                                              0,
                                                              12
                                                          )}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping
                                                            .lastSyncedAt
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.lastSyncedAt ===
                                                    null ? (
                                                        scheduleExecutorCopy.never
                                                    ) : (
                                                        <Time
                                                            value={
                                                                mappingModel.lastSyncedAt
                                                            }
                                                        />
                                                    )}
                                                </dd>
                                            </div>
                                            <div className="contents">
                                                <dt className="text-muted-foreground">
                                                    {
                                                        scheduleExecutorCopy
                                                            .mapping.lastError
                                                    }
                                                </dt>
                                                <dd>
                                                    {mappingModel.lastError ??
                                                        scheduleExecutorCopy.placeholder}
                                                </dd>
                                            </div>
                                        </dl>
                                    </div>
                                )}
                            </section>

                            {showConfigSection ? (
                                <section className="space-y-3 rounded-lg border p-3">
                                    <div>
                                        <h3 className="text-sm font-medium">
                                            {scheduleExecutorCopy.configTitle}
                                        </h3>
                                        <p className="text-muted-foreground text-sm">
                                            {
                                                scheduleExecutorCopy.configDescription
                                            }
                                        </p>
                                    </div>
                                    {draft === null ? null : (
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <Field
                                                label={
                                                    scheduleExecutorCopy.providerLabel
                                                }
                                            >
                                                <Select
                                                    value={draft.provider}
                                                    onValueChange={(
                                                        provider
                                                    ) => {
                                                        setDraft((prev) =>
                                                            prev === null
                                                                ? prev
                                                                : {
                                                                      ...prev,
                                                                      provider:
                                                                          provider as ScheduleExecutorConfigDraft['provider'],
                                                                  }
                                                        )
                                                    }}
                                                    options={scheduleExecutorCopy.providerOptions.map(
                                                        (option) => ({
                                                            value: option.value,
                                                            label: option.label,
                                                        })
                                                    )}
                                                />
                                            </Field>
                                            <Field
                                                label={
                                                    scheduleExecutorCopy.clusterIdLabel
                                                }
                                            >
                                                <TextInput
                                                    value={draft.clusterId}
                                                    placeholder={
                                                        scheduleExecutorCopy.clusterIdPlaceholder
                                                    }
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value
                                                        setDraft((prev) =>
                                                            prev === null
                                                                ? prev
                                                                : {
                                                                      ...prev,
                                                                      clusterId:
                                                                          value,
                                                                  }
                                                        )
                                                    }}
                                                />
                                            </Field>
                                            <Field
                                                label={
                                                    scheduleExecutorCopy.namespaceLabel
                                                }
                                            >
                                                <TextInput
                                                    value={draft.namespace}
                                                    placeholder={
                                                        scheduleExecutorCopy.namespacePlaceholder
                                                    }
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value
                                                        setDraft((prev) =>
                                                            prev === null
                                                                ? prev
                                                                : {
                                                                      ...prev,
                                                                      namespace:
                                                                          value,
                                                                  }
                                                        )
                                                    }}
                                                />
                                            </Field>
                                            <Field
                                                label={
                                                    scheduleExecutorCopy.datacenterLabel
                                                }
                                            >
                                                <TextInput
                                                    value={draft.datacenter}
                                                    placeholder={
                                                        scheduleExecutorCopy.datacenterPlaceholder
                                                    }
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value
                                                        setDraft((prev) =>
                                                            prev === null
                                                                ? prev
                                                                : {
                                                                      ...prev,
                                                                      datacenter:
                                                                          value,
                                                                  }
                                                        )
                                                    }}
                                                />
                                            </Field>
                                            <Field
                                                label={
                                                    scheduleExecutorCopy.jobNameLabel
                                                }
                                            >
                                                <TextInput
                                                    value={draft.jobName}
                                                    placeholder={
                                                        scheduleExecutorCopy.jobNamePlaceholder
                                                    }
                                                    onChange={(event) => {
                                                        const value =
                                                            event.target.value
                                                        setDraft((prev) =>
                                                            prev === null
                                                                ? prev
                                                                : {
                                                                      ...prev,
                                                                      jobName:
                                                                          value,
                                                                  }
                                                        )
                                                    }}
                                                />
                                            </Field>
                                        </div>
                                    )}
                                    <div className="flex flex-wrap gap-2">
                                        {model.canConfigure ||
                                        model.canCreateMapping ? (
                                            <Button
                                                loading={
                                                    configureMutation.pending
                                                }
                                                disabled={busy}
                                                onClick={runConfigure}
                                            >
                                                {scheduleExecutorCopy.configure}
                                            </Button>
                                        ) : null}
                                        {mappingModel !== null &&
                                        mappingModel.actions.canUpdate ? (
                                            <Button
                                                variant="secondary"
                                                loading={updateMutation.pending}
                                                disabled={busy}
                                                onClick={() => {
                                                    runUpdate(mappingModel)
                                                }}
                                            >
                                                {scheduleExecutorCopy.update}
                                            </Button>
                                        ) : null}
                                    </div>
                                </section>
                            ) : null}

                            {mappingModel === null ? null : (
                                <section className="space-y-2">
                                    <h3 className="text-sm font-medium">
                                        {scheduleExecutorCopy.actionsTitle}
                                    </h3>
                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            disabled={
                                                busy ||
                                                !mappingModel.actions.canSuspend
                                            }
                                            loading={suspendMutation.pending}
                                            onClick={() => {
                                                setConfirm('suspend')
                                            }}
                                        >
                                            {scheduleExecutorCopy.suspend}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            disabled={
                                                busy ||
                                                !mappingModel.actions.canResume
                                            }
                                            loading={resumeMutation.pending}
                                            onClick={() => {
                                                runAction((input) => {
                                                    resumeMutation.mutate(
                                                        input,
                                                        {
                                                            onSuccess:
                                                                handleResult,
                                                            onError: setFailure,
                                                        }
                                                    )
                                                }, mappingModel)
                                            }}
                                        >
                                            {scheduleExecutorCopy.resume}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            disabled={
                                                busy ||
                                                !mappingModel.actions.canTrigger
                                            }
                                            loading={triggerMutation.pending}
                                            onClick={() => {
                                                runAction((input) => {
                                                    triggerMutation.mutate(
                                                        input,
                                                        {
                                                            onSuccess:
                                                                handleResult,
                                                            onError: setFailure,
                                                        }
                                                    )
                                                }, mappingModel)
                                            }}
                                        >
                                            {scheduleExecutorCopy.trigger}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            disabled={
                                                busy ||
                                                !mappingModel.actions.canSync
                                            }
                                            loading={syncMutation.pending}
                                            onClick={() => {
                                                runAction((input) => {
                                                    syncMutation.mutate(input, {
                                                        onSuccess: handleResult,
                                                        onError: setFailure,
                                                    })
                                                }, mappingModel)
                                            }}
                                        >
                                            {scheduleExecutorCopy.sync}
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="danger"
                                            disabled={
                                                busy ||
                                                !mappingModel.actions.canDelete
                                            }
                                            loading={deleteMutation.pending}
                                            onClick={() => {
                                                setConfirm('delete')
                                            }}
                                        >
                                            {scheduleExecutorCopy.delete}
                                        </Button>
                                    </div>
                                </section>
                            )}

                            <section className="space-y-2">
                                <h3 className="text-sm font-medium">
                                    {scheduleExecutorCopy.operationsTitle}
                                </h3>
                                {model.operations.length === 0 ? (
                                    <p className="text-muted-foreground text-sm">
                                        {scheduleExecutorCopy.operationsEmpty}
                                    </p>
                                ) : (
                                    <ul className="space-y-2">
                                        {model.operations.map((operation) => (
                                            <li
                                                key={operation.id}
                                                className="border-border space-y-1 rounded-md border px-3 py-2 text-sm"
                                            >
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-medium">
                                                        {
                                                            operation.operationLabel
                                                        }
                                                    </span>
                                                    <StatusMark
                                                        tone={statusToneOf(
                                                            operation.tone,
                                                            operation.status
                                                        )}
                                                        word={
                                                            operation.statusLabel
                                                        }
                                                    />
                                                </div>
                                                <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
                                                    <span className="inline-flex gap-1">
                                                        <span>
                                                            {
                                                                scheduleExecutorCopy.operationActorLabel
                                                            }
                                                        </span>
                                                        <span>
                                                            {operation.actorId}
                                                        </span>
                                                    </span>
                                                    <span className="inline-flex gap-1">
                                                        <span>
                                                            {
                                                                scheduleExecutorCopy.operationIdempotencyLabel
                                                            }
                                                        </span>
                                                        <span className="font-mono">
                                                            {
                                                                operation.idempotencyKey
                                                            }
                                                        </span>
                                                    </span>
                                                    <span className="inline-flex gap-1">
                                                        <span>
                                                            {
                                                                scheduleExecutorCopy.operationStartedLabel
                                                            }
                                                        </span>
                                                        <Time
                                                            value={
                                                                operation.startedAt
                                                            }
                                                        />
                                                    </span>
                                                    {operation.finishedAt ===
                                                    null ? null : (
                                                        <span className="inline-flex gap-1">
                                                            <span>
                                                                {
                                                                    scheduleExecutorCopy.operationFinishedLabel
                                                                }
                                                            </span>
                                                            <Time
                                                                value={
                                                                    operation.finishedAt
                                                                }
                                                            />
                                                        </span>
                                                    )}
                                                </div>
                                                {operation.refusal ===
                                                null ? null : (
                                                    <div className="space-y-1 text-xs">
                                                        <p className="text-fault font-medium">
                                                            {scheduleExecutorCopy.refusalHeadline(
                                                                operation
                                                                    .refusal
                                                                    .label,
                                                                operation
                                                                    .refusal
                                                                    .code
                                                            )}
                                                        </p>
                                                        <p>
                                                            {
                                                                operation
                                                                    .refusal
                                                                    .detail
                                                            }
                                                        </p>
                                                        {operation.refusal
                                                            .dependency ===
                                                        null ? null : (
                                                            <p className="text-muted-foreground">
                                                                {scheduleExecutorCopy.refusalDependencyLine(
                                                                    operation
                                                                        .refusal
                                                                        .dependency
                                                                )}
                                                            </p>
                                                        )}
                                                        {operation.refusal
                                                            .manualPath ===
                                                        null ? null : (
                                                            <p className="text-muted-foreground">
                                                                {scheduleExecutorCopy.refusalManualPathLine(
                                                                    operation
                                                                        .refusal
                                                                        .manualPath
                                                                )}
                                                            </p>
                                                        )}
                                                    </div>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </section>
                        </>
                    ) : null}
                </div>
            )}

            <ConfirmDialog
                open={confirm === 'delete'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title={scheduleExecutorCopy.deleteDialogTitle(
                    mappingModel?.jobName ?? schedule.name
                )}
                consequence={scheduleExecutorCopy.deleteDialogConsequence}
                confirmLabel={scheduleExecutorCopy.deleteDialogConfirm}
                pending={deleteMutation.pending}
                onConfirm={async () => {
                    if (mappingModel === null) return
                    await runDialogAction(
                        (input) => deleteMutation.mutateAsync(input),
                        mappingModel
                    )
                }}
            />
            <ConfirmDialog
                open={confirm === 'suspend'}
                onOpenChange={(open) => {
                    if (!open) setConfirm(null)
                }}
                title={scheduleExecutorCopy.suspendDialogTitle(
                    mappingModel?.jobName ?? schedule.name
                )}
                consequence={scheduleExecutorCopy.suspendDialogConsequence}
                confirmLabel={scheduleExecutorCopy.suspendDialogConfirm}
                pending={suspendMutation.pending}
                onConfirm={async () => {
                    if (mappingModel === null) return
                    await runDialogAction(
                        (input) => suspendMutation.mutateAsync(input),
                        mappingModel
                    )
                }}
            />
        </Panel>
    )
}
