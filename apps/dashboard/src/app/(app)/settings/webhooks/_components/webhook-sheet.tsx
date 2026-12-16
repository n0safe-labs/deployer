'use client'

import type {
    Webhook,
    WebhookSecretReveal,
} from '@deployer/bff-contracts/modules/webhooks'
import {
    Checkbox,
    errorMessage,
    Field,
    FormSheet,
    rules,
    Switch,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useSaveWebhook } from '@/domains/webhooks/hooks'
import {
    eventGroupLabel,
    toWebhookBody,
    WEBHOOK_EVENT_GROUPS,
    webhookFormIssues,
} from '@/domains/webhooks/model'

/** Add or edit a subscription. Mounted only while open, with a `key`, so state starts fresh. */
export function WebhookSheet({
    webhook,
    onClose,
    onSaved,
}: {
    /** The subscription being edited; null adds a new one. */
    webhook: Webhook | null
    onClose: () => void
    /** Create answers `{ webhook, secret }`; the page owns the reveal dialog. */
    onSaved?: (saved: WebhookSecretReveal | Webhook) => void
}) {
    const form = useFormState({
        initial: {
            name: webhook?.name ?? '',
            url: webhook?.url ?? '',
            eventTypes: [...(webhook?.eventTypes ?? [])],
            enabled: webhook?.enabled ?? true,
            active: webhook?.active ?? true,
            headersText: '',
            clearHeaders: false,
            secret: '',
            timeoutMs: String(webhook?.timeoutMs ?? 10_000),
            maxAttempts: String(webhook?.retry.maxAttempts ?? 5),
            backoffBaseMs: String(webhook?.retry.backoffBaseMs ?? 1000),
            backoffMaxMs: String(webhook?.retry.backoffMaxMs ?? 60_000),
            projectId: webhook?.projectId ?? '',
            environmentId: webhook?.environmentId ?? '',
        },
        rules: {
            name: [rules.required('Enter a name for this webhook')],
            url: [rules.required('Enter the destination URL')],
        },
        validate: (values) => webhookFormIssues(values),
    })
    const save = useSaveWebhook(webhook, onSaved)

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={webhook ? `Edit ${webhook.name}` : 'Add webhook'}
            description="Send selected platform events to one HTTP endpoint. Every request is signed with this subscription's own HMAC secret."
            submitLabel={webhook ? 'Save webhook' : 'Add webhook'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                save.mutate(toWebhookBody(values, webhook !== null))
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Name"
                    hint="How this subscription is listed here."
                    error={form.error('name')}
                    required
                >
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
                <Field
                    label="Destination URL"
                    hint="http(s) only. The platform refuses loopback, private, link-local and metadata addresses after resolution."
                    error={form.error('url')}
                    required
                >
                    <TextInput
                        {...form.bind('url')}
                        mono
                        inputMode="url"
                        placeholder="https://hooks.example.com/deployer"
                        autoComplete="off"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Project ID"
                    hint="Optional UUID. Leave blank for a platform-wide subscription; a project scope only receives matching events."
                    error={form.error('projectId')}
                >
                    <TextInput
                        {...form.bind('projectId')}
                        mono
                        placeholder="Platform-wide"
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label="Environment ID"
                    hint="Optional UUID within the project. Requires a project ID; leave blank for every environment in the project."
                    error={form.error('environmentId')}
                >
                    <TextInput
                        {...form.bind('environmentId')}
                        mono
                        placeholder="All project environments"
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Field
                label="Events"
                hint="Only the selected events create a delivery. A subscription with no event never fires."
                error={form.error('eventTypes')}
            >
                <div className="flex flex-col gap-4">
                    {WEBHOOK_EVENT_GROUPS.map((group) => (
                        <div key={group.label} className="flex flex-col gap-2">
                            <div>
                                <p className="text-sm font-medium">
                                    {group.label}
                                </p>
                                <p className="text-muted-foreground text-xs">
                                    {group.hint}
                                </p>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2">
                                {group.events.map((event) => (
                                    <Checkbox
                                        key={event.value}
                                        checked={form.values.eventTypes.includes(
                                            event.value
                                        )}
                                        onCheckedChange={(checked) => {
                                            form.set(
                                                'eventTypes',
                                                checked
                                                    ? [
                                                          ...form.values
                                                              .eventTypes,
                                                          event.value,
                                                      ]
                                                    : form.values.eventTypes.filter(
                                                          (value) =>
                                                              value !==
                                                              event.value
                                                      )
                                            )
                                        }}
                                        label={event.label}
                                        description={event.hint}
                                    />
                                ))}
                            </div>
                        </div>
                    ))}
                </div>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Custom headers"
                    hint={
                        webhook !== null && webhook.headerNames.length > 0
                            ? `Saved names: ${webhook.headerNames.join(
                                  ', '
                              )}. Values are sealed and never returned; type new lines to replace the set.`
                            : 'One Name: value per line. Values are sealed at rest and never returned.'
                    }
                    error={form.error('headersText')}
                >
                    <Textarea
                        {...form.bind('headersText')}
                        mono
                        rows={3}
                        placeholder={'X-Custom: value'}
                    />
                </Field>
                <div className="flex flex-col justify-end gap-3 pb-2">
                    <Switch
                        checked={form.values.enabled}
                        onCheckedChange={(checked) => {
                            form.set('enabled', checked)
                        }}
                        label="Enabled"
                        description="Disabled hooks keep their config and stop receiving new events."
                    />
                    <Switch
                        checked={form.values.active}
                        onCheckedChange={(checked) => {
                            form.set('active', checked)
                        }}
                        label="Active"
                        description="Inactive hooks also stop receiving events, without losing delivery history."
                    />
                    {webhook !== null && webhook.headerNames.length > 0 ? (
                        <Switch
                            checked={form.values.clearHeaders}
                            onCheckedChange={(checked) => {
                                form.set('clearHeaders', checked)
                            }}
                            label="Clear saved headers"
                            description="The endpoint will be called with only the fixed transport headers."
                        />
                    ) : null}
                </div>
            </div>

            <Field
                label="Signing secret"
                hint={
                    webhook === null
                        ? 'Leave empty to generate one. It is shown once after you save and cannot be recovered; copy it into the receiver then.'
                        : 'Leave empty to keep the current secret. A typed value rotates it and is shown once after you save; the current value is never returned.'
                }
                error={form.error('secret')}
            >
                <TextInput
                    {...form.bind('secret')}
                    type="password"
                    mono
                    autoComplete="new-password"
                    placeholder="At least 16 characters"
                />
            </Field>

            <div className="border-border border-t pt-4">
                <p className="mb-3 text-sm font-medium">Retry policy</p>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Timeout (ms)"
                        hint="Per HTTP request, 1000–30000."
                        error={form.error('timeoutMs')}
                    >
                        <TextInput
                            {...form.bind('timeoutMs')}
                            type="number"
                            inputMode="numeric"
                        />
                    </Field>
                    <Field
                        label="Maximum attempts"
                        hint="After this many failures the delivery is dead-lettered."
                        error={form.error('maxAttempts')}
                    >
                        <TextInput
                            {...form.bind('maxAttempts')}
                            type="number"
                            inputMode="numeric"
                        />
                    </Field>
                    <Field
                        label="Base backoff (ms)"
                        hint="The first retry waits this long; every later retry doubles it (250–60000)."
                        error={form.error('backoffBaseMs')}
                    >
                        <TextInput
                            {...form.bind('backoffBaseMs')}
                            type="number"
                            inputMode="numeric"
                        />
                    </Field>
                    <Field
                        label="Maximum backoff (ms)"
                        hint="The cap on the doubling (1000–3600000)."
                        error={form.error('backoffMaxMs')}
                    >
                        <TextInput
                            {...form.bind('backoffMaxMs')}
                            type="number"
                            inputMode="numeric"
                        />
                    </Field>
                </div>
            </div>

            {form.values.eventTypes.length > 0 ? (
                <p className="text-muted-foreground text-sm">
                    Selected groups:{' '}
                    {[
                        ...new Set(form.values.eventTypes.map(eventGroupLabel)),
                    ].join(', ')}
                </p>
            ) : null}
        </FormSheet>
    )
}
