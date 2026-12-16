'use client'

import { useState } from 'react'

import type {
    PreviewDependencyBinding,
    PreviewDependencyBindingMode,
    PreviewDependencyBindingSeed,
    PreviewSecretBinding,
    PreviewSecretSource,
    UpsertPreviewDependencyBindingInput,
    UpsertPreviewSecretBindingInput,
} from '@deployer/bff-contracts/modules/previews'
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
    Textarea,
    TextInput,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import {
    SECRET_CLASSIFICATION_LABEL,
    SECRET_CLASSIFICATIONS,
} from '../core/labels'
import {
    usePreviewDependencyBindings,
    usePreviewSecretBindings,
    useRemovePreviewDependencyBinding,
    useRemovePreviewSecretBinding,
    useUpsertPreviewDependencyBinding,
    useUpsertPreviewSecretBinding,
} from '../pr-previews/hooks'
import {
    parseLinkConfigLines,
    PREVIEW_DEPENDENCY_MODE_OPTIONS,
    PREVIEW_DEPENDENCY_SEED_OPTIONS,
    PREVIEW_SECRET_SOURCE_OPTIONS,
    previewDependencyBindingModeLabel,
    previewDependencyBindingSeedLabel,
    previewDependencyBindingTarget,
    previewLinkConfigSummary,
    previewSecretBindingValueLabel,
    previewSecretSourceLabel,
} from '../pr-previews/model'
import { ProtectionBindingsPanel } from './protection-bindings-panel'

function SecretBindingsPanel({ serviceId }: { serviceId: string }) {
    const query = usePreviewSecretBindings(serviceId)
    const upsert = useUpsertPreviewSecretBinding()
    const remove = useRemovePreviewSecretBinding()
    const [key, setKey] = useState('')
    const [source, setSource] = useState<PreviewSecretSource>('literal')
    const [value, setValue] = useState('')
    const [secretRef, setSecretRef] = useState('')
    const [required, setRequired] = useState(false)
    const [classification, setClassification] =
        useState<PreviewSecretBinding['classification']>('secret')
    const [inheritFromBaseline, setInheritFromBaseline] = useState(false)
    const [formError, setFormError] = useState<string | null>(null)
    const [removing, setRemoving] = useState<PreviewSecretBinding | null>(null)

    const rows = query.data?.bindings ?? []
    const error =
        formError ?? (upsert.error ? errorMessage(upsert.error) : null)

    const columns: DataTableColumn<PreviewSecretBinding>[] = [
        {
            id: 'key',
            header: previewCopy.secrets.columns.key,
            primary: true,
            cell: (row) => <span className="font-mono text-xs">{row.key}</span>,
        },
        {
            id: 'source',
            header: previewCopy.secrets.columns.source,
            cell: (row) => previewSecretSourceLabel(row.source),
        },
        {
            id: 'value',
            header: previewCopy.secrets.columns.value,
            cell: (row) => (
                <span className="font-mono text-xs">
                    {previewSecretBindingValueLabel(row)}
                </span>
            ),
        },
        {
            id: 'classification',
            header: previewCopy.secrets.columns.classification,
            cell: (row) =>
                SECRET_CLASSIFICATION_LABEL[row.classification ?? 'secret'],
        },
        {
            id: 'inheritFromBaseline',
            header: previewCopy.secrets.columns.inheritFromBaseline,
            cell: (row) =>
                row.inheritFromBaseline
                    ? previewCopy.common.yes
                    : previewCopy.common.no,
        },
        {
            id: 'required',
            header: previewCopy.secrets.columns.required,
            cell: (row) =>
                row.required ? previewCopy.common.yes : previewCopy.common.no,
        },
        {
            id: 'updated',
            header: previewCopy.secrets.columns.updated,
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
                    {previewCopy.secrets.remove}
                </Button>
            ),
        },
    ]

    const submitSecret = () => {
        if (key.trim() === '') {
            setFormError(previewCopy.secrets.keyRequired)
            return
        }
        setFormError(null)
        const input: UpsertPreviewSecretBindingInput = {
            serviceId,
            key: key.trim(),
            source,
            required,
            classification,
            inheritFromBaseline,
            ...(value === '' ? {} : { value }),
            ...(source === 'literal' ? {} : { secretRef: secretRef.trim() }),
        }
        upsert.mutate(input, {
            onSuccess: () => {
                setKey('')
                setValue('')
                setSecretRef('')
                setRequired(false)
                setClassification('secret')
                setInheritFromBaseline(false)
            },
        })
    }

    return (
        <Panel
            title={previewCopy.secrets.title}
            description={previewCopy.secrets.description}
            padded
        >
            <div className="space-y-4">
                <div className="space-y-3">
                    <h3 className="font-medium">
                        {previewCopy.secrets.formTitle}
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {previewCopy.secrets.formDescription}
                    </p>
                    {source === 'platform-secret' ? (
                        <InlineAlert
                            tone="warn"
                            title={previewCopy.secrets.platformSecretTitle}
                        >
                            {previewCopy.secrets.platformSecretBody}
                        </InlineAlert>
                    ) : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field
                            label={previewCopy.secrets.fields.key.label}
                            hint={previewCopy.secrets.fields.key.hint}
                            required
                        >
                            <TextInput
                                mono
                                value={key}
                                placeholder={
                                    previewCopy.secrets.fields.key.placeholder
                                }
                                onChange={(event) => {
                                    setKey(event.target.value)
                                }}
                            />
                        </Field>
                        <Field label={previewCopy.secrets.fields.source.label}>
                            <Select
                                value={source}
                                onValueChange={(next) => {
                                    setSource(next as PreviewSecretSource)
                                }}
                                options={PREVIEW_SECRET_SOURCE_OPTIONS.map(
                                    (entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    })
                                )}
                            />
                        </Field>
                        {source === 'literal' ? (
                            <Field
                                label={previewCopy.secrets.fields.value.label}
                                hint={previewCopy.secrets.fields.value.hint}
                                optional
                            >
                                <TextInput
                                    type="password"
                                    value={value}
                                    placeholder={
                                        previewCopy.secrets.fields.value
                                            .placeholder
                                    }
                                    autoComplete="off"
                                    onChange={(event) => {
                                        setValue(event.target.value)
                                    }}
                                />
                            </Field>
                        ) : (
                            <Field
                                label={
                                    previewCopy.secrets.fields.secretRef.label
                                }
                                hint={previewCopy.secrets.fields.secretRef.hint}
                                required
                            >
                                <TextInput
                                    mono
                                    value={secretRef}
                                    placeholder={
                                        previewCopy.secrets.fields.secretRef
                                            .placeholder
                                    }
                                    onChange={(event) => {
                                        setSecretRef(event.target.value)
                                    }}
                                />
                            </Field>
                        )}
                        <Field
                            label={
                                previewCopy.secrets.fields.classification.label
                            }
                            hint={
                                previewCopy.secrets.fields.classification
                                    .description
                            }
                        >
                            <Select
                                value={classification}
                                onValueChange={(next) => {
                                    setClassification(
                                        next as PreviewSecretBinding['classification']
                                    )
                                }}
                                options={SECRET_CLASSIFICATIONS.map(
                                    (value) => ({
                                        value,
                                        label: SECRET_CLASSIFICATION_LABEL[
                                            value
                                        ],
                                    })
                                )}
                            />
                        </Field>
                        <div className="flex items-end">
                            <Switch
                                checked={required}
                                onCheckedChange={setRequired}
                                label={
                                    previewCopy.secrets.fields.required.label
                                }
                                description={
                                    previewCopy.secrets.fields.required
                                        .description
                                }
                            />
                        </div>
                        <div className="flex items-end">
                            <Switch
                                checked={inheritFromBaseline}
                                onCheckedChange={setInheritFromBaseline}
                                label={
                                    previewCopy.secrets.fields
                                        .inheritFromBaseline.label
                                }
                                description={
                                    previewCopy.secrets.fields
                                        .inheritFromBaseline.description
                                }
                            />
                        </div>
                    </div>
                    {error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={previewCopy.secrets.errorTitle}
                        >
                            {error}
                        </InlineAlert>
                    )}
                    <div className="flex justify-end">
                        <Button
                            variant="primary"
                            loading={upsert.pending}
                            onClick={submitSecret}
                        >
                            {previewCopy.secrets.submit}
                        </Button>
                    </div>
                </div>

                <DataTable
                    caption={previewCopy.secrets.caption}
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
                    loading={query.isPending}
                    maxHeight="none"
                    error={
                        query.isError && query.data === undefined ? (
                            <ReadError
                                what={previewCopy.secrets.what}
                                onRetry={() => {
                                    void query.refetch()
                                }}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={previewCopy.secrets.emptyTitle}
                            hint={previewCopy.secrets.emptyHint}
                        />
                    }
                />

                <ConfirmDialog
                    open={removing !== null}
                    onOpenChange={(open) => {
                        if (!open) setRemoving(null)
                    }}
                    title={previewCopy.secrets.removeTitle(removing?.key ?? '')}
                    consequence={previewCopy.secrets.removeConsequence}
                    confirmLabel={previewCopy.secrets.removeConfirm}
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

function DependencyBindingsPanel({ serviceId }: { serviceId: string }) {
    const query = usePreviewDependencyBindings(serviceId)
    const upsert = useUpsertPreviewDependencyBinding()
    const remove = useRemovePreviewDependencyBinding()
    const [dependencyKey, setDependencyKey] = useState('')
    const [dependencyServiceId, setDependencyServiceId] = useState('')
    const [mode, setMode] = useState<PreviewDependencyBindingMode>('shared')
    const [seed, setSeed] = useState<PreviewDependencyBindingSeed>('none')
    const [externalUrl, setExternalUrl] = useState('')
    const [linkConfigText, setLinkConfigText] = useState('')
    const [formError, setFormError] = useState<string | null>(null)
    const [removing, setRemoving] = useState<PreviewDependencyBinding | null>(
        null
    )

    const rows = query.data?.bindings ?? []
    const error =
        formError ?? (upsert.error ? errorMessage(upsert.error) : null)

    const columns: DataTableColumn<PreviewDependencyBinding>[] = [
        {
            id: 'dependencyKey',
            header: previewCopy.dependencies.columns.key,
            primary: true,
            cell: (row) => (
                <span className="font-mono text-xs">{row.dependencyKey}</span>
            ),
        },
        {
            id: 'mode',
            header: previewCopy.dependencies.columns.mode,
            cell: (row) => previewDependencyBindingModeLabel(row.mode),
        },
        {
            id: 'seed',
            header: previewCopy.dependencies.columns.seed,
            cell: (row) => previewDependencyBindingSeedLabel(row.seed),
        },
        {
            id: 'target',
            header: previewCopy.dependencies.columns.target,
            cell: (row) => (
                <span className="font-mono text-xs">
                    {previewDependencyBindingTarget(row) ??
                        previewCopy.common.none}
                </span>
            ),
        },
        {
            id: 'linkConfig',
            header: previewCopy.dependencies.columns.linkConfig,
            cell: (row) => (
                <span className="font-mono text-xs">
                    {previewLinkConfigSummary(row) ?? previewCopy.common.none}
                </span>
            ),
        },
        {
            id: 'updated',
            header: previewCopy.dependencies.columns.updated,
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
                    {previewCopy.dependencies.remove}
                </Button>
            ),
        },
    ]

    const submitDependency = () => {
        if (dependencyKey.trim() === '') {
            setFormError(previewCopy.dependencies.keyRequired)
            return
        }
        const parsed = parseLinkConfigLines(linkConfigText)
        if (parsed.error !== null) {
            setFormError(parsed.error)
            return
        }
        setFormError(null)
        const input: UpsertPreviewDependencyBindingInput = {
            serviceId,
            dependencyKey: dependencyKey.trim(),
            mode,
            seed,
            ...(dependencyServiceId.trim() === ''
                ? {}
                : { dependencyServiceId: dependencyServiceId.trim() }),
            ...(externalUrl.trim() === ''
                ? {}
                : { externalUrl: externalUrl.trim() }),
            ...(Object.keys(parsed.config).length === 0
                ? {}
                : { linkConfig: parsed.config }),
        }
        upsert.mutate(input, {
            onSuccess: () => {
                setDependencyKey('')
                setDependencyServiceId('')
                setExternalUrl('')
                setLinkConfigText('')
                setSeed('none')
                setMode('shared')
            },
        })
    }

    return (
        <Panel
            title={previewCopy.dependencies.title}
            description={previewCopy.dependencies.description}
            padded
        >
            <div className="space-y-4">
                <div className="space-y-3">
                    <h3 className="font-medium">
                        {previewCopy.dependencies.formTitle}
                    </h3>
                    <p className="text-muted-foreground text-sm">
                        {previewCopy.dependencies.formDescription}
                    </p>
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Field
                            label={
                                previewCopy.dependencies.fields.dependencyKey
                                    .label
                            }
                            hint={
                                previewCopy.dependencies.fields.dependencyKey
                                    .hint
                            }
                            required
                        >
                            <TextInput
                                mono
                                value={dependencyKey}
                                placeholder={
                                    previewCopy.dependencies.fields
                                        .dependencyKey.placeholder
                                }
                                onChange={(event) => {
                                    setDependencyKey(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label={
                                previewCopy.dependencies.fields
                                    .dependencyServiceId.label
                            }
                            hint={
                                previewCopy.dependencies.fields
                                    .dependencyServiceId.hint
                            }
                            optional
                        >
                            <TextInput
                                mono
                                value={dependencyServiceId}
                                placeholder={
                                    previewCopy.dependencies.fields
                                        .dependencyServiceId.placeholder
                                }
                                onChange={(event) => {
                                    setDependencyServiceId(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label={previewCopy.dependencies.fields.mode.label}
                        >
                            <Select
                                value={mode}
                                onValueChange={(next) => {
                                    setMode(
                                        next as PreviewDependencyBindingMode
                                    )
                                }}
                                options={PREVIEW_DEPENDENCY_MODE_OPTIONS.map(
                                    (entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    })
                                )}
                            />
                        </Field>
                        <Field
                            label={previewCopy.dependencies.fields.seed.label}
                        >
                            <Select
                                value={seed}
                                onValueChange={(next) => {
                                    setSeed(
                                        next as PreviewDependencyBindingSeed
                                    )
                                }}
                                options={PREVIEW_DEPENDENCY_SEED_OPTIONS.map(
                                    (entry) => ({
                                        value: entry.value,
                                        label: entry.label,
                                    })
                                )}
                            />
                        </Field>
                        <Field
                            label={
                                previewCopy.dependencies.fields.externalUrl
                                    .label
                            }
                            hint={
                                previewCopy.dependencies.fields.externalUrl.hint
                            }
                            optional
                        >
                            <TextInput
                                mono
                                value={externalUrl}
                                placeholder={
                                    previewCopy.dependencies.fields.externalUrl
                                        .placeholder
                                }
                                onChange={(event) => {
                                    setExternalUrl(event.target.value)
                                }}
                            />
                        </Field>
                        <Field
                            label={
                                previewCopy.dependencies.fields.linkConfig.label
                            }
                            hint={
                                previewCopy.dependencies.fields.linkConfig.hint
                            }
                            optional
                        >
                            <Textarea
                                mono
                                rows={3}
                                value={linkConfigText}
                                placeholder={
                                    previewCopy.dependencies.fields.linkConfig
                                        .placeholder
                                }
                                onChange={(event) => {
                                    setLinkConfigText(event.target.value)
                                }}
                            />
                        </Field>
                    </div>
                    {error === null ? null : (
                        <InlineAlert
                            tone="danger"
                            title={previewCopy.dependencies.errorTitle}
                        >
                            {error}
                        </InlineAlert>
                    )}
                    <div className="flex justify-end">
                        <Button
                            variant="primary"
                            loading={upsert.pending}
                            onClick={submitDependency}
                        >
                            {previewCopy.dependencies.submit}
                        </Button>
                    </div>
                </div>

                <DataTable
                    caption={previewCopy.dependencies.caption}
                    rows={rows}
                    getRowId={(row) => row.id}
                    columns={columns}
                    loading={query.isPending}
                    maxHeight="none"
                    error={
                        query.isError && query.data === undefined ? (
                            <ReadError
                                what={previewCopy.dependencies.what}
                                onRetry={() => {
                                    void query.refetch()
                                }}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title={previewCopy.dependencies.emptyTitle}
                            hint={previewCopy.dependencies.emptyHint}
                        />
                    }
                />

                <ConfirmDialog
                    open={removing !== null}
                    onOpenChange={(open) => {
                        if (!open) setRemoving(null)
                    }}
                    title={previewCopy.dependencies.removeTitle(
                        removing?.dependencyKey ?? ''
                    )}
                    consequence={previewCopy.dependencies.removeConsequence}
                    confirmLabel={previewCopy.dependencies.removeConfirm}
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

/** Preview-scoped secret, dependency and protection bindings for one service. */
export function PreviewBindingsPanels({ serviceId }: { serviceId: string }) {
    return (
        <div className="space-y-4">
            <SecretBindingsPanel serviceId={serviceId} />
            <DependencyBindingsPanel serviceId={serviceId} />
            <ProtectionBindingsPanel serviceId={serviceId} />
        </div>
    )
}
