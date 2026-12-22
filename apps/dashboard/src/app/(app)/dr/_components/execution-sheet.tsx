'use client'

import { useState } from 'react'

import type { FailoverExecution } from '@deployer/bff-contracts/modules/failover-execution/schemas'
import { Field, FormSheet, RadioGroup, TextInput } from '@deployer/ui/dashboard'

import { copy } from '@/domains/dr/copy'
import { useCreateFailoverExecution } from '@/domains/dr/hooks'
import {
    buildCreateExecutionInput,
    emptyExecutionForm,
    executionFormErrors,
    hasExecutionFormErrors,
    newIdempotencyKey,
    type FailoverExecutionForm,
} from '@/domains/dr/models/form-model'

import { MutationErrorAlert } from './error-alert'

export function ExecutionSheet({
    onClose,
    onCreated,
}: {
    readonly onClose: () => void
    readonly onCreated: (execution: FailoverExecution) => void
}) {
    const [form, setForm] = useState<FailoverExecutionForm>(emptyExecutionForm)
    const [showErrors, setShowErrors] = useState(false)
    const create = useCreateFailoverExecution({ onDone: onCreated })
    const errors = executionFormErrors(form)

    function updateForm(patch: Partial<FailoverExecutionForm>) {
        setForm((current) => ({ ...current, ...patch }))
    }

    function submit() {
        setShowErrors(true)
        if (hasExecutionFormErrors(errors)) return
        create.reset()
        create.mutate(buildCreateExecutionInput(form, newIdempotencyKey()))
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={copy.executionForm.createTitle}
            description={copy.executionForm.createDescription}
            submitLabel={copy.executionForm.submit}
            pending={create.pending}
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            <MutationErrorAlert error={create.error} />

            <Field group label={copy.executionForm.modeLabel}>
                <RadioGroup
                    variant="cards"
                    value={form.mode}
                    onValueChange={(value) => {
                        if (value === 'live' || value === 'drill') {
                            updateForm({ mode: value })
                        }
                    }}
                    options={[
                        {
                            value: 'live',
                            label: copy.executionForm.modeLive,
                            description: copy.executionForm.modeLiveDescription,
                        },
                        {
                            value: 'drill',
                            label: copy.executionForm.modeDrill,
                            description:
                                copy.executionForm.modeDrillDescription,
                        },
                    ]}
                />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.executionForm.fromRegionLabel}
                    hint={copy.executionForm.fromRegionHint}
                    error={showErrors ? errors.fromRegion : undefined}
                    required
                >
                    <TextInput
                        value={form.fromRegion}
                        placeholder={copy.executionForm.fromRegionPlaceholder}
                        onChange={(event) => {
                            updateForm({ fromRegion: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label={copy.executionForm.toRegionLabel}
                    hint={copy.executionForm.toRegionHint}
                    error={showErrors ? errors.toRegion : undefined}
                    required
                >
                    <TextInput
                        value={form.toRegion}
                        placeholder={copy.executionForm.toRegionPlaceholder}
                        onChange={(event) => {
                            updateForm({ toRegion: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
                <Field
                    label={copy.executionForm.environmentIdLabel}
                    hint={copy.executionForm.environmentIdHint}
                    error={showErrors ? errors.environmentId : undefined}
                    optional
                >
                    <TextInput
                        mono
                        value={form.environmentId}
                        placeholder={
                            copy.executionForm.environmentIdPlaceholder
                        }
                        onChange={(event) => {
                            updateForm({ environmentId: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
                <Field
                    label={copy.executionForm.projectIdLabel}
                    hint={copy.executionForm.projectIdHint}
                    error={showErrors ? errors.projectId : undefined}
                    optional
                >
                    <TextInput
                        mono
                        value={form.projectId}
                        placeholder={copy.executionForm.projectIdPlaceholder}
                        onChange={(event) => {
                            updateForm({ projectId: event.target.value })
                        }}
                        autoComplete="off"
                    />
                </Field>
            </div>

            <Field
                label={copy.executionForm.maxLagLabel}
                hint={copy.executionForm.maxLagHint}
                error={showErrors ? errors.maxReplicationLagSeconds : undefined}
                optional
            >
                <TextInput
                    type="number"
                    min={0}
                    max={86400}
                    value={form.maxReplicationLagSeconds}
                    placeholder={copy.executionForm.maxLagPlaceholder}
                    onChange={(event) => {
                        updateForm({
                            maxReplicationLagSeconds: event.target.value,
                        })
                    }}
                    autoComplete="off"
                />
            </Field>
        </FormSheet>
    )
}
