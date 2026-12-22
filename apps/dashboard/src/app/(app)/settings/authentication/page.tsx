'use client'

import { KeyRound, Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import {
    Button,
    ConfirmDialog,
    CopyButton,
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
import { SCIM_GROUPS_COPY } from '@/domains/identity-sso/models/scim-groups-model'
import {
    attributeMappingOf,
    attributeMappingToText,
    canSubmitSsoForm,
    domainsOf,
    emailDomainsError,
    type SsoFormModel,
} from '@/domains/identity-sso/models/sso-status-model'
import { useSsoProviders } from '@/domains/identity-sso/hooks'

import { MfaPolicyPanel } from './_components/mfa-policy-panel'
import { OrganizationMfaPolicyPanel } from './_components/organization-mfa-policy-panel'
import { PasswordPanel } from '@/domains/identity-security/components/password-panel'
import { ScimGroupsPanel } from './_components/scim-groups-panel'
import { SsoDomainsPanel } from './_components/sso-domains-panel'
import { SsoRuntimePanel } from './_components/sso-runtime-panel'

import {
    useCreateScimToken,
    useCreateSsoProvider,
    useDeleteSsoProvider,
    useProbeSsoDiscovery,
    useRevokeScimToken,
    useScimTokens,
    useUpdateSsoProvider,
} from '@/domains/identity-sso/hooks'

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

interface FormState extends SsoFormModel {
    idpCertificatesText: string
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
    metadataUrl: '',
    idpEntityId: '',
    idpSsoUrl: '',
    idpSloUrl: '',
    idpCertificatePem: '',
    idpCertificates: [],
    idpCertificatesText: '',
    spEntityId: '',
    nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress',
    attributeMapping: '',
    signRequests: false,
    spPrivateKey: '',
    wantAssertionsSigned: true,
    wantResponseSigned: false,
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
        clientId: provider.clientId ?? '',
        clientSecret: '',
        metadataUrl: provider.metadataUrl ?? '',
        idpEntityId: provider.idpEntityId ?? '',
        idpSsoUrl: provider.idpSsoUrl ?? '',
        idpSloUrl: provider.idpSloUrl ?? '',
        idpCertificatePem: provider.idpCertificatePem ?? '',
        idpCertificates: [...provider.idpCertificates],
        idpCertificatesText: provider.idpCertificates.join('\n\n'),
        spEntityId: provider.spEntityId ?? '',
        nameIdFormat: provider.nameIdFormat,
        attributeMapping: attributeMappingToText(provider.attributeMapping),
        signRequests: provider.signRequests,
        spPrivateKey: '',
        wantAssertionsSigned: provider.wantAssertionsSigned,
        wantResponseSigned: provider.wantResponseSigned,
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
 * A provider is configuration for the AUTH runtime, which reads it at boot. A save changes the persisted row and bumps
 * the catalogue revision; the runtime panel reports honestly whether a reload applied it or a process restart is
 * required. Secrets are write-only — the form shows `hasClientSecret` / `hasSpPrivateKey`, and leaving the field blank
 * keeps the stored one.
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
    const [tokenOrganizationId, setTokenOrganizationId] = useState('')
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
        const isSaml = form.kind === 'saml'
        const extraCerts = form.idpCertificatesText
            .split(/\n\s*\n/)
            .map((entry) => entry.trim())
            .filter((entry) => entry !== '')
        const body = {
            providerId: form.providerId,
            name: form.name,
            kind: form.kind,
            discoveryUrl:
                isSaml || form.discoveryUrl.trim() === ''
                    ? null
                    : form.discoveryUrl.trim(),
            authorizationUrl:
                isSaml || form.authorizationUrl.trim() === ''
                    ? null
                    : form.authorizationUrl.trim(),
            tokenUrl:
                isSaml || form.tokenUrl.trim() === ''
                    ? null
                    : form.tokenUrl.trim(),
            userInfoUrl:
                isSaml || form.userInfoUrl.trim() === ''
                    ? null
                    : form.userInfoUrl.trim(),
            clientId: isSaml
                ? null
                : form.clientId.trim() === ''
                  ? null
                  : form.clientId.trim(),
            ...(isSaml || form.clientSecret === ''
                ? {}
                : { clientSecret: form.clientSecret }),
            metadataUrl:
                form.metadataUrl.trim() === '' ? null : form.metadataUrl.trim(),
            idpEntityId:
                form.idpEntityId.trim() === '' ? null : form.idpEntityId.trim(),
            idpSsoUrl:
                form.idpSsoUrl.trim() === '' ? null : form.idpSsoUrl.trim(),
            idpSloUrl:
                form.idpSloUrl.trim() === '' ? null : form.idpSloUrl.trim(),
            idpCertificatePem:
                form.idpCertificatePem.trim() === ''
                    ? null
                    : form.idpCertificatePem.trim(),
            idpCertificates: extraCerts,
            spEntityId:
                form.spEntityId.trim() === '' ? null : form.spEntityId.trim(),
            nameIdFormat:
                form.nameIdFormat.trim() === ''
                    ? 'urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress'
                    : form.nameIdFormat.trim(),
            attributeMapping: attributeMappingOf(form.attributeMapping),
            signRequests: form.signRequests,
            ...(isSaml && form.spPrivateKey !== ''
                ? { spPrivateKey: form.spPrivateKey }
                : {}),
            wantAssertionsSigned: form.wantAssertionsSigned,
            wantResponseSigned: form.wantResponseSigned,
            emailDomains: domainsOf(form.emailDomains).filter(
                (domain) => domain !== ''
            ),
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
    const domainError = emailDomainsError(form.emailDomains)
    const canSubmit = canSubmitSsoForm(
        form,
        editing !== null,
        editing?.hasClientSecret === true
    )
    const statusView = data?.status

    const runProbe = () => {
        const input =
            form.kind === 'saml'
                ? {
                      kind: 'saml' as const,
                      metadataUrl: form.metadataUrl.trim(),
                  }
                : {
                      kind: form.kind,
                      discoveryUrl: form.discoveryUrl.trim(),
                  }
        probe.mutate(input, {
            onSuccess: (result) => {
                if (result.kind === 'saml' && result.metadata !== null) {
                    const metadata = result.metadata
                    setForm((current) => ({
                        ...current,
                        idpEntityId: metadata.entityId,
                        idpSsoUrl: metadata.ssoUrl,
                        idpSloUrl: metadata.sloUrl ?? current.idpSloUrl,
                        idpCertificatePem:
                            metadata.certificatePem ??
                            current.idpCertificatePem,
                        idpCertificates: metadata.certificates.slice(1),
                        idpCertificatesText: metadata.certificates
                            .slice(1)
                            .join('\n\n'),
                    }))
                }
            },
        })
    }

    return (
        <PageFrame>
            <PageHeader
                title="Authentication"
                description="Single sign-on providers (OIDC, OAuth 2.0 and SAML 2.0), domain ownership proofs, runtime status and the SCIM provisioning token."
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
                <InlineAlert tone="warn" title="Restart required">
                    The saved provider catalogue is newer than the running auth
                    runtime, or the last reload could not be applied. Restart
                    the API to apply it; password, passkey and two-factor
                    sign-in stay available meanwhile.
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
                    <OrganizationMfaPolicyPanel />
                    <Panel
                        title="Single sign-on"
                        description="OIDC discovery, explicit OAuth endpoints or SAML 2.0 metadata. One provider can own an email domain; a provider with no domains is the catch-all."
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
                                                    <span className="text-muted-foreground font-mono text-xs uppercase">
                                                        {provider.kind}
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
                        description="Secrets are stored sealed and never read back. Leave a secret field blank when editing to keep the current one."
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
                                        set('kind', value as FormState['kind'])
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
                                        {
                                            value: 'saml',
                                            label: 'SAML 2.0',
                                        },
                                    ]}
                                />
                            </Field>
                            {form.kind === 'saml' ? (
                                <div className="space-y-3">
                                    <Field
                                        label="IdP metadata URL"
                                        hint="https only. The API checks it against the platform SSRF guard and parses the XML."
                                    >
                                        <div className="flex gap-2">
                                            <TextInput
                                                value={form.metadataUrl}
                                                onChange={(event) => {
                                                    set(
                                                        'metadataUrl',
                                                        event.target.value
                                                    )
                                                }}
                                                placeholder="https://idp.example.com/metadata"
                                            />
                                            <Button
                                                variant="secondary"
                                                loading={probe.isPending}
                                                disabled={
                                                    form.metadataUrl.trim() ===
                                                    ''
                                                }
                                                onClick={runProbe}
                                            >
                                                Probe
                                            </Button>
                                        </div>
                                    </Field>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <Field label="IdP entity id">
                                            <TextInput
                                                value={form.idpEntityId}
                                                onChange={(event) => {
                                                    set(
                                                        'idpEntityId',
                                                        event.target.value
                                                    )
                                                }}
                                                placeholder="https://idp.example.com"
                                            />
                                        </Field>
                                        <Field label="IdP SSO URL" required>
                                            <TextInput
                                                value={form.idpSsoUrl}
                                                onChange={(event) => {
                                                    set(
                                                        'idpSsoUrl',
                                                        event.target.value
                                                    )
                                                }}
                                                placeholder="https://idp.example.com/sso"
                                            />
                                        </Field>
                                        <Field label="IdP SLO URL">
                                            <TextInput
                                                value={form.idpSloUrl}
                                                onChange={(event) => {
                                                    set(
                                                        'idpSloUrl',
                                                        event.target.value
                                                    )
                                                }}
                                            />
                                        </Field>
                                        <Field
                                            label="SP entity id"
                                            hint="Leave blank for the deterministic default urn:deployer:sso:sp:<providerId>."
                                        >
                                            <TextInput
                                                value={form.spEntityId}
                                                onChange={(event) => {
                                                    set(
                                                        'spEntityId',
                                                        event.target.value
                                                    )
                                                }}
                                            />
                                        </Field>
                                    </div>
                                    <Field
                                        label="IdP signing certificate (PEM)"
                                        required={
                                            form.metadataUrl.trim() === ''
                                        }
                                        hint="Paste the PEM certificate. The Probe button fills it from metadata."
                                    >
                                        <Textarea
                                            rows={4}
                                            value={form.idpCertificatePem}
                                            onChange={(event) => {
                                                set(
                                                    'idpCertificatePem',
                                                    event.target.value
                                                )
                                            }}
                                        />
                                    </Field>
                                    <Field
                                        label="Additional IdP certificates"
                                        hint="Optional rotation certificates, separated by a blank line."
                                    >
                                        <Textarea
                                            rows={2}
                                            value={form.idpCertificatesText}
                                            onChange={(event) => {
                                                set(
                                                    'idpCertificatesText',
                                                    event.target.value
                                                )
                                            }}
                                        />
                                    </Field>
                                    <div className="grid gap-3 sm:grid-cols-2">
                                        <Field label="NameID format">
                                            <TextInput
                                                value={form.nameIdFormat}
                                                onChange={(event) => {
                                                    set(
                                                        'nameIdFormat',
                                                        event.target.value
                                                    )
                                                }}
                                            />
                                        </Field>
                                        <Field
                                            label="Attribute mapping"
                                            hint="One per line: email=AttributeName, name=..., groups=..."
                                        >
                                            <Textarea
                                                rows={2}
                                                value={form.attributeMapping}
                                                onChange={(event) => {
                                                    set(
                                                        'attributeMapping',
                                                        event.target.value
                                                    )
                                                }}
                                                placeholder={
                                                    'email=mail\nname=displayName\ngroups=groups'
                                                }
                                            />
                                        </Field>
                                    </div>
                                    <Field
                                        label="SP private key"
                                        hint="Optional, write-only. Required when Sign AuthnRequests is enabled."
                                    >
                                        <Textarea
                                            rows={2}
                                            value={form.spPrivateKey}
                                            onChange={(event) => {
                                                set(
                                                    'spPrivateKey',
                                                    event.target.value
                                                )
                                            }}
                                        />
                                    </Field>
                                    <div className="flex flex-wrap gap-6">
                                        <Switch
                                            checked={form.signRequests}
                                            onCheckedChange={(value) => {
                                                set('signRequests', value)
                                            }}
                                            label="Sign AuthnRequests"
                                        />
                                        <Switch
                                            checked={form.wantAssertionsSigned}
                                            onCheckedChange={(value) => {
                                                set(
                                                    'wantAssertionsSigned',
                                                    value
                                                )
                                            }}
                                            label="Require signed assertions"
                                        />
                                        <Switch
                                            checked={form.wantResponseSigned}
                                            onCheckedChange={(value) => {
                                                set('wantResponseSigned', value)
                                            }}
                                            label="Require signed responses"
                                        />
                                    </div>
                                    {editing !== null &&
                                    editing.kind === 'saml' ? (
                                        <div className="space-y-1 rounded-md border p-3 text-xs">
                                            <p className="font-medium">
                                                Service provider endpoints
                                            </p>
                                            {editing.spMetadataUrl === null ? (
                                                <p className="text-muted-foreground">
                                                    SP metadata URL unavailable:
                                                    set NEXT_PUBLIC_API_URL or
                                                    BASE_URL.
                                                </p>
                                            ) : (
                                                <div className="flex items-center gap-2">
                                                    <span className="text-muted-foreground">
                                                        Metadata:
                                                    </span>
                                                    <span className="break-all font-mono">
                                                        {editing.spMetadataUrl}
                                                    </span>
                                                    <CopyButton
                                                        value={
                                                            editing.spMetadataUrl
                                                        }
                                                        label="SP metadata URL"
                                                    />
                                                </div>
                                            )}
                                            {editing.acsUrl === null ? (
                                                <p className="text-muted-foreground">
                                                    ACS URL unavailable: set
                                                    NEXT_PUBLIC_API_URL or
                                                    BASE_URL.
                                                </p>
                                            ) : (
                                                <div className="flex items-center gap-2">
                                                    <span className="text-muted-foreground">
                                                        ACS:
                                                    </span>
                                                    <span className="break-all font-mono">
                                                        {editing.acsUrl}
                                                    </span>
                                                    <CopyButton
                                                        value={editing.acsUrl}
                                                        label="ACS URL"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    ) : null}
                                </div>
                            ) : (
                                <>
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
                                                    form.discoveryUrl.trim() ===
                                                    ''
                                                }
                                                onClick={runProbe}
                                            >
                                                Check
                                            </Button>
                                        </div>
                                    </Field>
                                    {form.kind === 'oauth2' ? (
                                        <div className="grid gap-3 sm:grid-cols-2">
                                            <Field label="Authorization URL">
                                                <TextInput
                                                    value={
                                                        form.authorizationUrl
                                                    }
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
                                                    set(
                                                        'clientId',
                                                        event.target.value
                                                    )
                                                }}
                                            />
                                        </Field>
                                        <Field
                                            label="Client secret"
                                            required={
                                                editing === null ||
                                                editing.hasClientSecret ===
                                                    false
                                            }
                                            hint={
                                                editing?.hasClientSecret ===
                                                true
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
                                </>
                            )}
                            {probe.data ? (
                                <InlineAlert
                                    tone="info"
                                    title={
                                        probe.data.kind === 'saml'
                                            ? 'SAML metadata parsed'
                                            : 'Discovery looks usable'
                                    }
                                >
                                    {probe.data.kind === 'saml' &&
                                    probe.data.metadata !== null
                                        ? `Entity ${probe.data.metadata.entityId} · SSO ${probe.data.metadata.ssoUrl} · ${
                                              probe.data.metadata.certificates
                                                  .length
                                          } certificate(s)`
                                        : `Issuer ${probe.data.issuer ?? ''} · id tokens ${
                                              probe.data.supportsIdToken
                                                  ? 'verifiable'
                                                  : 'not advertised'
                                          }`}
                                </InlineAlert>
                            ) : probe.error ? (
                                <InlineAlert
                                    tone="danger"
                                    title="Probe refused"
                                >
                                    {probe.error instanceof Error
                                        ? probe.error.message
                                        : 'The provider could not be probed.'}
                                </InlineAlert>
                            ) : null}
                            <Field
                                label="Email domains"
                                hint="Comma separated bare domains. Empty means catch-all. Domains must be verified below before saving."
                            >
                                <TextInput
                                    value={form.emailDomains}
                                    onChange={(event) => {
                                        set('emailDomains', event.target.value)
                                    }}
                                    placeholder="acme.com, acme.test"
                                />
                            </Field>
                            {domainError === null ? null : (
                                <InlineAlert tone="warn">
                                    {domainError}
                                </InlineAlert>
                            )}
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
                                    hint="Used when no mapping matches. Demotion falls back to user when unset."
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
                                hint="One per line: group=role. First match wins. Cannot map superAdmin or a role at/above your own role ceiling."
                            >
                                <Textarea
                                    rows={3}
                                    value={form.roleMappings}
                                    onChange={(event) => {
                                        set('roleMappings', event.target.value)
                                    }}
                                    placeholder={
                                        'acme-ops=operator\nacme-viewers=viewer'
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

                    <SsoRuntimePanel fallbackStatus={statusView} />
                    <SsoDomainsPanel />
                    <ScimGroupsPanel />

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
                                                {
                                                    name: tokenName.trim(),
                                                    organizationId:
                                                        tokenOrganizationId.trim() ===
                                                        ''
                                                            ? null
                                                            : tokenOrganizationId.trim(),
                                                },
                                                {
                                                    onSuccess: (issued) => {
                                                        setIssuedToken(
                                                            issued.token
                                                        )
                                                        setTokenName('')
                                                        setTokenOrganizationId(
                                                            ''
                                                        )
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
                            <Field
                                label={SCIM_GROUPS_COPY.tokenOrgLabel}
                                hint={SCIM_GROUPS_COPY.tokenOrgHint}
                            >
                                <TextInput
                                    value={tokenOrganizationId}
                                    onChange={(event) => {
                                        setTokenOrganizationId(
                                            event.target.value
                                        )
                                    }}
                                    placeholder={
                                        SCIM_GROUPS_COPY.tokenOrgPlaceholder
                                    }
                                />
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
                consequence="Accounts linked through this provider lose their sessions and API keys; roles granted by its mappings are demoted to user. Nobody can sign in through it again until it is re-added."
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
