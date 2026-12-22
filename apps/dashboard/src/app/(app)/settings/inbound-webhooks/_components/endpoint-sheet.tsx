'use client'

import { useState } from 'react'

import type {
    InboundWebhookEndpoint,
    InboundWebhookEndpointCreate,
    InboundWebhookEndpointUpdate,
} from '@deployer/bff-contracts/modules/webhooks/inbound-webhooks'
import {
    Field,
    FormSheet,
    Select,
    Switch,
    Textarea,
    TextInput,
} from '@deployer/ui/dashboard'

import { inboundWebhooksCopy as copy } from '@/domains/inbound-webhooks/copy'
import {
    authModeHint,
    emptyInboundWebhookForm,
    endpointToForm,
    formIssues,
    INBOUND_AUTH_MODE_OPTIONS,
    toCreateInput,
    toUpdateInput,
    type InboundWebhookFormValues,
} from '@/domains/inbound-webhooks/model'

export function EndpointSheet({
    endpoint,
    pending,
    onClose,
    onCreate,
    onUpdate,
}: {
    /** Null creates a new endpoint; otherwise edits this one. */
    endpoint: InboundWebhookEndpoint | null
    pending: boolean
    onClose: () => void
    onCreate: (input: InboundWebhookEndpointCreate) => void
    onUpdate: (id: string, input: InboundWebhookEndpointUpdate) => void
}) {
    const editing = endpoint !== null
    const [values, setValues] = useState<InboundWebhookFormValues>(() =>
        endpoint === null ? emptyInboundWebhookForm() : endpointToForm(endpoint)
    )
    const [issues, setIssues] = useState<string[]>([])

    const patch = (next: Partial<InboundWebhookFormValues>) => {
        setValues((current) => ({ ...current, ...next }))
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                editing && endpoint !== null
                    ? copy.sheet.editTitle(endpoint.name)
                    : copy.sheet.createTitle
            }
            description={copy.sheet.description}
            submitLabel={editing ? copy.common.save : copy.common.create}
            pending={pending}
            error={issues.length > 0 ? issues.join(' ') : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                const nextIssues = formIssues(values, { editing })
                setIssues(nextIssues)
                if (nextIssues.length > 0) return
                if (endpoint === null) {
                    onCreate(toCreateInput(values))
                    return
                }
                onUpdate(
                    endpoint.id,
                    toUpdateInput(values, endpoint.rowVersion)
                )
            }}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.sheet.fields.name}
                    hint={copy.sheet.fields.nameHint}
                    required
                >
                    <TextInput
                        value={values.name}
                        onChange={(event) => {
                            patch({ name: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label={copy.sheet.fields.projectId}
                    hint={copy.sheet.fields.projectIdHint}
                    optional
                >
                    <TextInput
                        value={values.projectId}
                        onChange={(event) => {
                            patch({ projectId: event.target.value })
                        }}
                        mono
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Field
                label={copy.sheet.fields.authMode}
                hint={authModeHint(values.authMode)}
            >
                <Select
                    value={values.authMode}
                    onValueChange={(value) => {
                        patch({
                            authMode:
                                value === 'bearer' ? 'bearer' : 'hmac_sha256',
                        })
                    }}
                    options={INBOUND_AUTH_MODE_OPTIONS}
                />
            </Field>

            <Field
                label={copy.sheet.fields.eventTypes}
                hint={copy.sheet.fields.eventTypesHint}
                required
            >
                <Textarea
                    value={values.eventTypesText}
                    onChange={(event) => {
                        patch({ eventTypesText: event.target.value })
                    }}
                    mono
                    rows={3}
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.sheet.fields.maxPayloadBytes}
                    hint={copy.sheet.fields.maxPayloadBytesHint}
                    required
                >
                    <TextInput
                        value={values.maxPayloadBytes}
                        onChange={(event) => {
                            patch({ maxPayloadBytes: event.target.value })
                        }}
                        inputMode="numeric"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label={copy.sheet.fields.rateLimitPerMinute}
                    hint={copy.sheet.fields.rateLimitPerMinuteHint}
                    required
                >
                    <TextInput
                        value={values.rateLimitPerMinute}
                        onChange={(event) => {
                            patch({ rateLimitPerMinute: event.target.value })
                        }}
                        inputMode="numeric"
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Field
                label={copy.sheet.fields.runbookId}
                hint={copy.sheet.fields.runbookIdHint}
                optional
            >
                <TextInput
                    value={values.runbookId}
                    onChange={(event) => {
                        patch({ runbookId: event.target.value })
                    }}
                    mono
                    autoComplete="off"
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.sheet.fields.dedupeKey}
                    hint={copy.sheet.fields.dedupeKeyHint}
                    optional
                >
                    <TextInput
                        value={values.dedupeKey}
                        onChange={(event) => {
                            patch({ dedupeKey: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label={copy.sheet.fields.reason}
                    hint={copy.sheet.fields.reasonHint}
                    optional
                >
                    <TextInput
                        value={values.reason}
                        onChange={(event) => {
                            patch({ reason: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
            </div>

            {!editing ? (
                <Field
                    label={copy.sheet.fields.secret}
                    hint={copy.sheet.fields.secretHint}
                    optional
                >
                    <TextInput
                        value={values.secret}
                        onChange={(event) => {
                            patch({ secret: event.target.value })
                        }}
                        mono
                        autoComplete="new-password"
                    />
                </Field>
            ) : null}

            <Switch
                checked={values.enabled}
                onCheckedChange={(checked) => {
                    patch({ enabled: checked })
                }}
                label={copy.sheet.fields.enabled}
                description={copy.sheet.fields.enabledHint}
            />
        </FormSheet>
    )
}
