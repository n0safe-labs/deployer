'use client'

import { useState } from 'react'

import type { BuildServerConfigView } from '@deployer/bff-contracts'
import {
    Button,
    errorMessage,
    Field,
    Form,
    FormActions,
    InlineAlert,
    Select,
    Switch,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { useSaveBuildServer } from '@/domains/build-servers/hooks'
import {
    buildServerDraft,
    buildServerDraftErrors,
    buildServerFallbackLabel,
    buildServerInsecureWarning,
    buildServerUpdateFromDraft,
    type BuildServerDraft,
} from '@/domains/build-servers/model'

/**
 * The build-server form. Mounted with a key per saved document so a save
 * re-seeds it from the redacted read, without a state-sync effect.
 */
export function BuildServerForm({
    view,
    readOnly = false,
}: {
    view: BuildServerConfigView
    /** The caller may read the configuration but is not a platform operator. */
    readOnly?: boolean
}) {
    const [draft, setDraft] = useState<BuildServerDraft>(() =>
        buildServerDraft(view)
    )
    const save = useSaveBuildServer()
    const errors = buildServerDraftErrors(draft)
    const set = <K extends keyof BuildServerDraft>(
        key: K,
        value: BuildServerDraft[K]
    ) => {
        setDraft((current) => ({ ...current, [key]: value }))
    }
    const insecureWarning = buildServerInsecureWarning(draft)

    return (
        <Form
            onSubmit={(event) => {
                event.preventDefault()
                if (readOnly) return
                const body = buildServerUpdateFromDraft(draft)
                if (body !== null) save.mutate(body)
            }}
        >
            <fieldset disabled={readOnly} className="contents">
                {view.configError === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title="Stored configuration is unreadable"
                    >
                        {view.configError}
                    </InlineAlert>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Name"
                        hint="How this server is named in the console and build logs."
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
                    <Field
                        label="Label"
                        hint="Optional machine label, for example hetzner-builder-1."
                        error={errors.label}
                    >
                        <TextInput
                            value={draft.label}
                            onChange={(event) => {
                                set('label', event.target.value)
                            }}
                            autoComplete="off"
                        />
                    </Field>
                </div>

                <Field
                    label="Daemon URL"
                    hint="The Docker Engine API origin, with an explicit port. HTTPS is required unless you allow plain HTTP below."
                    error={errors.url}
                    required
                >
                    <TextInput
                        value={draft.url}
                        onChange={(event) => {
                            set('url', event.target.value)
                        }}
                        mono
                        inputMode="url"
                        placeholder="https://build.example.com:2376"
                        autoComplete="off"
                    />
                </Field>

                {insecureWarning === null ? null : (
                    <InlineAlert tone="danger" title="Plain HTTP is insecure">
                        {insecureWarning}
                    </InlineAlert>
                )}
                <Switch
                    checked={draft.allowInsecure}
                    onCheckedChange={(checked) => {
                        set('allowInsecure', checked)
                    }}
                    label="Allow plain HTTP (insecure)"
                    description="Without this, an http:// URL is refused. With it, the daemon can build arbitrary images for anyone who can reach it."
                />

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Concurrency"
                        hint="How many builds may run on this daemon at once."
                        error={errors.concurrency}
                    >
                        <TextInput
                            value={draft.concurrency}
                            onChange={(event) => {
                                set('concurrency', event.target.value)
                            }}
                            inputMode="numeric"
                        />
                    </Field>
                    <Field
                        label="If the remote is unavailable"
                        hint="A silent local build would hide a broken build server, so the default is to fail."
                    >
                        <Select
                            value={draft.fallbackPolicy}
                            onValueChange={(value) => {
                                set(
                                    'fallbackPolicy',
                                    value === 'local' ? 'local' : 'fail'
                                )
                            }}
                            options={[
                                {
                                    value: 'fail',
                                    label: buildServerFallbackLabel('fail'),
                                },
                                {
                                    value: 'local',
                                    label: buildServerFallbackLabel('local'),
                                },
                            ]}
                        />
                    </Field>
                </div>

                <Switch
                    checked={draft.enabled}
                    onCheckedChange={(checked) => {
                        set('enabled', checked)
                    }}
                    label="Use this build server"
                    description="Dockerfile, static and custom-command image builds go to this daemon. Compose and buildpack-toolchain builds stay local."
                />

                <div className="space-y-3 rounded-lg border p-4">
                    <div>
                        <p className="text-sm font-medium">TLS material</p>
                        <p className="text-muted-foreground text-sm">
                            {draft.hasCaCertificate ||
                            draft.hasClientCertificate ||
                            draft.hasClientKey
                                ? 'A value is saved. Leave a field blank to keep it, or paste a new PEM to replace it.'
                                : 'Optional for a daemon with a public certificate; required for a private CA or mutual TLS. The material is sealed at rest and never shown again.'}
                        </p>
                    </div>
                    {draft.hasCaCertificate ||
                    draft.hasClientCertificate ||
                    draft.hasClientKey ? (
                        <Switch
                            checked={draft.clearTlsMaterial}
                            onCheckedChange={(checked) => {
                                set('clearTlsMaterial', checked)
                            }}
                            label="Remove saved TLS material"
                            description="Sends null for all three values. The daemon must then be reachable without them."
                        />
                    ) : null}
                    <Field
                        label="CA certificate (PEM)"
                        hint={
                            draft.hasCaCertificate
                                ? 'Saved. Paste a new CA bundle to replace it.'
                                : 'Used to verify the daemon certificate.'
                        }
                    >
                        <Textarea
                            value={draft.caCertificate}
                            onChange={(event) => {
                                set('caCertificate', event.target.value)
                            }}
                            disabled={draft.clearTlsMaterial}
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
                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Client certificate (PEM)"
                            error={errors.clientCertificate}
                            hint={
                                draft.hasClientCertificate
                                    ? 'Saved. Paste a new certificate to replace it.'
                                    : 'Presented to the daemon for mutual TLS.'
                            }
                        >
                            <Textarea
                                value={draft.clientCertificate}
                                onChange={(event) => {
                                    set('clientCertificate', event.target.value)
                                }}
                                disabled={draft.clearTlsMaterial}
                                mono
                                rows={4}
                                spellCheck={false}
                                placeholder={
                                    draft.hasClientCertificate
                                        ? '-----BEGIN CERTIFICATE----- (saved)'
                                        : '-----BEGIN CERTIFICATE-----'
                                }
                                autoComplete="off"
                            />
                        </Field>
                        <Field
                            label="Client key (PEM)"
                            error={errors.clientKey}
                            hint={
                                draft.hasClientKey
                                    ? 'Saved. Paste a new key to replace it.'
                                    : 'The private key for the client certificate.'
                            }
                        >
                            <Textarea
                                value={draft.clientKey}
                                onChange={(event) => {
                                    set('clientKey', event.target.value)
                                }}
                                disabled={draft.clearTlsMaterial}
                                mono
                                rows={4}
                                spellCheck={false}
                                placeholder={
                                    draft.hasClientKey
                                        ? '-----BEGIN PRIVATE KEY----- (saved)'
                                        : '-----BEGIN PRIVATE KEY-----'
                                }
                                autoComplete="off"
                            />
                        </Field>
                    </div>
                </div>

                {save.error ? (
                    <InlineAlert tone="danger" title="Couldn’t save">
                        {errorMessage(save.error)}
                    </InlineAlert>
                ) : null}

                <FormActions>
                    <Button
                        type="submit"
                        variant="primary"
                        loading={save.pending}
                        disabled={readOnly}
                    >
                        Save build server
                    </Button>
                </FormActions>
            </fieldset>
        </Form>
    )
}
