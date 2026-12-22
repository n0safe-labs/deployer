'use client'

import { useState } from 'react'

import type { FailoverDrill } from '@deployer/bff-contracts/modules/failover-execution/schemas'
import { Field, FormSheet, TextInput, Textarea } from '@deployer/ui/dashboard'

import { copy } from '@/domains/dr/copy'
import { useCreateFailoverDrill } from '@/domains/dr/hooks'
import {
    buildCreateDrillInput,
    drillFormErrors,
    emptyDrillForm,
    hasDrillFormErrors,
    newIdempotencyKey,
    type FailoverDrillForm,
} from '@/domains/dr/models/form-model'

import { MutationErrorAlert } from './error-alert'

export function DrillSheet({
    onClose,
    onCreated,
}: {
    readonly onClose: () => void
    readonly onCreated: (drill: FailoverDrill) => void
}) {
    const [form, setForm] = useState<FailoverDrillForm>(emptyDrillForm)
    const [showErrors, setShowErrors] = useState(false)
    const create = useCreateFailoverDrill({ onDone: onCreated })
    const errors = drillFormErrors(form)

    function updateForm(patch: Partial<FailoverDrillForm>) {
        setForm((current) => ({ ...current, ...patch }))
    }

    function submit() {
        setShowErrors(true)
        if (hasDrillFormErrors(errors)) return
        create.reset()
        create.mutate(buildCreateDrillInput(form, newIdempotencyKey()))
    }

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={copy.drillForm.createTitle}
            description={copy.drillForm.createDescription}
            submitLabel={copy.drillForm.submit}
            pending={create.pending}
            onSubmit={(event) => {
                event.preventDefault()
                submit()
            }}
        >
            <MutationErrorAlert error={create.error} />

            <Field
                label={copy.drillForm.scenarioLabel}
                hint={copy.drillForm.scenarioHint}
                error={showErrors ? errors.scenario : undefined}
                required
            >
                <TextInput
                    value={form.scenario}
                    placeholder={copy.drillForm.scenarioPlaceholder}
                    onChange={(event) => {
                        updateForm({ scenario: event.target.value })
                    }}
                    autoComplete="off"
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
                label={copy.drillForm.checklistLabel}
                hint={copy.drillForm.checklistHint}
                error={showErrors ? errors.checklistText : undefined}
                optional
            >
                <Textarea
                    rows={4}
                    value={form.checklistText}
                    placeholder={copy.drillForm.checklistPlaceholder}
                    onChange={(event) => {
                        updateForm({ checklistText: event.target.value })
                    }}
                />
            </Field>

            <Field
                label={copy.drillForm.notesLabel}
                hint={copy.drillForm.notesHint}
                error={showErrors ? errors.notes : undefined}
                optional
            >
                <Textarea
                    rows={3}
                    value={form.notes}
                    onChange={(event) => {
                        updateForm({ notes: event.target.value })
                    }}
                />
            </Field>
        </FormSheet>
    )
}
