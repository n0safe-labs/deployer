'use client'

import type { LogDrain } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Select,
    Switch,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useLogDrainChoices, useSaveLogDrain } from '@/domains/log-drains/hooks'
import {
    kindHint,
    LOG_DRAIN_KINDS,
    parseHeadersText,
} from '@/domains/log-drains/model'

const ALL = '__all__'
const LEVELS = ['debug', 'info', 'warn', 'error'] as const

/** Add or edit a drain. Mounted only while open, with a `key` per target, so state starts fresh. */
export function LogDrainSheet({
    drain,
    onClose,
}: {
    /** The drain being edited; null adds a new one. */
    drain: LogDrain | null
    onClose: () => void
}) {
    const choices = useLogDrainChoices()
    const form = useFormState({
        initial: {
            name: drain?.name ?? '',
            kind: drain?.kind ?? 'webhook',
            url: drain?.url ?? '',
            token: '',
            headersText: '',
            projectId: drain?.filters.projectId ?? ALL,
            serviceId: drain?.filters.serviceId ?? ALL,
            environment: drain?.filters.environment ?? ALL,
            minLevel: drain?.filters.minLevel ?? 'info',
            textPattern: drain?.filters.textPattern ?? '',
            batchSize: String(drain?.batchSize ?? 100),
            flushIntervalMs: String(drain?.flushIntervalMs ?? 5000),
            enabled: drain?.enabled ?? true,
            clearToken: false,
            clearHeaders: false,
        },
        rules: {
            name: [rules.required('Enter a name for this drain')],
            url: [rules.required('Enter the destination URL')],
        },
        validate: (values) => ({
            ...(values.url.trim() !== '' && !isHttpUrl(values.url)
                ? {
                      url: 'Enter an http(s) URL without a username or password',
                  }
                : {}),
            ...(values.batchSize !== '' && !inRange(values.batchSize, 1, 1000)
                ? { batchSize: 'Batch size must be 1 to 1000 lines' }
                : {}),
            ...(values.flushIntervalMs !== '' &&
            !inRange(values.flushIntervalMs, 1000, 300000)
                ? {
                      flushIntervalMs:
                          'Flush interval must be 1000 to 300000 ms',
                  }
                : {}),
            ...headersIssue(values.headersText),
        }),
    })
    const save = useSaveLogDrain(drain, onClose)
    const serviceOptions = choices.services.filter(
        (service) =>
            form.values.projectId === ALL ||
            service.projectId === form.values.projectId
    )

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={drain ? `Edit ${drain.name}` : 'Add log drain'}
            description="Copy deployment logs and service/container logs to an HTTP endpoint. Delivery errors are recorded redacted; flush queued batches manually from the page. The local logs stay the record; this is an extra."
            submitLabel={drain ? 'Save drain' : 'Add drain'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : undefined}
            onSubmit={form.submit((values) => {
                const headersText = values.headersText.trim()
                const headers =
                    drain !== null && values.clearHeaders
                        ? null
                        : headersText === ''
                          ? undefined
                          : parseHeadersText(headersText)
                const token = values.token.trim()
                const payload = {
                    name: values.name.trim(),
                    kind: values.kind,
                    url: values.url.trim(),
                    enabled: values.enabled,
                    filters: {
                        projectId:
                            values.projectId === ALL ? null : values.projectId,
                        serviceId:
                            values.serviceId === ALL ? null : values.serviceId,
                        environment:
                            values.environment === ALL
                                ? null
                                : values.environment,
                        minLevel: values.minLevel,
                        textPattern:
                            values.textPattern.trim() === ''
                                ? null
                                : values.textPattern.trim(),
                    },
                    batchSize: Number(values.batchSize),
                    flushIntervalMs: Number(values.flushIntervalMs),
                    ...(headers === undefined ? {} : { headers }),
                    ...(token === '' ? {} : { token }),
                    ...(drain !== null && values.clearToken
                        ? { token: null }
                        : {}),
                }
                save.mutate(payload)
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Name"
                    hint="How this destination is listed here."
                    error={form.error('name')}
                    required
                >
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
                <Field label="Destination type" required>
                    <Select
                        value={form.values.kind}
                        onValueChange={(value) => {
                            form.set(
                                'kind',
                                value as (typeof LOG_DRAIN_KINDS)[number]['value']
                            )
                        }}
                        options={LOG_DRAIN_KINDS.map((kind) => ({
                            value: kind.value,
                            label: kind.label,
                            description: kind.hint,
                        }))}
                    />
                </Field>
            </div>
            <p className="text-muted-foreground text-sm">
                {kindHint(form.values.kind)}
            </p>
            <Field
                label="Destination URL"
                hint="http(s) only. The platform refuses loopback, private and metadata addresses."
                error={form.error('url')}
                required
            >
                <TextInput
                    {...form.bind('url')}
                    mono
                    inputMode="url"
                    placeholder="https://logs.example.com/ingest"
                    autoComplete="off"
                />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Bearer token"
                    hint={
                        drain?.tokenConfigured === true
                            ? 'Leave empty to keep the saved token.'
                            : 'Optional. Sent as an Authorization header.'
                    }
                >
                    <TextInput
                        {...form.bind('token')}
                        type="password"
                        mono
                        autoComplete="new-password"
                    />
                </Field>
                <div className="flex items-end pb-2">
                    <Switch
                        checked={form.values.enabled}
                        onCheckedChange={(checked) => {
                            form.set('enabled', checked)
                        }}
                        label="Enabled"
                        description="Disabled drains keep their config and stop sending new lines."
                    />
                </div>
            </div>
            {drain !== null ? (
                <Switch
                    checked={form.values.clearToken}
                    onCheckedChange={(checked) => {
                        form.set('clearToken', checked)
                    }}
                    label="Clear the saved token"
                    description="The destination will be called without an Authorization header."
                />
            ) : null}
            {drain !== null && drain.headerNames.length > 0 ? (
                <Switch
                    checked={form.values.clearHeaders}
                    onCheckedChange={(checked) => {
                        form.set('clearHeaders', checked)
                    }}
                    label="Clear the saved extra headers"
                    description="The destination will be called with only the transport headers. Typing new lines below replaces the saved set instead."
                />
            ) : null}
            <Field
                label="Extra headers"
                hint={
                    drain !== null && drain.headerNames.length > 0
                        ? `Saved: ${drain.headerNames.join(', ')}. Leave empty to keep them; type new lines to replace the set, or use the clear switch to remove them.`
                        : 'One Name: value per line. Values are encrypted at rest and never returned.'
                }
                error={form.error('headersText')}
            >
                <Textarea
                    {...form.bind('headersText')}
                    mono
                    rows={3}
                    placeholder={'X-Scope-OrgID: tenant\nX-Custom: value'}
                />
            </Field>

            <div className="border-border border-t pt-4">
                <p className="mb-3 text-sm font-medium">Filters</p>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Project">
                        <Select
                            value={form.values.projectId}
                            onValueChange={(value) => {
                                form.setValues({
                                    projectId: value,
                                    serviceId: ALL,
                                })
                            }}
                            options={[
                                { value: ALL, label: 'Every project' },
                                ...choices.projectOptions,
                            ]}
                        />
                    </Field>
                    <Field label="Service">
                        <Select
                            value={form.values.serviceId}
                            onValueChange={(value) => {
                                form.set('serviceId', value)
                            }}
                            options={[
                                { value: ALL, label: 'Every service' },
                                ...serviceOptions,
                            ]}
                        />
                    </Field>
                    <Field label="Environment">
                        <Select
                            value={form.values.environment}
                            onValueChange={(value) => {
                                form.set('environment', value)
                            }}
                            options={[
                                { value: ALL, label: 'Every environment' },
                                ...choices.environments.map((environment) => ({
                                    value: environment,
                                    label: environment,
                                })),
                            ]}
                        />
                    </Field>
                    <Field
                        label="Minimum level"
                        hint="Lines below this level are not sent."
                    >
                        <Select
                            value={form.values.minLevel}
                            onValueChange={(value) => {
                                form.set(
                                    'minLevel',
                                    value as (typeof LEVELS)[number]
                                )
                            }}
                            options={LEVELS.map((level) => ({
                                value: level,
                                label: level,
                            }))}
                        />
                    </Field>
                </div>
                <Field
                    label="Message contains"
                    hint="Case-insensitive literal text. Leave empty for every message."
                    error={form.error('textPattern')}
                >
                    <TextInput
                        {...form.bind('textPattern')}
                        placeholder="database"
                        autoComplete="off"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Batch size"
                    hint="Maximum lines per HTTP request (1–1000)."
                    error={form.error('batchSize')}
                >
                    <TextInput
                        {...form.bind('batchSize')}
                        type="number"
                        inputMode="numeric"
                    />
                </Field>
                <Field
                    label="Flush interval (ms)"
                    hint="Send a partial batch after this long (1000–300000)."
                    error={form.error('flushIntervalMs')}
                >
                    <TextInput
                        {...form.bind('flushIntervalMs')}
                        type="number"
                        inputMode="numeric"
                    />
                </Field>
            </div>
        </FormSheet>
    )
}

function isHttpUrl(value: string): boolean {
    try {
        const url = new URL(value)
        return (
            (url.protocol === 'http:' || url.protocol === 'https:') &&
            url.username === '' &&
            url.password === ''
        )
    } catch {
        return false
    }
}

function inRange(value: string, min: number, max: number): boolean {
    const number = Number(value)
    return Number.isInteger(number) && number >= min && number <= max
}

function headersIssue(text: string): { headersText?: string } {
    if (text.trim() === '') return {}
    try {
        parseHeadersText(text)
        return {}
    } catch (error) {
        return {
            headersText:
                error instanceof Error ? error.message : 'Invalid headers',
        }
    }
}
