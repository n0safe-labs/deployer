'use client'

import { useState } from 'react'

import type {
    SecretRotationPolicy,
    SecretRotationTargetKind,
} from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    KeyValueList,
    Select,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { copy } from '../copy'
import {
    useCreateSecretRotationPolicy,
    useUpdateSecretRotationPolicy,
} from '../hooks'
import {
    emptyPolicyForm,
    emptyTargetRef,
    formHasErrors,
    isConflictError,
    policyCreateInput,
    policyFormErrors,
    policyFormFromPolicy,
    policyUpdateInput,
    targetRefSummary,
    TARGET_KIND_LABELS,
    TARGET_KINDS,
    TARGET_REF_FIELDS,
    unsupportedTargetKindNote,
} from '../model'

import type { PolicyForm } from '../model'

/**
 * Create or edit one rotation policy.
 *
 * Mounted only while open and keyed by the target, so state starts fresh. Edit
 * sends the loaded `rowVersion` and renders a stale-conflict message when the
 * server refuses because a newer version won. Provider credentials are clearly
 * called out as an unsupported manual path.
 */
export function SecretRotationPolicyFormSheet({
    mode,
    policy,
    onClose,
}: {
    readonly mode: 'create' | 'edit'
    readonly policy?: SecretRotationPolicy
    readonly onClose: () => void
}) {
    const [form, setForm] = useState<PolicyForm>(() =>
        mode === 'edit' && policy !== undefined
            ? policyFormFromPolicy(policy)
            : emptyPolicyForm()
    )
    const [showErrors, setShowErrors] = useState(false)
    const create = useCreateSecretRotationPolicy({ onDone: onClose })
    const update = useUpdateSecretRotationPolicy({ onDone: onClose })
    const errors = policyFormErrors(form)
    const pending = mode === 'create' ? create.pending : update.pending
    const mutationError = mode === 'create' ? create.error : update.error
    const conflict =
        mode === 'edit' &&
        update.error !== null &&
        update.error !== undefined &&
        isConflictError(update.error)
    const formError =
        mutationError === null || mutationError === undefined || conflict
            ? undefined
            : errorMessage(mutationError)
    const unsupportedNote = unsupportedTargetKindNote(form.targetKind)

    function updateForm(patch: Partial<PolicyForm>) {
        setForm((current) => ({ ...current, ...patch }))
    }

    function changeTargetKind(value: string) {
        if (!(TARGET_KINDS as readonly string[]).includes(value)) return
        const kind = value as SecretRotationTargetKind
        setForm((current) => ({
            ...current,
            targetKind: kind,
            targetRef: emptyTargetRef(kind),
        }))
    }

    function submit() {
        setShowErrors(true)
        if (formHasErrors(errors)) return
        if (mode === 'create') {
            create.mutate(policyCreateInput(form))
            return
        }
        if (policy === undefined) return
        update.mutate({
            policyId: policy.id,
            body: policyUpdateInput(form, policy.rowVersion),
        })
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={
                mode === 'create' ? copy.form.createTitle : copy.form.editTitle
            }
            description={
                mode === 'create'
                    ? copy.form.createDescription
                    : copy.form.editDescription
            }
            submitLabel={
                mode === 'create'
                    ? copy.form.submitCreate
                    : copy.form.submitEdit
            }
            pending={pending}
            error={formError}
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            {conflict ? (
                <InlineAlert tone="danger" title={copy.form.staleConflictTitle}>
                    {copy.form.staleConflictMessage}
                </InlineAlert>
            ) : null}

            {mode === 'edit' && policy !== undefined ? (
                <>
                    <KeyValueList
                        items={[
                            {
                                label: copy.form.fields.targetKind.label,
                                value: TARGET_KIND_LABELS[form.targetKind],
                            },
                            {
                                label: copy.form.fields.targetRef.label,
                                value:
                                    targetRefSummary(
                                        form.targetKind,
                                        form.targetRef
                                    ) ?? copy.common.placeholder,
                            },
                            {
                                label: copy.form.fields.rowVersion.label,
                                value: copy.form.rowVersionNote(
                                    policy.rowVersion
                                ),
                            },
                        ]}
                    />
                    <InlineAlert tone="info">
                        {copy.form.targetRefReadonly}
                    </InlineAlert>
                </>
            ) : null}

            <Field
                label={copy.form.fields.name.label}
                hint={copy.form.fields.name.hint}
                error={showErrors ? errors.name : undefined}
                required
            >
                <TextInput
                    value={form.name}
                    onChange={(event) => {
                        updateForm({ name: event.target.value })
                    }}
                    autoComplete="off"
                />
            </Field>

            {mode === 'create' ? (
                <>
                    <Field
                        label={copy.form.fields.targetKind.label}
                        hint={copy.form.fields.targetKind.hint}
                        required
                    >
                        <Select
                            value={form.targetKind}
                            onValueChange={changeTargetKind}
                            options={TARGET_KINDS.map((kind) => ({
                                value: kind,
                                label: TARGET_KIND_LABELS[kind],
                            }))}
                        />
                    </Field>
                    {unsupportedNote === null ? null : (
                        <InlineAlert
                            tone="warn"
                            title={copy.form.unsupportedKindTitle}
                        >
                            {unsupportedNote}
                        </InlineAlert>
                    )}
                    {TARGET_REF_FIELDS[form.targetKind].map((field, index) => (
                        <Field
                            key={field.key}
                            label={field.label}
                            hint={
                                index === 0
                                    ? copy.form.fields.targetRef.hint
                                    : undefined
                            }
                            error={
                                showErrors
                                    ? errors.targetRef?.[field.key]
                                    : undefined
                            }
                            required
                        >
                            <TextInput
                                mono
                                value={form.targetRef[field.key] ?? ''}
                                placeholder={field.placeholder}
                                onChange={(event) => {
                                    updateForm({
                                        targetRef: {
                                            ...form.targetRef,
                                            [field.key]: event.target.value,
                                        },
                                    })
                                }}
                                autoComplete="off"
                            />
                        </Field>
                    ))}
                </>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.form.fields.intervalSeconds.label}
                    hint={copy.form.fields.intervalSeconds.hint}
                    error={showErrors ? errors.intervalSeconds : undefined}
                    required
                >
                    <TextInput
                        inputMode="numeric"
                        value={form.intervalSeconds}
                        onChange={(event) => {
                            updateForm({
                                intervalSeconds: event.target.value,
                            })
                        }}
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label={copy.form.fields.leaseTtlSeconds.label}
                    hint={copy.form.fields.leaseTtlSeconds.hint}
                    error={showErrors ? errors.leaseTtlSeconds : undefined}
                    required
                >
                    <TextInput
                        inputMode="numeric"
                        value={form.leaseTtlSeconds}
                        onChange={(event) => {
                            updateForm({
                                leaseTtlSeconds: event.target.value,
                            })
                        }}
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Switch
                checked={form.enabled}
                onCheckedChange={(checked) => {
                    updateForm({ enabled: checked })
                }}
                label={copy.form.fields.enabled.label}
                description={copy.form.fields.enabled.description}
            />
        </FormSheet>
    )
}
