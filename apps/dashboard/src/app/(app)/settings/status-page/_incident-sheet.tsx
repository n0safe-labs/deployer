'use client'

import { useState } from 'react'

import { usePostIncident } from '@/domains/status-page/hooks'
import {
    IMPACT_LABEL,
    IMPACTS,
    INCIDENT_STATE_LABEL,
    INCIDENT_STATES,
    type Impact,
    type IncidentState,
} from '@/domains/status-page/mock-data'

import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Select,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

function toImpact(value: string): Impact {
    return IMPACTS.find((impact) => impact === value) ?? 'minor'
}

function toState(value: string): IncidentState {
    return INCIDENT_STATES.find((state) => state === value) ?? 'investigating'
}

/** Post a public incident: a title, how bad it is, where it stands and what readers are told. */
export function IncidentSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const [impact, setImpact] = useState<Impact>('minor')
    const [state, setState] = useState<IncidentState>('investigating')
    const form = useFormState({
        initial: { title: '', update: '' },
        rules: {
            title: [rules.required('Enter a title'), rules.maxLength(120)],
            update: [rules.required('Write what readers should know'), rules.maxLength(1000)],
        },
    })
    const clear = () => {
        form.reset()
        setImpact('minor')
        setState('investigating')
    }
    const post = usePostIncident({
        onSuccess: () => {
            clear()
            onOpenChange(false)
        },
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) clear()
                onOpenChange(next)
            }}
            title="Post an incident"
            description="Shown on the public status page and added to the history."
            submitLabel="Post incident"
            pending={post.pending}
            onSubmit={form.submit((values) => {
                post.mutate({
                    title: values.title.trim(),
                    update: values.update.trim(),
                    impact,
                    state,
                })
            })}
            {...(post.error ? { error: errorMessage(post.error) } : {})}
        >
            <Field label="Title" error={form.error('title')} required>
                <TextInput {...form.bind('title')} autoComplete="off" />
            </Field>
            <Field label="Impact">
                <Select
                    value={impact}
                    onValueChange={(value) => {
                        setImpact(toImpact(value))
                    }}
                    options={IMPACTS.map((entry) => ({ value: entry, label: IMPACT_LABEL[entry] }))}
                />
            </Field>
            <Field label="Status">
                <Select
                    value={state}
                    onValueChange={(value) => {
                        setState(toState(value))
                    }}
                    options={INCIDENT_STATES.map((entry) => ({
                        value: entry,
                        label: INCIDENT_STATE_LABEL[entry],
                    }))}
                />
            </Field>
            <Field label="Update" hint="Plain text. Say what is affected and what you are doing." error={form.error('update')} required>
                <Textarea {...form.bind('update')} rows={4} />
            </Field>
        </FormSheet>
    )
}
