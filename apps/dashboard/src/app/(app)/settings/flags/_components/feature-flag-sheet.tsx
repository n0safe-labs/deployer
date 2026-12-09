'use client'

import { useState } from 'react'

import type {
    FeatureFlag,
    FeatureFlagKind,
    FeatureFlagScopeKind,
} from '@deployer/bff-contracts/modules/flags'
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

import { useSaveFeatureFlag } from '@/domains/flags/hooks'
import {
    defaultEditorText,
    editorText,
    FEATURE_FLAG_KINDS,
    FEATURE_FLAG_SCOPES,
    parseEditorValue,
    type ScopeChoices,
} from '@/domains/flags/model'

const ALL = '__all__'
const KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,119}$/

/** Add or edit a flag. Mounted only while open, with a `key` per target. */
export function FeatureFlagSheet({
    flag,
    choices,
    onClose,
}: {
    /** The flag being edited; null creates a new one. */
    flag: FeatureFlag | null
    choices: ScopeChoices
    onClose: () => void
}) {
    const [valueError, setValueError] = useState<string | undefined>(undefined)
    const form = useFormState({
        initial: {
            key: flag?.key ?? '',
            name: flag?.name ?? '',
            description: flag?.description ?? '',
            kind: flag?.kind ?? 'boolean',
            valueText: flag
                ? editorText(flag.kind, flag.value)
                : defaultEditorText('boolean'),
            enabled: flag?.enabled ?? true,
            scopeKind: flag?.scopeKind ?? 'platform',
            projectId: flag?.projectId ?? ALL,
            environmentId: flag?.environmentId ?? ALL,
            serviceId: flag?.serviceId ?? ALL,
            priority: String(flag?.priority ?? 0),
            rolloutPercentage: String(flag?.rolloutPercentage ?? 100),
        },
        rules: {
            key: [
                rules.required('Enter a key for this flag'),
                rules.matches(
                    KEY_PATTERN,
                    'Use lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit'
                ),
            ],
            name: [rules.required('Enter a name for this flag')],
        },
        validate: (values) => ({
            ...(values.scopeKind === 'project' && values.projectId === ALL
                ? { projectId: 'Choose the project this flag applies to' }
                : {}),
            ...(values.scopeKind === 'environment' &&
            values.environmentId === ALL
                ? {
                      environmentId:
                          'Choose the environment this flag applies to',
                  }
                : {}),
            ...(values.scopeKind === 'service' && values.serviceId === ALL
                ? { serviceId: 'Choose the service this flag applies to' }
                : {}),
            ...(!isInteger(values.priority)
                ? { priority: 'Use a whole number' }
                : {}),
            ...(!inRange(values.rolloutPercentage, 0, 100)
                ? {
                      rolloutPercentage:
                          'Use a whole percentage between 0 and 100',
                  }
                : {}),
        }),
    })
    const save = useSaveFeatureFlag(flag, onClose)
    const kindHint =
        FEATURE_FLAG_KINDS.find((kind) => kind.value === form.values.kind)
            ?.hint ?? ''
    const scopeHint =
        FEATURE_FLAG_SCOPES.find(
            (scope) => scope.value === form.values.scopeKind
        )?.hint ?? ''

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={flag ? `Edit ${flag.name}` : 'New feature flag'}
            description="A persisted decision with a typed value. Evaluation is server-side; the caller always supplies the fallback."
            submitLabel={flag ? 'Save flag' : 'Create flag'}
            pending={save.pending}
            error={save.error ? errorMessage(save.error) : valueError}
            onSubmit={form.submit((values) => {
                setValueError(undefined)
                const parsed = parseEditorValue(values.kind, values.valueText)
                if (!parsed.ok) {
                    setValueError(parsed.error)
                    return
                }
                const priority = Number(values.priority)
                const rolloutPercentage = Number(values.rolloutPercentage)
                if (!Number.isInteger(priority)) {
                    form.setServerErrors({
                        priority: 'Use a whole number',
                    })
                    return
                }
                if (!inRange(values.rolloutPercentage, 0, 100)) {
                    form.setServerErrors({
                        rolloutPercentage:
                            'Use a whole percentage between 0 and 100',
                    })
                    return
                }
                const payload = {
                    name: values.name.trim(),
                    description: values.description.trim(),
                    kind: values.kind,
                    value: parsed.value,
                    enabled: values.enabled,
                    scopeKind: values.scopeKind,
                    projectId:
                        values.scopeKind === 'project' &&
                        values.projectId !== ALL
                            ? values.projectId
                            : null,
                    environmentId:
                        values.scopeKind === 'environment' &&
                        values.environmentId !== ALL
                            ? values.environmentId
                            : null,
                    serviceId:
                        values.scopeKind === 'service' &&
                        values.serviceId !== ALL
                            ? values.serviceId
                            : null,
                    priority,
                    rolloutPercentage,
                }
                if (flag === null) {
                    save.mutate({ ...payload, key: values.key.trim() })
                    return
                }
                save.mutate({ ...payload, rowVersion: flag.rowVersion })
            })}
        >
            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Key"
                    hint={
                        flag
                            ? 'The key is immutable: the audit trail keeps naming one flag.'
                            : 'What a caller evaluates, e.g. checkout.v2.'
                    }
                    error={form.error('key')}
                    required
                >
                    <TextInput
                        {...form.bind('key')}
                        mono
                        disabled={flag !== null}
                        autoComplete="off"
                    />
                </Field>
                <Field label="Name" error={form.error('name')} required>
                    <TextInput {...form.bind('name')} autoComplete="off" />
                </Field>
            </div>

            <Field
                label="Description"
                hint="What this flag changes and when it should be retired."
                error={form.error('description')}
            >
                <Textarea {...form.bind('description')} rows={2} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Value kind" required>
                    <Select
                        value={form.values.kind}
                        onValueChange={(value) => {
                            const kind = value as FeatureFlagKind
                            form.setValues({
                                kind,
                                valueText: defaultEditorText(kind),
                            })
                            setValueError(undefined)
                        }}
                        options={FEATURE_FLAG_KINDS.map((kind) => ({
                            value: kind.value,
                            label: kind.label,
                            description: kind.hint,
                        }))}
                    />
                </Field>
                <Field label="Scope" hint={scopeHint} required>
                    <Select
                        value={form.values.scopeKind}
                        onValueChange={(value) => {
                            form.setValues({
                                scopeKind: value as FeatureFlagScopeKind,
                                projectId: ALL,
                                environmentId: ALL,
                                serviceId: ALL,
                            })
                        }}
                        options={FEATURE_FLAG_SCOPES.map((scope) => ({
                            value: scope.value,
                            label: scope.label,
                            description: scope.hint,
                        }))}
                    />
                </Field>
            </div>

            {form.values.scopeKind === 'project' ? (
                <Field label="Project" error={form.error('projectId')} required>
                    <Select
                        value={form.values.projectId}
                        onValueChange={(value) => {
                            form.set('projectId', value)
                        }}
                        options={choices.projects}
                        placeholder="Choose a project"
                    />
                </Field>
            ) : null}
            {form.values.scopeKind === 'environment' ? (
                <Field
                    label="Environment"
                    error={form.error('environmentId')}
                    required
                >
                    <Select
                        value={form.values.environmentId}
                        onValueChange={(value) => {
                            form.set('environmentId', value)
                        }}
                        options={choices.environments}
                        placeholder="Choose an environment"
                    />
                </Field>
            ) : null}
            {form.values.scopeKind === 'service' ? (
                <Field label="Service" error={form.error('serviceId')} required>
                    <Select
                        value={form.values.serviceId}
                        onValueChange={(value) => {
                            form.set('serviceId', value)
                        }}
                        options={choices.services.map((service) => ({
                            value: service.value,
                            label: service.label,
                        }))}
                        placeholder="Choose a service"
                    />
                </Field>
            ) : null}

            <Field
                label="Value"
                hint={kindHint}
                error={form.error('valueText') ?? valueError}
                required
            >
                {form.values.kind === 'boolean' ? (
                    <Select
                        value={form.values.valueText}
                        onValueChange={(value) => {
                            form.set('valueText', value)
                            setValueError(undefined)
                        }}
                        options={[
                            { value: 'true', label: 'true' },
                            { value: 'false', label: 'false' },
                        ]}
                    />
                ) : form.values.kind === 'number' ? (
                    <TextInput
                        {...form.bind('valueText')}
                        type="number"
                        inputMode="decimal"
                    />
                ) : form.values.kind === 'json' ? (
                    <Textarea
                        {...form.bind('valueText')}
                        mono
                        rows={8}
                        placeholder={'{\n  "mode": "fast"\n}'}
                    />
                ) : (
                    <Textarea {...form.bind('valueText')} rows={3} />
                )}
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label="Priority"
                    hint="Higher wins within one scope when more than one row matches."
                    error={form.error('priority')}
                >
                    <TextInput
                        {...form.bind('priority')}
                        type="number"
                        inputMode="numeric"
                    />
                </Field>
                <Field
                    label="Rollout (%)"
                    hint="0–100. A partial rollout needs a subject id at evaluation time."
                    error={form.error('rolloutPercentage')}
                >
                    <TextInput
                        {...form.bind('rolloutPercentage')}
                        type="number"
                        inputMode="numeric"
                    />
                </Field>
            </div>

            <Switch
                checked={form.values.enabled}
                onCheckedChange={(checked) => {
                    form.set('enabled', checked)
                }}
                label="Enabled"
                description="A disabled row is a kill switch at its scope; it never falls through to a broader flag."
            />
        </FormSheet>
    )
}

function isInteger(value: string): boolean {
    return /^-?\d+$/.test(value.trim())
}

function inRange(value: string, min: number, max: number): boolean {
    const number = Number(value)
    return Number.isInteger(number) && number >= min && number <= max
}
