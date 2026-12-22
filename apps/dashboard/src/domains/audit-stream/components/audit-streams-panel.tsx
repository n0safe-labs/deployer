'use client'

import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    Field,
    InlineAlert,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    StatusMark,
    TextInput,
} from '@deployer/ui/dashboard'

import type {
    AuditSiemCredentialResult,
    AuditSiemKind,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import { AUDIT_STREAM_COPY } from '../copy'
import {
    useAuditStream,
    useAuditStreamDeliveries,
    useAuditStreamStatus,
    useAuditStreams,
    useCreateAuditStream,
    useDeleteAuditStream,
    useDisableAuditStream,
    useEnableAuditStream,
    useRotateAuditStreamCredential,
    useTestAuditStream,
    useUpdateAuditStream,
} from '../hooks'
import {
    AUDIT_STREAM_KIND_OPTIONS,
    AUDIT_STREAM_TLS_OPTIONS,
    classifyAuditStreamError,
    createFormToInput,
    deliveryRows,
    sinkRows,
    statusView,
} from '../model'

function Refusal({
    error,
    title,
}: {
    readonly error: unknown
    readonly title: string
}) {
    if (error === null || error === undefined) return null
    const classified = classifyAuditStreamError(error)
    return (
        <InlineAlert tone="danger" title={classified.title || title}>
            {classified.message}
        </InlineAlert>
    )
}

function emptyCreateForm() {
    return {
        name: '',
        organizationId: '',
        kind: 'webhook' as AuditSiemKind,
        endpoint: '',
        credential: '',
        sourcesText: 'platform_audit',
        actionPrefixesText: '',
        resourceTypePrefixesText: '',
        tls: false,
        batchSizeText: '100',
    }
}

export function AuditStreamsPanel() {
    const listQuery = useAuditStreams()
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [form, setForm] = useState(emptyCreateForm)
    const [shownCredential, setShownCredential] =
        useState<AuditSiemCredentialResult | null>(null)
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
    const [confirmRotate, setConfirmRotate] = useState<string | null>(null)
    const [testMessage, setTestMessage] = useState('')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editName, setEditName] = useState('')
    const [editEndpoint, setEditEndpoint] = useState('')
    const [editBatchSize, setEditBatchSize] = useState('')
    const [editMaxAttempts, setEditMaxAttempts] = useState('')
    const [editBackoffBase, setEditBackoffBase] = useState('')
    const [editBackoffMax, setEditBackoffMax] = useState('')
    const [editTimeout, setEditTimeout] = useState('')
    const [editTls, setEditTls] = useState(false)
    const [editRowVersion, setEditRowVersion] = useState(1)

    const detailQuery = useAuditStream(selectedId)
    const statusQuery = useAuditStreamStatus(selectedId)
    const deliveriesQuery = useAuditStreamDeliveries(selectedId, { limit: 50 })

    const createMutation = useCreateAuditStream()
    const updateMutation = useUpdateAuditStream()
    const enableMutation = useEnableAuditStream()
    const disableMutation = useDisableAuditStream()
    const deleteMutation = useDeleteAuditStream()
    const testMutation = useTestAuditStream()
    const rotateMutation = useRotateAuditStreamCredential()

    const rows = sinkRows(listQuery.data)
    const status = statusQuery.data ? statusView(statusQuery.data) : null
    const deliveries = deliveryRows(deliveriesQuery.data)
    const selectedSink = detailQuery.data

    const submitCreate = () => {
        const input = createFormToInput(form)
        if (input === null) return
        createMutation.mutate(input, {
            onSuccess: (result) => {
                setShownCredential(result)
                setSelectedId(result.sink.id)
                setForm(emptyCreateForm())
            },
        })
    }

    const beginEdit = (id: string) => {
        const row = rows.find((candidate) => candidate.id === id)
        if (row === undefined) return
        setEditingId(id)
        setEditName(row.name)
        setEditEndpoint(row.endpoint)
        setEditBatchSize(String(row.batchSize))
        setEditMaxAttempts(String(row.retryPolicy.maxAttempts))
        setEditBackoffBase(String(row.retryPolicy.backoffBaseMs))
        setEditBackoffMax(String(row.retryPolicy.backoffMaxMs))
        setEditTimeout(String(row.retryPolicy.timeoutMs))
        setEditTls(row.tls)
        setEditRowVersion(row.rowVersion)
    }

    const submitUpdate = () => {
        if (editingId === null || selectedSink === undefined) return
        const batchSize = Number(editBatchSize.trim())
        const retryPolicy = {
            maxAttempts: Number(editMaxAttempts.trim()),
            backoffBaseMs: Number(editBackoffBase.trim()),
            backoffMaxMs: Number(editBackoffMax.trim()),
            timeoutMs: Number(editTimeout.trim()),
        }
        if (
            editName.trim() === '' ||
            editEndpoint.trim() === '' ||
            !Number.isInteger(batchSize)
        ) {
            return
        }
        updateMutation.mutate(
            {
                id: editingId,
                body: {
                    rowVersion: editRowVersion,
                    name: editName.trim(),
                    endpoint: editEndpoint.trim(),
                    config: {
                        tls:
                            selectedSink.kind === 'syslog_tcp'
                                ? editTls
                                : false,
                    },
                    retryPolicy,
                    batchSize,
                },
            },
            {
                onSuccess: (updated) => {
                    setEditRowVersion(updated.rowVersion)
                    setEditingId(null)
                },
            }
        )
    }

    const submitTest = (id: string) => {
        const message = testMessage.trim()
        testMutation.mutate({
            id,
            body: message === '' ? {} : { message },
        })
    }

    return (
        <PageFrame>
            <PageHeader
                title={AUDIT_STREAM_COPY.pageTitle}
                description={AUDIT_STREAM_COPY.pageDescription}
                actions={
                    <Button
                        variant="secondary"
                        loading={listQuery.isFetching}
                        onClick={() => {
                            void listQuery.refetch()
                            if (selectedId !== null) {
                                void statusQuery.refetch()
                                void deliveriesQuery.refetch()
                            }
                        }}
                    >
                        {AUDIT_STREAM_COPY.refresh}
                    </Button>
                }
            />

            <div className="flex flex-col gap-6">
                {shownCredential !== null &&
                shownCredential.credential !== null ? (
                    <InlineAlert
                        tone="warn"
                        title={AUDIT_STREAM_COPY.createdCredentialTitle}
                    >
                        <div className="space-y-2">
                            <p>{AUDIT_STREAM_COPY.createdCredentialHint}</p>
                            <code className="break-all text-xs">
                                {shownCredential.credential}
                            </code>
                            <div>
                                <Button
                                    variant="quiet"
                                    size="sm"
                                    onClick={() => {
                                        setShownCredential(null)
                                    }}
                                >
                                    {AUDIT_STREAM_COPY.createdCredentialDismiss}
                                </Button>
                            </div>
                        </div>
                    </InlineAlert>
                ) : null}

                <Panel
                    title={AUDIT_STREAM_COPY.sinksTitle}
                    description={AUDIT_STREAM_COPY.sinksDescription}
                    meta={String(rows.length)}
                    padded
                >
                    <div className="flex flex-col gap-4">
                        {listQuery.isError && listQuery.data === undefined ? (
                            <ReadError
                                what={AUDIT_STREAM_COPY.sinksTitle}
                                onRetry={() => {
                                    void listQuery.refetch()
                                }}
                            />
                        ) : null}
                        {listQuery.isPending && listQuery.data === undefined ? (
                            <p className="text-muted-foreground text-sm">
                                {AUDIT_STREAM_COPY.loading}
                            </p>
                        ) : rows.length === 0 ? (
                            <p className="text-muted-foreground text-sm">
                                {AUDIT_STREAM_COPY.sinksEmpty}
                            </p>
                        ) : (
                            <ul className="divide-y">
                                {rows.map((row) => (
                                    <li
                                        key={row.id}
                                        className="flex flex-col gap-2 py-3 text-sm"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="min-w-0 space-y-1">
                                                <div className="flex flex-wrap items-center gap-2 font-medium">
                                                    {row.name}
                                                    <StatusMark
                                                        tone={
                                                            row.enabled
                                                                ? 'live'
                                                                : 'idle'
                                                        }
                                                        word={row.enabledLabel}
                                                    />
                                                    <StatusMark
                                                        tone={
                                                            row.testLabel ===
                                                            AUDIT_STREAM_COPY
                                                                .testStatus.ok
                                                                ? 'live'
                                                                : row.testLabel ===
                                                                    AUDIT_STREAM_COPY
                                                                        .testStatus
                                                                        .failed
                                                                  ? 'fault'
                                                                  : 'idle'
                                                        }
                                                        word={row.testLabel}
                                                    />
                                                </div>
                                                <div className="text-muted-foreground break-all text-xs">
                                                    {row.meta} · {row.endpoint}
                                                </div>
                                                <div className="text-muted-foreground text-xs">
                                                    {row.sourcesLabel} ·{' '}
                                                    {row.credentialLabel} ·{' '}
                                                    {row.testMeta}
                                                </div>
                                            </div>
                                            <div className="flex flex-wrap gap-2">
                                                <Button
                                                    variant="quiet"
                                                    size="sm"
                                                    onClick={() => {
                                                        setSelectedId(row.id)
                                                    }}
                                                >
                                                    {
                                                        AUDIT_STREAM_COPY.actionsStatus
                                                    }
                                                </Button>
                                                <Button
                                                    variant="quiet"
                                                    size="sm"
                                                    onClick={() => {
                                                        beginEdit(row.id)
                                                        setSelectedId(row.id)
                                                    }}
                                                >
                                                    {
                                                        AUDIT_STREAM_COPY.editSubmit
                                                    }
                                                </Button>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    loading={
                                                        enableMutation.isPending ||
                                                        disableMutation.isPending
                                                    }
                                                    onClick={() => {
                                                        if (row.enabled) {
                                                            disableMutation.mutate(
                                                                {
                                                                    id: row.id,
                                                                    rowVersion:
                                                                        row.rowVersion,
                                                                }
                                                            )
                                                        } else {
                                                            enableMutation.mutate(
                                                                {
                                                                    id: row.id,
                                                                    rowVersion:
                                                                        row.rowVersion,
                                                                }
                                                            )
                                                        }
                                                    }}
                                                >
                                                    {row.enabled
                                                        ? AUDIT_STREAM_COPY.actionsDisable
                                                        : AUDIT_STREAM_COPY.actionsEnable}
                                                </Button>
                                                <Button
                                                    variant="secondary"
                                                    size="sm"
                                                    loading={
                                                        testMutation.isPending
                                                    }
                                                    onClick={() => {
                                                        setSelectedId(row.id)
                                                        submitTest(row.id)
                                                    }}
                                                >
                                                    {
                                                        AUDIT_STREAM_COPY.actionsTest
                                                    }
                                                </Button>
                                                <Button
                                                    variant="quiet"
                                                    size="sm"
                                                    onClick={() => {
                                                        setConfirmRotate(row.id)
                                                    }}
                                                >
                                                    {
                                                        AUDIT_STREAM_COPY.rotateAction
                                                    }
                                                </Button>
                                                <Button
                                                    variant="quiet"
                                                    size="sm"
                                                    onClick={() => {
                                                        setConfirmDelete(row.id)
                                                    }}
                                                >
                                                    {
                                                        AUDIT_STREAM_COPY.actionsDelete
                                                    }
                                                </Button>
                                            </div>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <Refusal
                            error={listQuery.error}
                            title={AUDIT_STREAM_COPY.sinksReadRefused}
                        />
                        <Refusal
                            error={
                                enableMutation.error ?? disableMutation.error
                            }
                            title={AUDIT_STREAM_COPY.actionsRefused}
                        />
                        <Refusal
                            error={deleteMutation.error}
                            title={AUDIT_STREAM_COPY.deleteRefused}
                        />
                        <Refusal
                            error={rotateMutation.error}
                            title={AUDIT_STREAM_COPY.rotateRefused}
                        />
                    </div>
                </Panel>

                <Panel
                    title={AUDIT_STREAM_COPY.createTitle}
                    description={AUDIT_STREAM_COPY.createDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field label={AUDIT_STREAM_COPY.createNameLabel}>
                                <TextInput
                                    value={form.name}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            name: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createNamePlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={
                                    AUDIT_STREAM_COPY.createOrganizationLabel
                                }
                            >
                                <TextInput
                                    mono
                                    value={form.organizationId}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            organizationId: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createOrganizationPlaceholder
                                    }
                                />
                            </Field>
                            <Field label={AUDIT_STREAM_COPY.createKindLabel}>
                                <Select
                                    value={form.kind}
                                    onValueChange={(value) => {
                                        setForm({
                                            ...form,
                                            kind: value as AuditSiemKind,
                                        })
                                    }}
                                    options={[...AUDIT_STREAM_KIND_OPTIONS]}
                                />
                            </Field>
                            <Field
                                label={AUDIT_STREAM_COPY.createEndpointLabel}
                            >
                                <TextInput
                                    mono
                                    value={form.endpoint}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            endpoint: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createEndpointPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={AUDIT_STREAM_COPY.createCredentialLabel}
                            >
                                <TextInput
                                    type="password"
                                    value={form.credential}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            credential: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createCredentialPlaceholder
                                    }
                                    autoComplete="new-password"
                                />
                            </Field>
                            <Field label={AUDIT_STREAM_COPY.createSourcesLabel}>
                                <TextInput
                                    value={form.sourcesText}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            sourcesText: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createSourcesPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={
                                    AUDIT_STREAM_COPY.createActionPrefixesLabel
                                }
                            >
                                <TextInput
                                    value={form.actionPrefixesText}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            actionPrefixesText:
                                                event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createActionPrefixesPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={
                                    AUDIT_STREAM_COPY.createResourcePrefixesLabel
                                }
                            >
                                <TextInput
                                    value={form.resourceTypePrefixesText}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            resourceTypePrefixesText:
                                                event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createResourcePrefixesPlaceholder
                                    }
                                />
                            </Field>
                            <Field
                                label={AUDIT_STREAM_COPY.createBatchSizeLabel}
                            >
                                <TextInput
                                    mono
                                    value={form.batchSizeText}
                                    onChange={(event) => {
                                        setForm({
                                            ...form,
                                            batchSizeText: event.target.value,
                                        })
                                    }}
                                    placeholder={
                                        AUDIT_STREAM_COPY.createBatchSizePlaceholder
                                    }
                                />
                            </Field>
                            <Field label={AUDIT_STREAM_COPY.createTlsLabel}>
                                <Select
                                    value={form.tls ? 'on' : 'off'}
                                    onValueChange={(value) => {
                                        setForm({
                                            ...form,
                                            tls: value === 'on',
                                        })
                                    }}
                                    options={[...AUDIT_STREAM_TLS_OPTIONS]}
                                />
                            </Field>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="primary"
                                loading={createMutation.isPending}
                                onClick={submitCreate}
                            >
                                {AUDIT_STREAM_COPY.createSubmit}
                            </Button>
                        </div>
                        <Refusal
                            error={createMutation.error}
                            title={AUDIT_STREAM_COPY.createRefused}
                        />
                    </div>
                </Panel>

                {editingId !== null ? (
                    <Panel
                        title={AUDIT_STREAM_COPY.editTitle}
                        description={AUDIT_STREAM_COPY.editDescription}
                        padded
                    >
                        <div className="flex flex-col gap-3 text-sm">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field label={AUDIT_STREAM_COPY.editNameLabel}>
                                    <TextInput
                                        value={editName}
                                        onChange={(event) => {
                                            setEditName(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={AUDIT_STREAM_COPY.editEndpointLabel}
                                >
                                    <TextInput
                                        mono
                                        value={editEndpoint}
                                        onChange={(event) => {
                                            setEditEndpoint(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={
                                        AUDIT_STREAM_COPY.createBatchSizeLabel
                                    }
                                >
                                    <TextInput
                                        mono
                                        value={editBatchSize}
                                        onChange={(event) => {
                                            setEditBatchSize(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field label={AUDIT_STREAM_COPY.createTlsLabel}>
                                    <Select
                                        value={editTls ? 'on' : 'off'}
                                        onValueChange={(value) => {
                                            setEditTls(value === 'on')
                                        }}
                                        options={[...AUDIT_STREAM_TLS_OPTIONS]}
                                    />
                                </Field>
                                <Field
                                    label={
                                        AUDIT_STREAM_COPY.editRetryAttemptsLabel
                                    }
                                >
                                    <TextInput
                                        mono
                                        value={editMaxAttempts}
                                        onChange={(event) => {
                                            setEditMaxAttempts(
                                                event.target.value
                                            )
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={
                                        AUDIT_STREAM_COPY.editBackoffBaseLabel
                                    }
                                >
                                    <TextInput
                                        mono
                                        value={editBackoffBase}
                                        onChange={(event) => {
                                            setEditBackoffBase(
                                                event.target.value
                                            )
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={
                                        AUDIT_STREAM_COPY.editBackoffMaxLabel
                                    }
                                >
                                    <TextInput
                                        mono
                                        value={editBackoffMax}
                                        onChange={(event) => {
                                            setEditBackoffMax(
                                                event.target.value
                                            )
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={AUDIT_STREAM_COPY.editTimeoutLabel}
                                >
                                    <TextInput
                                        mono
                                        value={editTimeout}
                                        onChange={(event) => {
                                            setEditTimeout(event.target.value)
                                        }}
                                    />
                                </Field>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    variant="primary"
                                    loading={updateMutation.isPending}
                                    onClick={submitUpdate}
                                >
                                    {AUDIT_STREAM_COPY.editSubmit}
                                </Button>
                                <Button
                                    variant="quiet"
                                    onClick={() => {
                                        setEditingId(null)
                                    }}
                                >
                                    {AUDIT_STREAM_COPY.createdCredentialDismiss}
                                </Button>
                            </div>
                            <Refusal
                                error={updateMutation.error}
                                title={AUDIT_STREAM_COPY.editRefused}
                            />
                        </div>
                    </Panel>
                ) : null}

                <Panel
                    title={AUDIT_STREAM_COPY.testTitle}
                    description={AUDIT_STREAM_COPY.testDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        <Field label={AUDIT_STREAM_COPY.testMessageLabel}>
                            <TextInput
                                value={testMessage}
                                onChange={(event) => {
                                    setTestMessage(event.target.value)
                                }}
                                placeholder={
                                    AUDIT_STREAM_COPY.testMessagePlaceholder
                                }
                            />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="secondary"
                                loading={testMutation.isPending}
                                disabled={selectedId === null}
                                onClick={() => {
                                    if (selectedId !== null) {
                                        submitTest(selectedId)
                                    }
                                }}
                            >
                                {AUDIT_STREAM_COPY.testSubmit}
                            </Button>
                        </div>
                        <Refusal
                            error={testMutation.error}
                            title={AUDIT_STREAM_COPY.testRefused}
                        />
                        {testMutation.data !== undefined ? (
                            <p className="text-muted-foreground">
                                {AUDIT_STREAM_COPY.testSuccess}{' '}
                                {testMutation.data.result.testedAt}
                            </p>
                        ) : null}
                    </div>
                </Panel>

                <Panel
                    title={AUDIT_STREAM_COPY.statusTitle}
                    description={AUDIT_STREAM_COPY.statusDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        {selectedId === null ? (
                            <p className="text-muted-foreground">
                                {AUDIT_STREAM_COPY.statusSelectSink}
                            </p>
                        ) : null}
                        {statusQuery.isError &&
                        statusQuery.data === undefined ? (
                            <ReadError
                                what={AUDIT_STREAM_COPY.statusTitle}
                                onRetry={() => {
                                    void statusQuery.refetch()
                                }}
                            />
                        ) : null}
                        {status === null ? (
                            statusQuery.isPending && selectedId !== null ? (
                                <p className="text-muted-foreground">
                                    {AUDIT_STREAM_COPY.loading}
                                </p>
                            ) : null
                        ) : (
                            <ul className="divide-y text-xs">
                                {status.checkpoints.map((checkpoint) => (
                                    <li
                                        key={checkpoint.source}
                                        className="space-y-1 py-2"
                                    >
                                        <div className="flex flex-wrap items-center gap-2 font-medium">
                                            {checkpoint.sourceLabel}
                                            <StatusMark
                                                tone={checkpoint.tone}
                                                word={
                                                    checkpoint.lastAttemptStatusLabel
                                                }
                                            />
                                        </div>
                                        <div className="text-muted-foreground">
                                            {
                                                AUDIT_STREAM_COPY.statusCheckpointLabel
                                            }{' '}
                                            {checkpoint.lastDeliveredId} ·{' '}
                                            {AUDIT_STREAM_COPY.statusLagLabel}{' '}
                                            {checkpoint.lagLabel} ·{' '}
                                            {
                                                AUDIT_STREAM_COPY.statusFailuresLabel
                                            }{' '}
                                            {checkpoint.consecutiveFailures}
                                        </div>
                                        <div className="text-muted-foreground">
                                            {AUDIT_STREAM_COPY.statusLeaseLabel}{' '}
                                            {checkpoint.leaseLabel} ·{' '}
                                            {AUDIT_STREAM_COPY.statusHttpLabel}{' '}
                                            {checkpoint.lastHttpStatusLabel}
                                        </div>
                                        <div className="text-muted-foreground break-all">
                                            {AUDIT_STREAM_COPY.statusErrorLabel}{' '}
                                            {checkpoint.lastErrorLabel}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <Refusal
                            error={statusQuery.error}
                            title={AUDIT_STREAM_COPY.statusReadRefused}
                        />
                    </div>
                </Panel>

                <Panel
                    title={AUDIT_STREAM_COPY.deliveriesTitle}
                    description={AUDIT_STREAM_COPY.deliveriesDescription}
                    padded
                >
                    <div className="flex flex-col gap-3 text-sm">
                        {selectedId === null ? (
                            <p className="text-muted-foreground">
                                {AUDIT_STREAM_COPY.statusSelectSink}
                            </p>
                        ) : deliveriesQuery.isError &&
                          deliveriesQuery.data === undefined ? (
                            <ReadError
                                what={AUDIT_STREAM_COPY.deliveriesTitle}
                                onRetry={() => {
                                    void deliveriesQuery.refetch()
                                }}
                            />
                        ) : deliveries.length === 0 &&
                          deliveriesQuery.data !== undefined ? (
                            <p className="text-muted-foreground">
                                {AUDIT_STREAM_COPY.deliveriesEmpty}
                            </p>
                        ) : deliveries.length === 0 ? (
                            selectedId !== null && deliveriesQuery.isPending ? (
                                <p className="text-muted-foreground">
                                    {AUDIT_STREAM_COPY.loading}
                                </p>
                            ) : null
                        ) : (
                            <ul className="divide-y text-xs">
                                {deliveries.map((delivery) => (
                                    <li
                                        key={delivery.id}
                                        className="space-y-1 py-2"
                                    >
                                        <div className="flex flex-wrap items-center gap-2">
                                            <StatusMark
                                                tone={delivery.tone}
                                                word={delivery.statusLabel}
                                            />
                                            {delivery.sourceLabel} ·{' '}
                                            {delivery.rangeLabel}
                                        </div>
                                        <div className="text-muted-foreground break-all">
                                            {delivery.batchLabel} ·{' '}
                                            {delivery.httpLabel}
                                        </div>
                                        <div className="text-muted-foreground break-all">
                                            {delivery.deliveredLabel}
                                            {delivery.error === null
                                                ? ''
                                                : ` · ${delivery.error}`}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <Refusal
                            error={deliveriesQuery.error}
                            title={AUDIT_STREAM_COPY.deliveriesReadRefused}
                        />
                    </div>
                </Panel>
            </div>

            <ConfirmDialog
                open={confirmDelete !== null}
                onOpenChange={(open) => {
                    if (!open) setConfirmDelete(null)
                }}
                title={AUDIT_STREAM_COPY.deleteTitle}
                consequence={AUDIT_STREAM_COPY.deleteConsequence}
                confirmLabel={AUDIT_STREAM_COPY.deleteConfirm}
                pending={deleteMutation.isPending}
                onConfirm={() => {
                    if (confirmDelete === null) return
                    const row = rows.find(
                        (candidate) => candidate.id === confirmDelete
                    )
                    if (row === undefined) return
                    deleteMutation.mutate(
                        { id: row.id, rowVersion: row.rowVersion },
                        {
                            onSuccess: () => {
                                setConfirmDelete(null)
                                if (selectedId === row.id) setSelectedId(null)
                            },
                        }
                    )
                }}
            />
            <ConfirmDialog
                open={confirmRotate !== null}
                onOpenChange={(open) => {
                    if (!open) setConfirmRotate(null)
                }}
                title={AUDIT_STREAM_COPY.rotateTitle}
                consequence={AUDIT_STREAM_COPY.rotateConsequence}
                confirmLabel={AUDIT_STREAM_COPY.rotateConfirm}
                pending={rotateMutation.isPending}
                onConfirm={() => {
                    if (confirmRotate === null) return
                    rotateMutation.mutate(
                        { id: confirmRotate, body: {} },
                        {
                            onSuccess: (result) => {
                                setShownCredential(result)
                                setConfirmRotate(null)
                            },
                        }
                    )
                }}
            />
        </PageFrame>
    )
}
