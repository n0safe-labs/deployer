'use client'

import { KeyRound, Plus, RefreshCw } from 'lucide-react'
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
    SkeletonRows,
    StatusMark,
    Switch,
    TextInput,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import type { SsoProviderView } from '@deployer/bff-contracts/modules/identity-sso'

import { DevicesPanel } from '@/domains/identity-security/components/devices-panel'
import { MfaPolicyPanel } from './_components/mfa-policy-panel'
import { PasswordPanel } from '@/domains/identity-security/components/password-panel'

import {
    useCreateScimToken,
    useCreateSsoProvider,
    useDeleteSsoProvider,
    useProbeSsoDiscovery,
    useRevokeScimToken,
    useScimTokens,
    useSsoProviders,
    useUpdateSsoProvider,
} from '@/domains/identity-sso/hooks'

/** Comma / newline separated domains, normalized the way the service normalizes them. */
function domainsOf(value: string): string[] {
    return value
        .split(/[\s,]+/)
        .map((entry) => entry.trim().toLowerCase().replace(/^@/, ''))
        .filter((entry) => entry !== '')
}

/** `group=role` lines. */
function mappingsOf(value: string): { value: string; role: string }[] {
    return value
        .split(/\n/)
        .map((line) => line.trim())
        .filter((line) => line.includes('='))
        .map((line) => {
            const [claim, role] = line.split('=', 2)
            return { value: (claim ?? '').trim(), role: (role ?? '').trim() }
        })
        .filter((entry) => entry.value !== '' && entry.role !== '')
}

/** The provider save error as the operator sees it; a non-Error is the API's own refusal. */
function messageOf(error: unknown): string {
    return error instanceof Error
        ? error.message
        : 'The API refused the provider.'
}

interface FormState {
    providerId: string
    name: string
    kind: 'oidc' | 'oauth2'
    discoveryUrl: string
    authorizationUrl: string
    tokenUrl: string
    userInfoUrl: string
    clientId: string
    clientSecret: string
    emailDomains: string
    groupClaim: string
    roleMappings: string
    defaultRole: string
    jitProvisioning: boolean
    enabled: boolean
}

const EMPTY: FormState = {
    providerId: '',
    name: '',
    kind: 'oidc',
    discoveryUrl: '',
    authorizationUrl: '',
    tokenUrl: '',
    userInfoUrl: '',
    clientId: '',
    clientSecret: '',
    emailDomains: '',
    groupClaim: 'groups',
    roleMappings: '',
    defaultRole: '',
    jitProvisioning: true,
    enabled: true,
}

function providerToForm(provider: SsoProviderView): FormState {
    return {
        providerId: provider.providerId,
        name: provider.name,
        kind: provider.kind,
        discoveryUrl: provider.discoveryUrl ?? '',
        authorizationUrl: provider.authorizationUrl ?? '',
        tokenUrl: provider.tokenUrl ?? '',
        userInfoUrl: provider.userInfoUrl ?? '',
        clientId: provider.clientId,
        clientSecret: '',
        emailDomains: provider.emailDomains.join(', '),
        groupClaim: provider.groupClaim,
        roleMappings: provider.roleMappings
            .map((mapping) => `${mapping.value}=${mapping.role}`)
            .join('\n'),
        defaultRole: provider.defaultRole ?? '',
        jitProvisioning: provider.jitProvisioning,
        enabled: provider.enabled,
    }
}

/**
 * Enterprise authentication settings (`SEC-080`, `SEC-081`).
 *
 * A provider is configuration for the AUTH runtime, which reads it at boot: a save here changes the row and says so
 * (`restartRequired`), rather than pretending the running process re-registered an OAuth client. The client secret is
 * write-only — the form shows `hasClientSecret`, and leaving the field blank keeps the stored one.
 */
export default function AuthenticationSettingsPage() {
    const providers = useSsoProviders()
    const create = useCreateSsoProvider()
    const update = useUpdateSsoProvider()
    const remove = useDeleteSsoProvider()
    const probe = useProbeSsoDiscovery()
    const tokens = useScimTokens()
    const createToken = useCreateScimToken()
    const revokeToken = useRevokeScimToken()

    const [form, setForm] = useState<FormState>(EMPTY)
    const [editing, setEditing] = useState<SsoProviderView | null>(null)
    const [deleting, setDeleting] = useState<SsoProviderView | null>(null)
    const [tokenName, setTokenName] = useState('')
    const [issuedToken, setIssuedToken] = useState<string | null>(null)
    const [revoking, setRevoking] = useState<string | null>(null)

    const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
        setForm((current) => ({ ...current, [key]: value }))
    }

    const reset = () => {
        setForm(EMPTY)
        setEditing(null)
        probe.reset()
    }

    const submit = () => {
        const body = {
            providerId: form.providerId,
            name: form.name,
            kind: form.kind,
            discoveryUrl:
                form.discoveryUrl.trim() === ''
                    ? null
                    : form.discoveryUrl.trim(),
            authorizationUrl:
                form.authorizationUrl.trim() === ''
                    ? null
                    : form.authorizationUrl.trim(),
            tokenUrl: form.tokenUrl.trim() === '' ? null : form.tokenUrl.trim(),
            userInfoUrl:
                form.userInfoUrl.trim() === '' ? null : form.userInfoUrl.trim(),
            clientId: form.clientId,
            ...(form.clientSecret === ''
                ? {}
                : { clientSecret: form.clientSecret }),
            emailDomains: domainsOf(form.emailDomains),
            groupClaim: form.groupClaim || 'groups',
            roleMappings: mappingsOf(form.roleMappings),
            defaultRole:
                form.defaultRole.trim() === '' ? null : form.defaultRole.trim(),
            jitProvisioning: form.jitProvisioning,
            enabled: form.enabled,
        }
        if (editing === null) {
            create.mutate(body, { onSuccess: reset })
        } else {
            update.mutate({ id: editing.id, body }, { onSuccess: reset })
        }
    }

    const data = providers.data
    const canSubmit =
        form.providerId.trim() !== '' &&
        form.name.trim() !== '' &&
        form.clientId.trim() !== '' &&
        (editing !== null || form.clientSecret.trim() !== '')

    return (
        <PageFrame>
            <PageHeader
                title="Authentication"
                description="Single sign-on providers and the SCIM token your identity provider provisions accounts with."
                actions={
                    <Button
                        variant="secondary"
                        loading={providers.isFetching}
                        onClick={() => void providers.refetch()}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />

            {data?.restartRequired === true ? (
                <InlineAlert tone="warn" title="Restart to apply">
                    Providers are registered when the auth runtime starts. The
                    saved rows below are used after the API restarts; password,
                    passkey and two-factor sign-in stay available meanwhile.
                </InlineAlert>
            ) : null}

            <PasswordPanel />
            <DevicesPanel />

            {providers.isError && data === undefined ? (
                <ReadError
                    what="the SSO providers"
                    onRetry={() => void providers.refetch()}
                />
            ) : providers.isPending && data === undefined ? (
                <SkeletonRows rows={4} />
            ) : (
                <div className="grid gap-4 lg:grid-cols-2">
                    <MfaPolicyPanel />
                    <Panel
                        title="Single sign-on"
                        description="OIDC discovery or explicit OAuth endpoints. One provider can own an email domain; a provider with no domains is the catch-all."
                        padded
                    >
                        <div className="space-y-4">
                            {data?.items.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No identity provider yet. Password, passkey
                                    and two-factor sign-in work without one.
                                </p>
                            ) : (
                                <ul className="divide-y">
                                    {data?.items.map((provider) => (
                                        <li
                                            key={provider.id}
                                            className="flex flex-wrap items-center justify-between gap-3 py-3"
                                        >
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-medium">
                                                        {provider.name}
                                                    </span>
                                                    <StatusMark
                                                        tone={
                                                            provider.enabled
                                                                ? 'live'
                                                                : 'idle'
                                                        }
                                                        word={
                                                            provider.enabled
                                                                ? 'Enabled'
                                                                : 'Disabled'
                                                        }
                                                    />
                                                </div>
                                                <p className="text-muted-foreground truncate text-sm">
                                                    {provider.providerId}
                                                    {provider.emailDomains
                                                        .length === 0
                                                        ? ' · catch-all'
                                                        : ` · ${provider.emailDomains.join(', ')}`}
                                                </p>
                                            </div>
                                            <div className="flex gap-2">
                                                <Button
                                                    variant="quiet"
                                                    size="sm"
                                                    onClick={() => {
                                                        setEditing(provider)
                                                        setForm(
                                                            providerToForm(
                                                                provider
                                                            )
                                                        )
                                                    }}
                                                >
                                                    Edit
                                                </Button>
                                                <Button
                                                    variant="quiet"
                                                    size="sm"
                                                    onClick={() => {
                                                        setDeleting(provider)
                                                    }}
                                                >
                                                    Delete
                                                </Button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </Panel>

                    <Panel
                        title={
                            editing === null
                                ? 'Add a provider'
                                : `Edit ${editing.name}`
                        }
                        description="The client secret is stored sealed and never read back. Leave it blank when editing to keep the current one."
                        padded
                    >
                        <div className="space-y-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field
                                    label="Provider id"
                                    required
                                    hint="Lowercase slug; also the callback path."
                                >
                                    <TextInput
                                        value={form.providerId}
                                        disabled={editing !== null}
                                        onChange={(event) => {
                                            set(
                                                'providerId',
                                                event.target.value
                                            )
                                        }}
                                        placeholder="acme-okta"
                                    />
                                </Field>
                                <Field label="Display name" required>
                                    <TextInput
                                        value={form.name}
                                        onChange={(event) => {
                                            set('name', event.target.value)
                                        }}
                                        placeholder="Acme Okta"
                                    />
                                </Field>
                            </div>
                            <Field label="Kind">
                                <Select
                                    value={form.kind}
                                    onValueChange={(value) => {
                                        set('kind', value as 'oidc' | 'oauth2')
                                    }}
                                    options={[
                                        {
                                            value: 'oidc',
                                            label: 'OIDC (discovery)',
                                        },
                                        {
                                            value: 'oauth2',
                                            label: 'OAuth 2.0 (manual endpoints)',
                                        },
                                    ]}
                                />
                            </Field>
                            <Field
                                label="Discovery URL"
                                hint="https only. The API checks it against the platform SSRF guard before fetching."
                            >
                                <div className="flex gap-2">
                                    <TextInput
                                        value={form.discoveryUrl}
                                        onChange={(event) => {
                                            set(
                                                'discoveryUrl',
                                                event.target.value
                                            )
                                        }}
                                        placeholder="https://idp.example.com/.well-known/openid-configuration"
                                    />
                                    <Button
                                        variant="secondary"
                                        loading={probe.isPending}
                                        disabled={
                                            form.discoveryUrl.trim() === ''
                                        }
                                        onClick={() => {
                                            probe.mutate(
                                                form.discoveryUrl.trim()
                                            )
                                        }}
                                    >
                                        Check
                                    </Button>
                                </div>
                            </Field>
                            {probe.data ? (
                                <InlineAlert
                                    tone="info"
                                    title="Discovery looks usable"
                                >
                                    Issuer {probe.data.issuer} · id tokens{' '}
                                    {probe.data.supportsIdToken
                                        ? 'verifiable'
                                        : 'not advertised'}
                                </InlineAlert>
                            ) : probe.error ? (
                                <InlineAlert
                                    tone="danger"
                                    title="Discovery refused"
                                >
                                    {probe.error instanceof Error
                                        ? probe.error.message
                                        : 'The discovery document could not be read.'}
                                </InlineAlert>
                            ) : null}
                            {form.kind === 'oauth2' ? (
                                <div className="grid gap-3 sm:grid-cols-2">
                                    <Field label="Authorization URL">
                                        <TextInput
                                            value={form.authorizationUrl}
                                            onChange={(event) => {
                                                set(
                                                    'authorizationUrl',
                                                    event.target.value
                                                )
                                            }}
                                        />
                                    </Field>
                                    <Field label="Token URL">
                                        <TextInput
                                            value={form.tokenUrl}
                                            onChange={(event) => {
                                                set(
                                                    'tokenUrl',
                                                    event.target.value
                                                )
                                            }}
                                        />
                                    </Field>
                                </div>
                            ) : null}
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field label="Client id" required>
                                    <TextInput
                                        value={form.clientId}
                                        onChange={(event) => {
                                            set('clientId', event.target.value)
                                        }}
                                    />
                                </Field>
                                <Field
                                    label="Client secret"
                                    required={editing === null}
                                    hint={
                                        editing?.hasClientSecret === true
                                            ? 'A secret is stored. Leave blank to keep it.'
                                            : undefined
                                    }
                                >
                                    <TextInput
                                        type="password"
                                        value={form.clientSecret}
                                        onChange={(event) => {
                                            set(
                                                'clientSecret',
                                                event.target.value
                                            )
                                        }}
                                        autoComplete="new-password"
                                    />
                                </Field>
                            </div>
                            <Field
                                label="Email domains"
                                hint="Comma separated. Empty means this provider is the catch-all."
                            >
                                <TextInput
                                    value={form.emailDomains}
                                    onChange={(event) => {
                                        set('emailDomains', event.target.value)
                                    }}
                                    placeholder="acme.com, acme.test"
                                />
                            </Field>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field
                                    label="Group claim"
                                    hint="e.g. groups, roles, cognito:groups"
                                >
                                    <TextInput
                                        value={form.groupClaim}
                                        onChange={(event) => {
                                            set(
                                                'groupClaim',
                                                event.target.value
                                            )
                                        }}
                                    />
                                </Field>
                                <Field
                                    label="Default role"
                                    hint="Used when no mapping matches."
                                >
                                    <TextInput
                                        value={form.defaultRole}
                                        onChange={(event) => {
                                            set(
                                                'defaultRole',
                                                event.target.value
                                            )
                                        }}
                                        placeholder="user"
                                    />
                                </Field>
                            </div>
                            <Field
                                label="Group → role"
                                hint="One per line: group=role. First match wins."
                            >
                                <Textarea
                                    rows={3}
                                    value={form.roleMappings}
                                    onChange={(event) => {
                                        set('roleMappings', event.target.value)
                                    }}
                                    placeholder={
                                        'acme-ops=operator\nacme-admins=admin'
                                    }
                                />
                            </Field>
                            <div className="flex flex-wrap gap-6">
                                <Switch
                                    checked={form.jitProvisioning}
                                    onCheckedChange={(value) => {
                                        set('jitProvisioning', value)
                                    }}
                                    label="Create accounts on first sign-in"
                                />
                                <Switch
                                    checked={form.enabled}
                                    onCheckedChange={(value) => {
                                        set('enabled', value)
                                    }}
                                    label="Enabled"
                                />
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    variant="primary"
                                    loading={
                                        create.isPending || update.isPending
                                    }
                                    disabled={!canSubmit}
                                    onClick={submit}
                                >
                                    <Plus aria-hidden />
                                    {editing === null
                                        ? 'Add provider'
                                        : 'Save provider'}
                                </Button>
                                {editing === null ? null : (
                                    <Button variant="quiet" onClick={reset}>
                                        Cancel
                                    </Button>
                                )}
                            </div>
                            {(create.error ?? update.error) ? (
                                <InlineAlert
                                    tone="danger"
                                    title="Could not save"
                                >
                                    {messageOf(create.error ?? update.error)}
                                </InlineAlert>
                            ) : null}
                        </div>
                    </Panel>

                    <Panel
                        title="SCIM provisioning"
                        description="A hashed bearer token for /scim/v2. The raw value is shown once; revoke it here when the IdP integration is removed."
                        padded
                    >
                        <div className="space-y-4">
                            <Field
                                label="Token name"
                                hint="Name it after the IdP, so it can be revoked deliberately."
                            >
                                <div className="flex gap-2">
                                    <TextInput
                                        value={tokenName}
                                        onChange={(event) => {
                                            setTokenName(event.target.value)
                                        }}
                                        placeholder="Okta production"
                                    />
                                    <Button
                                        variant="primary"
                                        loading={createToken.isPending}
                                        disabled={tokenName.trim() === ''}
                                        onClick={() => {
                                            createToken.mutate(
                                                tokenName.trim(),
                                                {
                                                    onSuccess: (issued) => {
                                                        setIssuedToken(
                                                            issued.token
                                                        )
                                                        setTokenName('')
                                                    },
                                                }
                                            )
                                        }}
                                    >
                                        <KeyRound aria-hidden />
                                        Mint
                                    </Button>
                                </div>
                            </Field>
                            {issuedToken === null ? null : (
                                <InlineAlert
                                    tone="warn"
                                    title="Copy this token now"
                                >
                                    <span className="break-all font-mono text-xs">
                                        {issuedToken}
                                    </span>
                                </InlineAlert>
                            )}
                            <ul className="divide-y">
                                {tokens.data?.items.map((token) => (
                                    <li
                                        key={token.id}
                                        className="flex items-center justify-between gap-3 py-2 text-sm"
                                    >
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span>{token.name}</span>
                                                <StatusMark
                                                    tone={
                                                        token.active
                                                            ? 'live'
                                                            : 'idle'
                                                    }
                                                    word={
                                                        token.active
                                                            ? 'Active'
                                                            : 'Revoked'
                                                    }
                                                />
                                            </div>
                                            <p className="text-muted-foreground text-xs">
                                                Created{' '}
                                                <Time value={token.createdAt} />
                                                {token.lastUsedAt === null
                                                    ? ' · never used'
                                                    : ' · used'}
                                            </p>
                                        </div>
                                        {token.active ? (
                                            <Button
                                                variant="quiet"
                                                size="sm"
                                                onClick={() => {
                                                    setRevoking(token.id)
                                                }}
                                            >
                                                Revoke
                                            </Button>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                            {tokens.data?.items.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    No SCIM token yet. Minting one requires
                                    settings:manage.
                                </p>
                            ) : null}
                        </div>
                    </Panel>
                </div>
            )}

            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title={`Delete ${deleting?.name ?? 'this provider'}?`}
                consequence="Accounts already linked keep their identity, but nobody can sign in through this provider again until it is re-added."
                confirmLabel="Delete provider"
                pending={remove.isPending}
                onConfirm={() =>
                    deleting === null
                        ? undefined
                        : remove.mutateAsync(deleting.id).then(() => {
                              if (editing?.id === deleting.id) reset()
                              setDeleting(null)
                          })
                }
            />
            <ConfirmDialog
                open={revoking !== null}
                onOpenChange={(open) => {
                    if (!open) setRevoking(null)
                }}
                title="Revoke this SCIM token?"
                consequence="The identity provider stops provisioning immediately. Mint a replacement and update the IdP."
                confirmLabel="Revoke token"
                pending={revokeToken.isPending}
                onConfirm={() =>
                    revoking === null
                        ? undefined
                        : revokeToken.mutateAsync(revoking).then(() => {
                              setRevoking(null)
                          })
                }
            />
        </PageFrame>
    )
}
