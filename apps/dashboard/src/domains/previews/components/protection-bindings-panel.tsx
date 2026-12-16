'use client'

import { useState } from 'react'

import type { PreviewProtectionBinding } from '@deployer/bff-contracts/modules/previews'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    errorMessage,
    Field,
    InlineAlert,
    Panel,
    ReadError,
    Select,
    Switch,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import {
    buildPreviewProtectionBindingInput,
    PREVIEW_PROTECTION_MODE_OPTIONS,
    PREVIEW_PROTECTION_TOKEN_STATUS_OPTIONS,
    previewProtectionModeLabel,
    previewProtectionTokenLabel,
    type PreviewProtectionMode,
    type PreviewProtectionTokenStatus,
} from '../core/protection-bindings'
import {
    usePreviewProtectionBindings,
    useRemovePreviewProtectionBinding,
    useUpsertPreviewProtectionBinding,
} from '../hooks/protection-bindings'

export function ProtectionBindingsPanel({ serviceId }: { serviceId: string }) {
    const query = usePreviewProtectionBindings(serviceId)
    const upsert = useUpsertPreviewProtectionBinding()
    const remove = useRemovePreviewProtectionBinding()
    const [mode, setMode] = useState<PreviewProtectionMode>('sign-in')
    const [authProviderRef, setAuthProviderRef] = useState('')
    const [middlewareDefinitionId, setMiddlewareDefinitionId] = useState('')
    const [routerName, setRouterName] = useState('')
    const [token, setToken] = useState('')
    const [tokenStatus, setTokenStatus] =
        useState<PreviewProtectionTokenStatus>('active')
    const [enabled, setEnabled] = useState(true)
    const [formError, setFormError] = useState<string | null>(null)
    const [removing, setRemoving] = useState<PreviewProtectionBinding | null>(
        null
    )

    const rows = query.data?.bindings ?? []
    const error =
        formError ?? (upsert.error ? errorMessage(upsert.error) : null)

    const columns: DataTableColumn<PreviewProtectionBinding>[] = [
        {
            id: 'mode',
            header: previewCopy.protection.columns.mode,
            primary: true,
            cell: (row) => previewProtectionModeLabel(row.mode),
        },
        {
            id: 'authProvider',
            header: previewCopy.protection.columns.authProvider,
            cell: (row) => (
                <span className="font-mono text-xs">
                    {row.authProviderRef ?? previewCopy.common.none}
                </span>
            ),
        },
        {
            id: 'middleware',
            header: previewCopy.protection.columns.middleware,
            cell: (row) => (
                <span className="font-mono text-xs">{row.middlewareName}</span>
            ),
        },
        {
            id: 'router',
            header: previewCopy.protection.columns.router,
            cell: (row) => (
                <span className="font-mono text-xs">{row.routerName}</span>
            ),
        },
        {
            id: 'token',
            header: previewCopy.protection.columns.token,
            cell: (row) => previewProtectionTokenLabel(row),
        },
        {
            id: 'enabled',
            header: previewCopy.protection.columns.enabled,
            cell: (row) =>
                row.enabled ? previewCopy.common.yes : previewCopy.common.no,
        },
        {
            id: 'updated',
            header: previewCopy.protection.columns.updated,
            cell: (row) => <Time value={row.updatedAt} />,
        },
        {
            id: 'actions',
            header: '',
            align: 'end',
            cell: (row) => (
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                        setRemoving(row)
                    }}
                >
                    {previewCopy.protection.remove}
                </Button>
            ),
        },
    ]

    const submitProtection = () => {
        const built = buildPreviewProtectionBindingInput(serviceId, {
            mode,
            authProviderRef,
            middlewareDefinitionId,
            routerName,
            token,
            tokenStatus,
            enabled,
        })
        if (built.error !== null) {
            setFormError(built.error)
            return
        }
        setFormError(null)
        upsert.mutate(built.input, {
            onSuccess: () => {
                setAuthProviderRef('')
                setMiddlewareDefinitionId('')
                setRouterName('')
                setToken('')
                setTokenStatus('active')
                setEnabled(true)
            },
        })
    }

    return (
        <Panel
            title={previewCopy.protection.title}
            description={previewCopy.protection.description}
            padded
        >
            <div className="space-y-4">
                <div className="space-y-3">
                    <h3 className="font-medium">
                        {previewCopy.protection.formTitle}
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {previewCopy.protection.formDescription}
                    </p>
                    <InlineAlert
                        tone="info"
                        title={previewCopy.protection.noticeTitle}
                    >
                        {previewCopy.protection.noticeBody}
                    </InlineAlert>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field label={previewCopy.protection.fields.mode.label}>
                            <Select
                                value={mode}
                                onValueChange={(next) => {
                                    setMode(next as PreviewProtectionMode)
                                }}
                                options={PREVIEW_PROTECTION_MODE_OPTIONS.map(
                                    (entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    })
                                )}
                            />
                        </Field>
                        <Field
                            label={
                                previewCopy.protection.fields.authProviderRef
                                    .label
                            }
                            hint={
                                previewCopy.protection.fields.authProviderRef
                                    .hint
                            }
                            required={mode === 'sign-in'}
                            optional={mode === 'token'}
                        >
                            <TextInput
                                mono
                                value={authProviderRef}
                                placeholder={
                                    previewCopy.protection.fields
                                        .authProviderRef.placeholder
                                }
                                onChange={(event) => {
                                    setAuthProviderRef(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label={
                                previewCopy.protection.fields
                                    .middlewareDefinitionId.label
                            }
                            hint={
                                previewCopy.protection.fields
                                    .middlewareDefinitionId.hint
                            }
                            required
                        >
                            <TextInput
                                mono
                                value={middlewareDefinitionId}
                                placeholder={
                                    previewCopy.protection.fields
                                        .middlewareDefinitionId.placeholder
                                }
                                onChange={(event) => {
                                    setMiddlewareDefinitionId(
                                        event.target.value
                                    )
                                }}
                            />
                        </Field>
                        <Field
                            label={
                                previewCopy.protection.fields.routerName.label
                            }
                            hint={previewCopy.protection.fields.routerName.hint}
                            optional
                        >
                            <TextInput
                                mono
                                value={routerName}
                                placeholder={
                                    previewCopy.protection.fields.routerName
                                        .placeholder
                                }
                                onChange={(event) => {
                                    setRouterName(event.target.value)
                                }}
                            />
                        </Field>
                        {mode === 'token' ? (
                            <>
                                <Field
                                    label={
                                        previewCopy.protection.fields.token
                                            .label
                                    }
                                    hint={
                                        previewCopy.protection.fields.token.hint
                                    }
                                    optional
                                >
                                    <TextInput
                                        type="password"
                                        value={token}
                                        placeholder={
                                            previewCopy.protection.fields.token
                                                .placeholder
                                        }
                                        autoComplete="off"
                                        onChange={(event) => {
                                            setToken(event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label={
                                        previewCopy.protection.fields
                                            .tokenStatus.label
                                    }
                                    hint={
                                        previewCopy.protection.fields
                                            .tokenStatus.description
                                    }
                                >
                                    <Select
                                        value={tokenStatus}
                                        onValueChange={(next) => {
                                            setTokenStatus(
                                                next as PreviewProtectionTokenStatus
                                            )
                                        }}
                                        options={PREVIEW_PROTECTION_TOKEN_STATUS_OPTIONS.map(
                                            (entry) => ({
                                                value: entry.value,
                                                label: entry.label,
                                            })
                                        )}
                                    />
                                </Field>
                            </>
                        ) : null}
                        <div className="flex items-end">
                            <Switch
                                checked={enabled}
                                onCheckedChange={setEnabled}
                                label={
                                    previewCopy.protection.fields.enabled.label
                                }
                                description={
                                    previewCopy.protection.fields.enabled
                                        .description
                                }
                            />
                        </div>
                    </div>
                    {error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={previewCopy.protection.errorTitle}
                        >
                            {error}
                        </InlineAlert>
                    )}
                    <div className="flex justify-end">
                        <Button
                            variant="primary"
                            loading={upsert.pending}
                            onClick={submitProtection}
                        >
                            {previewCopy.protection.submit}
                        </Button>
                    </div>
                </div>

                <DataTable
                    caption={previewCopy.protection.caption}
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
                    loading={query.isPending}
                    maxHeight="none"
                    error={
                        query.isError && query.data === undefined ? (
                            <ReadError
                                what={previewCopy.protection.what}
                                onRetry={() => {
                                    void query.refetch()
                                }}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={previewCopy.protection.emptyTitle}
                            hint={previewCopy.protection.emptyHint}
                        />
                    }
                />

                <ConfirmDialog
                    open={removing !== null}
                    onOpenChange={(open) => {
                        if (!open) setRemoving(null)
                    }}
                    title={previewCopy.protection.removeTitle(
                        removing === null
                            ? ''
                            : previewProtectionModeLabel(removing.mode)
                    )}
                    consequence={previewCopy.protection.removeConsequence}
                    confirmLabel={previewCopy.protection.removeConfirm}
                    pending={remove.pending}
                    onConfirm={() =>
                        removing === null
                            ? undefined
                            : remove.mutateAsync(removing.id)
                    }
                />
            </div>
        </Panel>
    )
}
