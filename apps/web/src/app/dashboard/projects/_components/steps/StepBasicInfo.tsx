'use client'

import { TagInput } from 'emblor'
import { useState } from 'react'

import {
    Field,
    FieldLabel,
    FieldDescription,
    FieldGroup,
    FieldSet,
    FieldLegend,
} from '@n0safe-labs/ui/components/shadcn/field'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Textarea } from '@n0safe-labs/ui/components/shadcn/textarea'

import { FormField } from '@/components/forms'

import { requiredMessage } from './required-error'

import type { CreateServiceFormApi } from '../CreateService.hook'

/* ─── TagField wrapper ─── */
function TagField({
    value,
    onChange,
}: {
    value: string[]
    onChange: (next: string[]) => void
}) {
    const [activeTagIndex, setActiveTagIndex] = useState<number | null>(null)
    const tags: { id: string; text: string }[] = value.map((t, i) => ({
        id: String(i),
        text: t,
    }))
    return (
        <TagInput
            activeTagIndex={activeTagIndex}
            setActiveTagIndex={setActiveTagIndex}
            tags={tags}
            setTags={(newTags) => {
                onChange(
                    (typeof newTags === 'function'
                        ? newTags(tags)
                        : newTags
                    ).map((t) => t.text)
                )
            }}
            placeholder="Add a tag…"
            delimiterList={[',']}
            addOnPaste
            addTagsOnBlur
        />
    )
}

export function StepBasicInfo({ form }: { form: CreateServiceFormApi }) {
    return (
        <FieldSet>
            <FieldLegend>Service details</FieldLegend>
            <FieldDescription>
                Name your service. Where its code comes from and how it runs are
                set in the next steps.
            </FieldDescription>
            <FieldGroup>
                <form.Field
                    name="basicInfo.name"
                    children={(field) => {
                        return (
                            <FormField
                                label="Service name"
                                required
                                hint="Shown across the dashboard. Pick something your team will recognise."
                                error={requiredMessage(
                                    field.state.meta.isTouched,
                                    field.state.value,
                                    'Give the service a name.'
                                )}
                            >
                                <Input
                                    value={field.state.value}
                                    onBlur={field.handleBlur}
                                    onChange={(e) => {
                                        field.handleChange(e.target.value)
                                    }}
                                    placeholder="api-gateway"
                                    autoComplete="off"
                                />
                            </FormField>
                        )
                    }}
                />
                <form.Field
                    name="basicInfo.description"
                    children={(field) => (
                        <FormField
                            label="Description"
                            hint="What this service does. Optional."
                        >
                            <Textarea
                                value={field.state.value ?? ''}
                                onBlur={field.handleBlur}
                                onChange={(e) => {
                                    field.handleChange(e.target.value)
                                }}
                                placeholder="What does this service do?"
                                className="min-h-20 resize-y"
                            />
                        </FormField>
                    )}
                />
                <form.Field
                    name="basicInfo.tags"
                    children={(field) => (
                        <Field
                            role="group"
                            aria-labelledby="service-tags-label"
                        >
                            <FieldLabel id="service-tags-label">
                                Tags
                            </FieldLabel>
                            <TagField
                                value={field.state.value ?? []}
                                onChange={(next) => {
                                    field.handleChange(next)
                                }}
                            />
                            <FieldDescription>
                                Tags for organizing and filtering services.
                            </FieldDescription>
                        </Field>
                    )}
                />
            </FieldGroup>
        </FieldSet>
    )
}
