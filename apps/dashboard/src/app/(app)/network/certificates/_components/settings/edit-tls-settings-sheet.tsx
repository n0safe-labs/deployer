'use client'

import { useEffect } from 'react'

import { useQueryClient } from '@tanstack/react-query'

import type {
    NetworkAcmeSettings,
    NetworkDnsProvider,
    NetworkTlsLaneApplyResult,
    NetworkTlsPolicy,
    NetworkTlsSettings,
    NetworkTlsSettingsUpdateResult,
} from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    Select,
    Switch,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/certificates/copy'
import { certificatesEndpoints } from '@/domains/certificates/endpoints'
import { useUpdateTlsSettings } from '@/domains/certificates/hooks'
import {
    ACME_CA_OPTIONS,
    ACME_CHALLENGE_OPTIONS,
    activeDnsProviders,
    defaultDirectoryForCa,
    isConflictError,
    NO_DNS_PROVIDER,
    settingsToForm,
    TLS_VERSION_OPTIONS,
    tlsSettingsFormErrors,
    tlsSettingsPayload,
} from '@/domains/certificates/models/management'

export function EditTlsSettingsSheet({
    settings,
    providers,
    onClose,
    onApplied,
}: {
    settings: NetworkTlsSettings
    providers: readonly NetworkDnsProvider[]
    onClose: () => void
    onApplied: (applied: NetworkTlsLaneApplyResult) => void
}) {
    const update = useUpdateTlsSettings()
    const qc = useQueryClient()
    const form = useFormState({
        initial: settingsToForm(settings),
        validate: (values) => tlsSettingsFormErrors(values),
    })

    // Documented error-path invalidation: a 409 means this form holds a stale
    // rowVersion, so reload the settings row before the operator tries again.
    useEffect(() => {
        if (update.error === null || update.error === undefined) return
        if (!isConflictError(update.error)) return
        void qc.invalidateQueries({
            queryKey: certificatesEndpoints.tlsSettings.key(),
        })
    }, [update.error, qc])

    const conflict =
        update.error !== null &&
        update.error !== undefined &&
        isConflictError(update.error)
    const dnsOptions = [
        {
            value: NO_DNS_PROVIDER,
            label: copy.settings.values.dnsProviderNone,
        },
        ...activeDnsProviders(providers).map((provider) => ({
            value: provider.id,
            label: provider.name,
            description: provider.providerType,
        })),
    ]

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={copy.settings.sheet.title}
            description={copy.settings.sheet.description}
            submitLabel={copy.settings.sheet.submit}
            pending={update.pending}
            error={update.error ? errorMessage(update.error) : undefined}
            onSubmit={form.submit((values) => {
                update.mutate(tlsSettingsPayload(values, settings.rowVersion), {
                    onSuccess: (data: NetworkTlsSettingsUpdateResult) => {
                        onApplied(data.applied)
                        onClose()
                    },
                })
            })}
            size="lg"
        >
            {conflict ? (
                <InlineAlert tone="warn" title={copy.settings.conflictTitle}>
                    {copy.settings.conflictHint}
                </InlineAlert>
            ) : null}
            <Field
                label={copy.settings.sheet.fields.acmeEmail.label}
                hint={copy.settings.sheet.fields.acmeEmail.hint}
                error={form.error('acmeEmail')}
                required
            >
                <TextInput
                    {...form.bind('acmeEmail')}
                    type="email"
                    placeholder={copy.settings.sheet.placeholders.acmeEmail}
                    autoComplete="off"
                />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.settings.sheet.fields.acmeCa.label}
                    hint={copy.settings.sheet.fields.acmeCa.hint}
                    required
                >
                    <Select
                        value={form.values.acmeCa}
                        onValueChange={(value) => {
                            const ca = value as NetworkAcmeSettings['ca']
                            form.setValues({
                                acmeCa: ca,
                                acmeCaDirectoryUrl: defaultDirectoryForCa(ca),
                            })
                        }}
                        options={ACME_CA_OPTIONS}
                        placeholder={copy.common.selectPlaceholder}
                    />
                </Field>
                <Field
                    label={copy.settings.sheet.fields.challenge.label}
                    hint={copy.settings.sheet.fields.challenge.hint}
                    required
                >
                    <Select
                        value={form.values.acmeChallenge}
                        onValueChange={(value) => {
                            form.set(
                                'acmeChallenge',
                                value as NetworkAcmeSettings['challenge']
                            )
                        }}
                        options={ACME_CHALLENGE_OPTIONS}
                        placeholder={copy.common.selectPlaceholder}
                    />
                </Field>
            </div>
            <Field
                label={copy.settings.sheet.fields.caDirectoryUrl.label}
                hint={copy.settings.sheet.fields.caDirectoryUrl.hint}
                error={form.error('acmeCaDirectoryUrl')}
                required
            >
                <TextInput
                    {...form.bind('acmeCaDirectoryUrl')}
                    mono
                    placeholder={
                        copy.settings.sheet.placeholders.caDirectoryUrl
                    }
                    autoComplete="off"
                    spellCheck={false}
                />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.settings.sheet.fields.dnsProvider.label}
                    hint={copy.settings.sheet.fields.dnsProvider.hint}
                    error={form.error('acmeDnsProviderId')}
                >
                    <Select
                        value={form.values.acmeDnsProviderId}
                        onValueChange={(value) => {
                            form.set('acmeDnsProviderId', value)
                        }}
                        options={dnsOptions}
                        placeholder={copy.common.selectPlaceholder}
                    />
                </Field>
                <Field
                    label={copy.settings.sheet.fields.renewBeforeDays.label}
                    hint={copy.settings.sheet.fields.renewBeforeDays.hint}
                    error={form.error('acmeRenewBeforeDays')}
                    required
                >
                    <TextInput
                        {...form.bind('acmeRenewBeforeDays')}
                        inputMode="numeric"
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>
            <Switch
                checked={form.values.acmeAutoRenewEnabled}
                onCheckedChange={(checked) => {
                    form.set('acmeAutoRenewEnabled', checked)
                }}
                label={copy.settings.sheet.fields.autoRenew.label}
                description={copy.settings.sheet.fields.autoRenew.description}
            />
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.settings.sheet.fields.minVersion.label}
                    hint={copy.settings.sheet.fields.minVersion.hint}
                    required
                >
                    <Select
                        value={form.values.tlsMinVersion}
                        onValueChange={(value) => {
                            form.set(
                                'tlsMinVersion',
                                value as NetworkTlsPolicy['minVersion']
                            )
                        }}
                        options={TLS_VERSION_OPTIONS}
                        placeholder={copy.common.selectPlaceholder}
                    />
                </Field>
                <Field
                    label={copy.settings.sheet.fields.hstsMaxAgeSeconds.label}
                    hint={copy.settings.sheet.fields.hstsMaxAgeSeconds.hint}
                    error={form.error('hstsMaxAgeSeconds')}
                    required
                >
                    <TextInput
                        {...form.bind('hstsMaxAgeSeconds')}
                        inputMode="numeric"
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>
            <Field
                label={copy.settings.sheet.fields.cipherSuites.label}
                hint={copy.settings.sheet.fields.cipherSuites.hint}
            >
                <Textarea
                    {...form.bind('tlsCipherSuites')}
                    mono
                    rows={4}
                    spellCheck={false}
                    autoComplete="off"
                />
            </Field>
            <div className="space-y-3">
                <Switch
                    checked={form.values.hstsEnabled}
                    onCheckedChange={(checked) => {
                        form.set('hstsEnabled', checked)
                    }}
                    label={copy.settings.sheet.fields.hstsEnabled.label}
                    description={
                        copy.settings.sheet.fields.hstsEnabled.description
                    }
                />
                <Switch
                    checked={form.values.hstsIncludeSubdomains}
                    onCheckedChange={(checked) => {
                        form.set('hstsIncludeSubdomains', checked)
                    }}
                    label={
                        copy.settings.sheet.fields.hstsIncludeSubdomains.label
                    }
                    description={
                        copy.settings.sheet.fields.hstsIncludeSubdomains
                            .description
                    }
                />
                <Switch
                    checked={form.values.hstsPreload}
                    onCheckedChange={(checked) => {
                        form.set('hstsPreload', checked)
                    }}
                    label={copy.settings.sheet.fields.hstsPreload.label}
                    description={
                        copy.settings.sheet.fields.hstsPreload.description
                    }
                />
                <Switch
                    checked={form.values.httpsRedirectEnabled}
                    onCheckedChange={(checked) => {
                        form.set('httpsRedirectEnabled', checked)
                    }}
                    label={copy.settings.sheet.fields.httpsRedirect.label}
                    description={
                        copy.settings.sheet.fields.httpsRedirect.description
                    }
                />
            </div>
        </FormSheet>
    )
}
