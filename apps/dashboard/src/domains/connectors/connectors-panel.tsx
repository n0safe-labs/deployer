'use client'

import { useState } from 'react'

import type {
    ConnectorsCreate,
    ConnectorsQueryResult,
} from '@deployer/bff-contracts/modules/connectors/connectors'
import {
    Button,
    Field,
    InlineAlert,
    Panel,
    Select,
    StatusMark,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { useCan } from '@/domains/access/hooks/use-can'

import { CONNECTORS_COPY } from './copy'
import {
    useConnector,
    useConnectorHistory,
    useConnectors,
    useCreateConnector,
    useDeleteConnector,
    useRunConnectorQuery,
    useTestConnector,
} from './hooks'
import {
    connectorFailureCopy,
    connectorStatusMark,
    dialectLabel,
    historyStatusMark,
    historySummary,
    parseConnectorOptions,
    queryResultTable,
    redactCredentials,
    secretStateLabel,
    testResultSummary,
    formatHistoryTimestamp,
} from './model'

type FormState = {
    name: string
    projectId: string
    dialect: ConnectorsCreate['dialect']
    host: string
    port: string
    database: string
    username: string
    password: string
    sslMode: NonNullable<ConnectorsCreate['sslMode']>
    optionsText: string
}

const INITIAL_FORM: FormState = {
    name: '',
    projectId: '',
    dialect: 'postgres',
    host: '',
    port: '',
    database: '',
    username: '',
    password: '',
    sslMode: 'prefer',
    optionsText: '{}',
}

const DIALECTS: readonly ConnectorsCreate['dialect'][] = [
    'postgres',
    'mysql',
    'sqlite',
]

const SSL_MODES: readonly NonNullable<ConnectorsCreate['sslMode']>[] = [
    'disable',
    'prefer',
    'require',
    'verify-ca',
    'verify-full',
]

function optionalText(value: string): string | undefined {
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

function optionalNumber(value: string): number | undefined {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * External database connectors + read-only query console panel.
 *
 * All copy lives in `copy.ts`; the panel renders server answers and refused
 * failures verbatim through the model helpers, never a secret and never a fake
 * success. Mounted at `/connectors`; reads stay available to `registry:write`,
 * while create and delete are gated on `settings:manage`.
 */
export function ConnectorsPanel() {
    const canWrite = useCan('settings:manage')
    const connectorsQuery = useConnectors()
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const connectorQuery = useConnector(selectedId)
    const historyQuery = useConnectorHistory(selectedId)
    const [form, setForm] = useState<FormState>(INITIAL_FORM)
    const [formError, setFormError] = useState<string | null>(null)
    const [queryText, setQueryText] = useState('')
    const [maxRowsText, setMaxRowsText] = useState('200')
    const [timeoutText, setTimeoutText] = useState('5000')
    const [localQueryError, setLocalQueryError] = useState<string | null>(null)

    const createMutation = useCreateConnector((id) => {
        setSelectedId(id)
        setForm(INITIAL_FORM)
        setFormError(null)
    })
    const testMutation = useTestConnector(selectedId ?? '')
    const queryMutation = useRunConnectorQuery(selectedId ?? '')
    const deleteMutation = useDeleteConnector(selectedId ?? '', () => {
        setSelectedId(null)
    })

    const connector = connectorQuery.data
    const connectors = connectorsQuery.data?.items ?? []
    const history = historyQuery.data?.items ?? []
    const queryResult: ConnectorsQueryResult | undefined = queryMutation.data
    const table =
        queryResult === undefined ? null : queryResultTable(queryResult)
    const testSummary =
        connector === undefined ? null : testResultSummary(connector)

    const submitCreate = () => {
        const options = parseConnectorOptions(form.optionsText)
        if (!options.ok) {
            setFormError(options.reason)
            return
        }
        setFormError(null)
        const input: ConnectorsCreate = {
            name: form.name,
            dialect: form.dialect,
            database: form.database,
            sslMode: form.sslMode,
            options: options.value,
            ...(optionalText(form.projectId) === undefined
                ? {}
                : { projectId: optionalText(form.projectId) }),
            ...(optionalText(form.host) === undefined
                ? {}
                : { host: optionalText(form.host) }),
            ...(optionalNumber(form.port) === undefined
                ? {}
                : { port: optionalNumber(form.port) }),
            ...(optionalText(form.username) === undefined
                ? {}
                : { username: optionalText(form.username) }),
            ...(form.password === '' ? {} : { password: form.password }),
        }
        createMutation.mutate(input)
    }

    const submitQuery = () => {
        if (selectedId === null) return
        setLocalQueryError(null)
        const maxRows = optionalNumber(maxRowsText)
        const timeoutMs = optionalNumber(timeoutText)
        queryMutation.mutate({
            sql: queryText,
            ...(maxRows === undefined ? {} : { maxRows }),
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
        })
    }

    return (
        <div className="space-y-5">
            <Panel
                title={CONNECTORS_COPY.panelTitle}
                description={CONNECTORS_COPY.panelDescription}
                padded
            >
                <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-medium">
                            {CONNECTORS_COPY.listTitle}
                        </h3>
                        <span className="text-muted-foreground text-sm">
                            {CONNECTORS_COPY.listDescription}
                        </span>
                    </div>

                    {connectorsQuery.isError ? (
                        <InlineAlert
                            tone="danger"
                            title={CONNECTORS_COPY.listLoadFailed}
                        >
                            {connectorFailureCopy(connectorsQuery.error)}
                        </InlineAlert>
                    ) : null}

                    {connectors.length === 0 ? (
                        <InlineAlert
                            tone="info"
                            title={CONNECTORS_COPY.listEmptyTitle}
                        >
                            {CONNECTORS_COPY.listEmptyHint}
                        </InlineAlert>
                    ) : (
                        <ul className="space-y-1">
                            {connectors.map((item) => {
                                const mark = connectorStatusMark(item.status)
                                return (
                                    <li key={item.id}>
                                        <button
                                            type="button"
                                            className="hover:bg-muted flex w-full flex-wrap items-center justify-between gap-2 rounded-md px-2 py-2 text-start"
                                            onClick={() => {
                                                setSelectedId(item.id)
                                            }}
                                        >
                                            <span className="font-mono text-sm">
                                                {item.name}
                                            </span>
                                            <span className="flex items-center gap-2">
                                                <StatusMark {...mark} />
                                                <span className="text-muted-foreground text-xs">
                                                    {dialectLabel(item.dialect)}
                                                </span>
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    )}

                    {canWrite ? (
                        <div className="border-border space-y-4 border-t pt-4">
                            <div>
                                <h3 className="text-base font-medium">
                                    {CONNECTORS_COPY.createTitle}
                                </h3>
                                <p className="text-muted-foreground text-sm">
                                    {CONNECTORS_COPY.createDescription}
                                </p>
                            </div>

                            {formError !== null ? (
                                <InlineAlert tone="danger" title={formError} />
                            ) : null}
                            {createMutation.isError ? (
                                <InlineAlert
                                    tone="danger"
                                    title={CONNECTORS_COPY.createFailed}
                                >
                                    {connectorFailureCopy(createMutation.error)}
                                </InlineAlert>
                            ) : null}

                            <div className="grid gap-3 md:grid-cols-2">
                                <Field
                                    label={CONNECTORS_COPY.nameLabel}
                                    required
                                >
                                    <TextInput
                                        value={form.name}
                                        placeholder={
                                            CONNECTORS_COPY.namePlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                name: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={CONNECTORS_COPY.projectLabel}
                                    optional
                                >
                                    <TextInput
                                        value={form.projectId}
                                        placeholder={
                                            CONNECTORS_COPY.projectPlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                projectId: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={CONNECTORS_COPY.dialectLabel}
                                    required
                                >
                                    <Select
                                        value={form.dialect}
                                        onValueChange={(value) => {
                                            setForm({
                                                ...form,
                                                dialect:
                                                    value as FormState['dialect'],
                                            })
                                        }}
                                        options={DIALECTS.map((value) => ({
                                            value,
                                            label: dialectLabel(value),
                                        }))}
                                        aria-label={
                                            CONNECTORS_COPY.dialectLabel
                                        }
                                    />
                                </Field>
                                <Field label={CONNECTORS_COPY.hostLabel}>
                                    <TextInput
                                        value={form.host}
                                        placeholder={
                                            CONNECTORS_COPY.hostPlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                host: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={CONNECTORS_COPY.portLabel}
                                    optional
                                >
                                    <TextInput
                                        mono
                                        value={form.port}
                                        placeholder={
                                            CONNECTORS_COPY.portPlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                port: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={CONNECTORS_COPY.databaseLabel}
                                    required
                                >
                                    <TextInput
                                        value={form.database}
                                        placeholder={
                                            CONNECTORS_COPY.databasePlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                database: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field label={CONNECTORS_COPY.usernameLabel}>
                                    <TextInput
                                        value={form.username}
                                        placeholder={
                                            CONNECTORS_COPY.usernamePlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                username: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={CONNECTORS_COPY.passwordLabel}
                                    hint={CONNECTORS_COPY.credentialNote}
                                >
                                    <TextInput
                                        type="password"
                                        autoComplete="new-password"
                                        value={form.password}
                                        placeholder={
                                            CONNECTORS_COPY.passwordPlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                password: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                                <Field label={CONNECTORS_COPY.sslModeLabel}>
                                    <Select
                                        value={form.sslMode}
                                        onValueChange={(value) => {
                                            setForm({
                                                ...form,
                                                sslMode:
                                                    value as FormState['sslMode'],
                                            })
                                        }}
                                        options={SSL_MODES.map((value) => ({
                                            value,
                                            label: CONNECTORS_COPY.sslModes[
                                                value
                                            ],
                                        }))}
                                        aria-label={
                                            CONNECTORS_COPY.sslModeLabel
                                        }
                                    />
                                </Field>
                                <Field label={CONNECTORS_COPY.optionsLabel}>
                                    <TextInput
                                        mono
                                        value={form.optionsText}
                                        placeholder={
                                            CONNECTORS_COPY.optionsPlaceholder
                                        }
                                        onChange={(event) => {
                                            setForm({
                                                ...form,
                                                optionsText: event.target.value,
                                            })
                                        }}
                                    />
                                </Field>
                            </div>

                            <Button
                                variant="primary"
                                loading={createMutation.isPending}
                                onClick={submitCreate}
                            >
                                {createMutation.isPending
                                    ? CONNECTORS_COPY.creating
                                    : CONNECTORS_COPY.create}
                            </Button>
                        </div>
                    ) : (
                        <InlineAlert
                            tone="info"
                            title={CONNECTORS_COPY.readOnlyTitle}
                        >
                            {CONNECTORS_COPY.readOnlyHint}
                        </InlineAlert>
                    )}
                </div>
            </Panel>

            <Panel
                title={CONNECTORS_COPY.detailTitle}
                description={CONNECTORS_COPY.selectPrompt}
                padded
            >
                {selectedId === null ? (
                    <p className="text-muted-foreground text-sm">
                        {CONNECTORS_COPY.selectPrompt}
                    </p>
                ) : null}

                {connectorQuery.isError ? (
                    <InlineAlert
                        tone="danger"
                        title={CONNECTORS_COPY.detailLoadFailed}
                    >
                        {connectorFailureCopy(connectorQuery.error)}
                    </InlineAlert>
                ) : null}

                {connector !== undefined ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <StatusMark
                                {...connectorStatusMark(connector.status)}
                            />
                            <span className="font-mono text-sm">
                                {connector.name}
                            </span>
                            <span className="text-muted-foreground text-sm">
                                {dialectLabel(connector.dialect)}
                            </span>
                        </div>
                        <dl className="grid gap-2 text-sm md:grid-cols-2">
                            <div>
                                <dt className="text-muted-foreground">
                                    {CONNECTORS_COPY.secretLabel}
                                </dt>
                                <dd>{secretStateLabel(connector.hasSecret)}</dd>
                            </div>
                            <div>
                                <dt className="text-muted-foreground">
                                    {CONNECTORS_COPY.statusLabel}
                                </dt>
                                <dd>
                                    {testSummary === null
                                        ? null
                                        : testSummary.title}
                                </dd>
                            </div>
                        </dl>
                        {testSummary !== null ? (
                            <InlineAlert
                                tone={
                                    testSummary.tone === 'fault'
                                        ? 'danger'
                                        : 'info'
                                }
                                title={testSummary.title}
                            >
                                {testSummary.detail}
                            </InlineAlert>
                        ) : null}
                        {testMutation.isError ? (
                            <InlineAlert
                                tone="danger"
                                title={CONNECTORS_COPY.testFailedTitle}
                            >
                                {connectorFailureCopy(testMutation.error)}
                            </InlineAlert>
                        ) : null}
                        <div className="flex flex-wrap gap-2">
                            <Button
                                loading={testMutation.isPending}
                                onClick={() => {
                                    testMutation.mutate()
                                }}
                            >
                                {testMutation.isPending
                                    ? CONNECTORS_COPY.testing
                                    : CONNECTORS_COPY.test}
                            </Button>
                            {canWrite ? (
                                <Button
                                    variant="danger"
                                    loading={deleteMutation.isPending}
                                    onClick={() => {
                                        if (
                                            !window.confirm(
                                                CONNECTORS_COPY.deleteConfirm
                                            )
                                        ) {
                                            return
                                        }
                                        deleteMutation.mutate({
                                            rowVersion: connector.rowVersion,
                                        })
                                    }}
                                >
                                    {CONNECTORS_COPY.delete}
                                </Button>
                            ) : null}
                        </div>
                        {deleteMutation.isError ? (
                            <InlineAlert
                                tone="danger"
                                title={CONNECTORS_COPY.deleteFailed}
                            >
                                {connectorFailureCopy(deleteMutation.error)}
                            </InlineAlert>
                        ) : null}

                        <div className="border-border space-y-3 border-t pt-4">
                            <div>
                                <h3 className="text-base font-medium">
                                    {CONNECTORS_COPY.queryTitle}
                                </h3>
                                <p className="text-muted-foreground text-sm">
                                    {CONNECTORS_COPY.queryDescription}
                                </p>
                            </div>
                            <Field label={CONNECTORS_COPY.queryLabel} required>
                                <Textarea
                                    mono
                                    rows={5}
                                    value={queryText}
                                    placeholder={
                                        CONNECTORS_COPY.queryPlaceholder
                                    }
                                    onChange={(event) => {
                                        setQueryText(event.target.value)
                                    }}
                                />
                            </Field>
                            <div className="grid gap-3 md:grid-cols-2">
                                <Field label={CONNECTORS_COPY.rowLimitLabel}>
                                    <TextInput
                                        mono
                                        value={maxRowsText}
                                        onChange={(event) => {
                                            setMaxRowsText(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field label={CONNECTORS_COPY.timeoutLabel}>
                                    <TextInput
                                        mono
                                        value={timeoutText}
                                        onChange={(event) => {
                                            setTimeoutText(event.target.value)
                                        }}
                                    />
                                </Field>
                            </div>
                            {localQueryError !== null ? (
                                <InlineAlert
                                    tone="danger"
                                    title={localQueryError}
                                />
                            ) : null}
                            {queryMutation.isError ? (
                                <InlineAlert
                                    tone="danger"
                                    title={
                                        queryMutation.error instanceof Error &&
                                        queryMutation.error.message.includes(
                                            'query_not_read_only'
                                        )
                                            ? CONNECTORS_COPY.queryRefusedTitle
                                            : CONNECTORS_COPY.queryFailedTitle
                                    }
                                >
                                    {connectorFailureCopy(queryMutation.error)}
                                </InlineAlert>
                            ) : null}
                            <Button
                                variant="primary"
                                loading={queryMutation.isPending}
                                onClick={submitQuery}
                            >
                                {queryMutation.isPending
                                    ? CONNECTORS_COPY.runningQuery
                                    : CONNECTORS_COPY.runQuery}
                            </Button>

                            {queryResult === undefined ? (
                                <p className="text-muted-foreground text-sm">
                                    {CONNECTORS_COPY.queryEmpty}
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    <h4 className="text-sm font-medium">
                                        {CONNECTORS_COPY.resultTitle}
                                    </h4>
                                    <p className="text-muted-foreground text-sm">
                                        {CONNECTORS_COPY.resultRows(
                                            queryResult.rowCount
                                        )}
                                    </p>
                                    {queryResult.truncated ? (
                                        <InlineAlert
                                            tone="warn"
                                            title={
                                                CONNECTORS_COPY.resultTruncated
                                            }
                                        />
                                    ) : null}
                                    {table !== null ? (
                                        <div className="overflow-x-auto">
                                            <table className="w-full text-sm">
                                                <thead>
                                                    <tr>
                                                        {table.columns.map(
                                                            (column) => (
                                                                <th
                                                                    key={column}
                                                                    className="text-start font-medium"
                                                                >
                                                                    {column}
                                                                </th>
                                                            )
                                                        )}
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {table.rows.map(
                                                        (row, rowIndex) => (
                                                            <tr key={rowIndex}>
                                                                {row.map(
                                                                    (
                                                                        cell,
                                                                        cellIndex
                                                                    ) => (
                                                                        <td
                                                                            key={
                                                                                cellIndex
                                                                            }
                                                                            className="font-mono"
                                                                        >
                                                                            {
                                                                                cell
                                                                            }
                                                                        </td>
                                                                    )
                                                                )}
                                                            </tr>
                                                        )
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    ) : null}
                                </div>
                            )}
                        </div>

                        <div className="border-border space-y-3 border-t pt-4">
                            <div>
                                <h3 className="text-base font-medium">
                                    {CONNECTORS_COPY.historyTitle}
                                </h3>
                                <p className="text-muted-foreground text-sm">
                                    {CONNECTORS_COPY.historyDescription}
                                </p>
                            </div>
                            {historyQuery.isError ? (
                                <InlineAlert
                                    tone="danger"
                                    title={CONNECTORS_COPY.historyLoadFailed}
                                >
                                    {connectorFailureCopy(historyQuery.error)}
                                </InlineAlert>
                            ) : null}
                            {history.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    {CONNECTORS_COPY.historyEmpty}
                                </p>
                            ) : (
                                <ul className="space-y-2">
                                    {history.map((item) => (
                                        <li
                                            key={item.id}
                                            className="border-border rounded-md border p-2 text-sm"
                                        >
                                            <div className="flex flex-wrap items-center gap-2">
                                                <StatusMark
                                                    {...historyStatusMark(
                                                        item.status
                                                    )}
                                                />
                                                <span>
                                                    {historySummary(item)}
                                                </span>
                                                <span className="text-muted-foreground text-xs">
                                                    {formatHistoryTimestamp(
                                                        item.createdAt
                                                    )}
                                                </span>
                                            </div>
                                            <pre className="mt-1 overflow-x-auto font-mono text-xs">
                                                {item.sql}
                                            </pre>
                                            {item.error !== null ? (
                                                <p className="text-fault text-xs">
                                                    {redactCredentials(
                                                        item.error
                                                    )}
                                                </p>
                                            ) : null}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>
                ) : null}
            </Panel>
        </div>
    )
}
