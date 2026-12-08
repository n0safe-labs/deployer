'use client'

import { useState } from 'react'

import type {
    InfisicalSecretsProviderView,
    SecretsProviderHealth,
    SecretsProviderKind,
    VaultSecretsProviderView,
} from '@deployer/bff-contracts/modules/secrets-providers'
import {
    Button,
    ConfirmDialog,
    CopyButton,
    errorMessage,
    Field,
    Form,
    FormActions,
    InlineAlert,
    KeyValueList,
    Panel,
    Select,
    StatusMark,
    Switch,
    Textarea,
    TextInput,
    Time,
} from '@deployer/ui/dashboard'

import {
    useDeleteSecretsProvider,
    useRotateSecretsProvider,
    useSaveSecretsProvider,
    useSecretsProviderKeys,
    useTestSecretsProvider,
} from '@/domains/secrets-providers/hooks'
import {
    providerDeleteConsequence,
    providerDraft,
    providerDraftErrors,
    providerInsecureWarning,
    providerKeyPreviewPathLabel,
    providerPathProblem,
    providerReference,
    providerReferenceExample,
    providerStatusTone,
    providerStatusWord,
    providerTestSummary,
    providerUpdateFromDraft,
    rotationFromDraft,
    type ProviderDraft,
} from '@/domains/secrets-providers/model'

type ProviderView = VaultSecretsProviderView | InfisicalSecretsProviderView

function SecretField({
    label,
    hint,
    error,
    value,
    saved,
    clear,
    onChange,
    onClear,
    placeholder,
}: {
    label: string
    hint: string
    error?: string
    value: string
    saved: boolean
    clear: boolean
    onChange: (value: string) => void
    onClear: (clear: boolean) => void
    placeholder?: string
}) {
    return (
        <div className="space-y-2">
            <Field
                label={label}
                hint={
                    saved
                        ? `${hint} A value is saved; leave this blank to keep it.`
                        : hint
                }
                error={error}
            >
                <TextInput
                    type="password"
                    value={value}
                    onChange={(event) => {
                        onChange(event.target.value)
                    }}
                    disabled={clear}
                    autoComplete="new-password"
                    placeholder={
                        saved ? '•••••••• (saved)' : (placeholder ?? '')
                    }
                />
            </Field>
            {saved ? (
                <Switch
                    checked={clear}
                    onCheckedChange={onClear}
                    label={`Remove the saved ${label.toLowerCase()}`}
                    description="Sends null for this credential. Save after changing it."
                />
            ) : null}
        </div>
    )
}

/**
 * One provider card: the whole-document form, credential rotation, the live
 * connection test, key-name preview and the guarded delete.
 *
 * Mounted with a key per saved document so a save re-seeds it from the redacted
 * read, without a state-sync effect. The preview never receives a value.
 */
export function SecretsProviderCard({
    view,
    status,
    statusError,
    onRetryStatus,
}: {
    view: ProviderView
    status: SecretsProviderHealth | undefined
    statusError: boolean
    onRetryStatus: () => void
}) {
    const kind: SecretsProviderKind = view.type
    const [draft, setDraft] = useState<ProviderDraft>(() => providerDraft(view))
    const [previewPath, setPreviewPath] = useState(kind === 'vault' ? '' : '/')
    const [confirmingDelete, setConfirmingDelete] = useState(false)
    const save = useSaveSecretsProvider()
    const rotate = useRotateSecretsProvider()
    const remove = useDeleteSecretsProvider()
    const test = useTestSecretsProvider()
    const preview = useSecretsProviderKeys()
    const errors = providerDraftErrors(draft)
    const rotation = rotationFromDraft(draft)
    const insecure = providerInsecureWarning(draft)
    const set = (key: string, value: unknown) => {
        setDraft((current) => ({ ...current, [key]: value }))
    }
    const pathProblem = providerPathProblem(previewPath)
    const shownStatus = test.data ?? status

    return (
        <Panel
            title={kind === 'vault' ? 'HashiCorp Vault' : 'Infisical'}
            description={
                kind === 'vault'
                    ? 'KV v2 secrets reachable with a token or AppRole. References look like vault://<mount>/<path>#<field>.'
                    : 'Secrets in one project and environment. References look like infisical://<path>/<key>.'
            }
            meta={
                shownStatus === undefined ? undefined : (
                    <StatusMark
                        tone={providerStatusTone(shownStatus)}
                        word={providerStatusWord(shownStatus)}
                    />
                )
            }
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={test.pending}
                        disabled={!view.configured}
                        onClick={() => {
                            test.mutate(kind)
                        }}
                    >
                        Test connection
                    </Button>
                    {view.configured ? (
                        <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                                setConfirmingDelete(true)
                            }}
                        >
                            Delete
                        </Button>
                    ) : null}
                </div>
            }
            padded
        >
            <div className="space-y-5">
                {view.configError === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title="Stored configuration is unreadable"
                    >
                        {view.configError}
                    </InlineAlert>
                )}
                {statusError ? (
                    <InlineAlert
                        tone="danger"
                        title="Couldn’t read the connection status"
                        action={
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={onRetryStatus}
                            >
                                Try again
                            </Button>
                        }
                    >
                        The runtime did not answer the live probe. The saved
                        configuration is unchanged.
                    </InlineAlert>
                ) : null}
                {shownStatus === undefined ? null : (
                    <InlineAlert
                        tone={shownStatus.ok ? 'info' : 'warn'}
                        title={
                            shownStatus.ok
                                ? 'Connection'
                                : 'The saved configuration cannot connect'
                        }
                    >
                        <span className="flex flex-col gap-1">
                            <span>
                                {providerTestSummary(shownStatus)}
                                {shownStatus.latencyMs === null
                                    ? ''
                                    : ` (${String(shownStatus.latencyMs)} ms)`}
                            </span>
                            {shownStatus.checkedAt === null ? null : (
                                <span>
                                    Checked{' '}
                                    <Time value={shownStatus.checkedAt} />
                                </span>
                            )}
                        </span>
                    </InlineAlert>
                )}

                <Form
                    onSubmit={(event) => {
                        event.preventDefault()
                        const body = providerUpdateFromDraft(draft)
                        if (body !== null) {
                            save.mutate({ provider: kind, body })
                        }
                    }}
                >
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Name"
                            hint="How this provider is named in the console."
                            error={errors.name}
                            required
                        >
                            <TextInput
                                value={draft.name}
                                onChange={(event) => {
                                    set('name', event.target.value)
                                }}
                                autoComplete="off"
                            />
                        </Field>
                        <Switch
                            checked={draft.enabled}
                            onCheckedChange={(checked) => {
                                set('enabled', checked)
                            }}
                            label="Use this provider"
                            description="A disabled provider refuses every reference with a clear deploy failure; it is never treated as a blank secret."
                        />
                    </div>

                    {draft.kind === 'vault' ? (
                        <>
                            <Field
                                label="Address"
                                hint="The Vault origin, for example https://vault.example.com:8200. A path prefix is allowed."
                                error={errors.address}
                                required
                            >
                                <TextInput
                                    value={draft.address}
                                    onChange={(event) => {
                                        set('address', event.target.value)
                                    }}
                                    mono
                                    inputMode="url"
                                    placeholder="https://vault.example.com:8200"
                                    autoComplete="off"
                                />
                            </Field>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field
                                    label="Namespace"
                                    hint="Optional Vault Enterprise namespace."
                                >
                                    <TextInput
                                        value={draft.namespace}
                                        onChange={(event) => {
                                            set('namespace', event.target.value)
                                        }}
                                        autoComplete="off"
                                    />
                                </Field>
                                <Field
                                    label="KV v2 mount"
                                    hint="The mount the reference must name too."
                                    error={errors.mount}
                                    required
                                >
                                    <TextInput
                                        value={draft.mount}
                                        onChange={(event) => {
                                            set('mount', event.target.value)
                                        }}
                                        autoComplete="off"
                                    />
                                </Field>
                            </div>
                            <Field
                                label="Authentication"
                                hint="A token is simplest; AppRole exchanges a role id and secret id for a short-lived token."
                            >
                                <Select
                                    value={draft.authMethod}
                                    onValueChange={(value) => {
                                        set(
                                            'authMethod',
                                            value === 'approle'
                                                ? 'approle'
                                                : 'token'
                                        )
                                    }}
                                    options={[
                                        {
                                            value: 'token',
                                            label: 'Token',
                                        },
                                        {
                                            value: 'approle',
                                            label: 'AppRole',
                                        },
                                    ]}
                                />
                            </Field>
                            {draft.authMethod === 'token' ? (
                                <SecretField
                                    label="Vault token"
                                    hint="A token with read access to the KV v2 data path."
                                    error={errors.token}
                                    value={draft.token}
                                    saved={draft.hasToken}
                                    clear={draft.clearToken}
                                    onChange={(value) => {
                                        set('token', value)
                                    }}
                                    onClear={(clear) => {
                                        set('clearToken', clear)
                                    }}
                                />
                            ) : (
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <Field
                                        label="AppRole role id"
                                        error={errors.roleId}
                                        required
                                    >
                                        <TextInput
                                            value={draft.roleId}
                                            onChange={(event) => {
                                                set(
                                                    'roleId',
                                                    event.target.value
                                                )
                                            }}
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <SecretField
                                        label="AppRole secret id"
                                        hint="The secret half of the AppRole."
                                        error={errors.roleSecretId}
                                        value={draft.roleSecretId}
                                        saved={draft.hasRoleSecretId}
                                        clear={draft.clearRoleSecretId}
                                        onChange={(value) => {
                                            set('roleSecretId', value)
                                        }}
                                        onClear={(clear) => {
                                            set('clearRoleSecretId', clear)
                                        }}
                                    />
                                </div>
                            )}
                        </>
                    ) : (
                        <>
                            <Field
                                label="Site URL"
                                hint="The Infisical origin, for example https://app.infisical.com."
                                error={errors.siteUrl}
                                required
                            >
                                <TextInput
                                    value={draft.siteUrl}
                                    onChange={(event) => {
                                        set('siteUrl', event.target.value)
                                    }}
                                    mono
                                    inputMode="url"
                                    placeholder="https://app.infisical.com"
                                    autoComplete="off"
                                />
                            </Field>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <Field
                                    label="Project id"
                                    hint="The workspace id the secrets belong to."
                                    error={errors.projectId}
                                    required
                                >
                                    <TextInput
                                        value={draft.projectId}
                                        onChange={(event) => {
                                            set('projectId', event.target.value)
                                        }}
                                        autoComplete="off"
                                    />
                                </Field>
                                <Field
                                    label="Environment"
                                    hint="The environment slug, for example prod."
                                    error={errors.environment}
                                    required
                                >
                                    <TextInput
                                        value={draft.environment}
                                        onChange={(event) => {
                                            set(
                                                'environment',
                                                event.target.value
                                            )
                                        }}
                                        autoComplete="off"
                                    />
                                </Field>
                            </div>
                            <Field
                                label="Authentication"
                                hint="Universal auth exchanges a client id and secret; a service token is used directly."
                            >
                                <Select
                                    value={draft.authMethod}
                                    onValueChange={(value) => {
                                        set(
                                            'authMethod',
                                            value === 'service-token'
                                                ? 'service-token'
                                                : 'universal-auth'
                                        )
                                    }}
                                    options={[
                                        {
                                            value: 'universal-auth',
                                            label: 'Universal auth',
                                        },
                                        {
                                            value: 'service-token',
                                            label: 'Service token',
                                        },
                                    ]}
                                />
                            </Field>
                            {draft.authMethod === 'universal-auth' ? (
                                <>
                                    <Field
                                        label="Client id"
                                        error={errors.clientId}
                                        required
                                    >
                                        <TextInput
                                            value={draft.clientId}
                                            onChange={(event) => {
                                                set(
                                                    'clientId',
                                                    event.target.value
                                                )
                                            }}
                                            autoComplete="off"
                                        />
                                    </Field>
                                    <SecretField
                                        label="Client secret"
                                        hint="The universal-auth client secret."
                                        error={errors.clientSecret}
                                        value={draft.clientSecret}
                                        saved={draft.hasClientSecret}
                                        clear={draft.clearClientSecret}
                                        onChange={(value) => {
                                            set('clientSecret', value)
                                        }}
                                        onClear={(clear) => {
                                            set('clearClientSecret', clear)
                                        }}
                                    />
                                </>
                            ) : (
                                <SecretField
                                    label="Service token"
                                    hint="A scoped Infisical service token."
                                    error={errors.serviceToken}
                                    value={draft.serviceToken}
                                    saved={draft.hasServiceToken}
                                    clear={draft.clearServiceToken}
                                    onChange={(value) => {
                                        set('serviceToken', value)
                                    }}
                                    onClear={(clear) => {
                                        set('clearServiceToken', clear)
                                    }}
                                />
                            )}
                        </>
                    )}

                    <div className="space-y-2 rounded-lg border p-4">
                        <div>
                            <p className="text-sm font-medium">TLS trust</p>
                            <p className="text-muted-foreground text-sm">
                                {draft.hasCaCertificate
                                    ? 'A CA bundle is saved. Paste a new PEM to replace it, or remove it.'
                                    : 'Optional. Use it when the provider presents a certificate from a private CA.'}
                            </p>
                        </div>
                        {draft.hasCaCertificate ? (
                            <Switch
                                checked={draft.clearCaCertificate}
                                onCheckedChange={(checked) => {
                                    set('clearCaCertificate', checked)
                                }}
                                label="Remove the saved CA bundle"
                                description="The provider must then be trusted by the system roots."
                            />
                        ) : null}
                        <Field
                            label="CA certificate bundle (PEM)"
                            error={errors.caCertificate}
                        >
                            <Textarea
                                value={draft.caCertificate}
                                onChange={(event) => {
                                    set('caCertificate', event.target.value)
                                }}
                                disabled={draft.clearCaCertificate}
                                mono
                                rows={4}
                                spellCheck={false}
                                placeholder={
                                    draft.hasCaCertificate
                                        ? '-----BEGIN CERTIFICATE----- (saved)'
                                        : '-----BEGIN CERTIFICATE-----'
                                }
                                autoComplete="off"
                            />
                        </Field>
                    </div>

                    {insecure === null ? null : (
                        <InlineAlert tone="warn" title="Plain HTTP">
                            {insecure}
                        </InlineAlert>
                    )}

                    <p className="text-muted-foreground text-sm">
                        Reference example:{' '}
                        <code className="text-foreground font-mono text-xs">
                            {providerReferenceExample(
                                kind,
                                draft.kind === 'vault' ? draft.mount : 'secret'
                            )}
                        </code>
                    </p>

                    {save.error ? (
                        <InlineAlert tone="danger" title="Couldn’t save">
                            {errorMessage(save.error)}
                        </InlineAlert>
                    ) : null}
                    {rotate.error ? (
                        <InlineAlert
                            tone="danger"
                            title="Couldn’t rotate credentials"
                        >
                            {errorMessage(rotate.error)}
                        </InlineAlert>
                    ) : null}

                    <FormActions>
                        <Button
                            type="submit"
                            variant="primary"
                            loading={save.pending}
                        >
                            Save configuration
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            loading={rotate.pending}
                            disabled={rotation === null || !view.configured}
                            onClick={() => {
                                if (rotation !== null) {
                                    rotate.mutate({
                                        provider: kind,
                                        body: rotation,
                                    })
                                }
                            }}
                        >
                            Rotate credentials only
                        </Button>
                    </FormActions>
                </Form>

                <div className="space-y-3 rounded-lg border p-4">
                    <div>
                        <p className="text-sm font-medium">Preview key names</p>
                        <p className="text-muted-foreground text-sm">
                            Reads the provider and lists key names only. Values
                            are never returned, stored or logged.
                        </p>
                    </div>
                    <Field
                        label={providerKeyPreviewPathLabel(kind)}
                        error={
                            previewPath.trim() === ''
                                ? undefined
                                : (pathProblem ?? undefined)
                        }
                    >
                        <TextInput
                            value={previewPath}
                            onChange={(event) => {
                                setPreviewPath(event.target.value)
                            }}
                            mono
                            autoComplete="off"
                        />
                    </Field>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={preview.pending}
                            disabled={!view.configured || pathProblem !== null}
                            onClick={() => {
                                preview.mutate({
                                    provider: kind,
                                    body: { path: previewPath },
                                })
                            }}
                        >
                            List key names
                        </Button>
                        {preview.error ? (
                            <span className="text-destructive text-sm">
                                {errorMessage(preview.error)}
                            </span>
                        ) : null}
                    </div>
                    {preview.data === undefined ? null : (
                        <div className="space-y-2">
                            {preview.data.keys.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No keys at that path.
                                </p>
                            ) : (
                                <ul className="space-y-1">
                                    {preview.data.keys.map((key) => {
                                        const reference = providerReference(
                                            kind,
                                            {
                                                mount:
                                                    draft.kind === 'vault'
                                                        ? draft.mount
                                                        : undefined,
                                                path: previewPath,
                                                key,
                                            }
                                        )
                                        return (
                                            <li
                                                key={key}
                                                className="flex items-center justify-between gap-3"
                                            >
                                                <code className="text-xs break-all">
                                                    {reference}
                                                </code>
                                                <CopyButton
                                                    value={reference}
                                                    label="secret reference"
                                                />
                                            </li>
                                        )
                                    })}
                                </ul>
                            )}
                        </div>
                    )}
                </div>

                {view.configured ? (
                    <KeyValueList
                        items={[
                            {
                                label: 'Saved',
                                value:
                                    view.updatedAt === null ? (
                                        '—'
                                    ) : (
                                        <Time value={view.updatedAt} />
                                    ),
                            },
                            {
                                label: 'Updated by',
                                value: view.updatedBy ?? '—',
                                mono: view.updatedBy !== null,
                            },
                            {
                                label: 'Transport',
                                value: view.insecure ? 'Plain HTTP' : 'TLS',
                            },
                        ]}
                    />
                ) : null}
            </div>

            <ConfirmDialog
                open={confirmingDelete}
                onOpenChange={setConfirmingDelete}
                title={`Delete the ${kind === 'vault' ? 'Vault' : 'Infisical'} provider?`}
                consequence={providerDeleteConsequence(kind)}
                confirmLabel="Delete provider"
                pending={remove.pending}
                onConfirm={() => remove.mutateAsync(kind)}
            />
        </Panel>
    )
}
