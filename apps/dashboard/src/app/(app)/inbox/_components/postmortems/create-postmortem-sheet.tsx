'use client'

import type { InboxPostmortem } from '@deployer/bff-contracts'
import {
    errorMessage,
    Field,
    FormSheet,
    rules,
    Textarea,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useCreatePostmortem } from './postmortem-hooks'

const SUMMARY_MAX = 20_000
const ROOT_CAUSE_MAX = 20_000
const TITLE_MAX = 200

/**
 * Open a draft.
 *
 * Only the three fields a first draft needs are asked for; the rest (impact,
 * detection, contributing factors, lessons, action items) are edited on the
 * document, where the state machine and the action list live together.
 */
export function CreatePostmortemSheet({
    incidentId,
    open,
    onOpenChange,
    onCreated,
}: {
    incidentId: string
    open: boolean
    onOpenChange: (open: boolean) => void
    onCreated?: (document: InboxPostmortem) => void
}) {
    const create = useCreatePostmortem()
    const form = useFormState({
        initial: { title: '', summary: '', rootCause: '' },
        rules: {
            title: [
                rules.maxLength(
                    TITLE_MAX,
                    `Keep the title under ${String(TITLE_MAX)} characters`
                ),
            ],
            summary: [
                rules.maxLength(
                    SUMMARY_MAX,
                    `Keep the summary under ${String(SUMMARY_MAX)} characters`
                ),
            ],
            rootCause: [
                rules.maxLength(
                    ROOT_CAUSE_MAX,
                    `Keep the root cause under ${String(ROOT_CAUSE_MAX)} characters`
                ),
            ],
        },
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Create postmortem"
            description="A draft is editable until it is approved. The incident's title is the default."
            submitLabel="Create draft"
            pending={create.pending}
            error={create.error ? errorMessage(create.error) : undefined}
            onSubmit={form.submit((values) => {
                create.mutate(
                    {
                        incidentId,
                        body: {
                            ...(values.title.trim() === ''
                                ? {}
                                : { title: values.title.trim() }),
                            summary: values.summary,
                            rootCause: values.rootCause,
                        },
                    },
                    {
                        onSuccess: (document) => {
                            form.reset()
                            onOpenChange(false)
                            onCreated?.(document)
                        },
                    }
                )
            })}
        >
            <Field
                label="Title"
                optional
                hint="Defaults to the incident's title."
                error={form.error('title')}
            >
                <TextInput {...form.bind('title')} />
            </Field>
            <Field label="Summary" optional error={form.error('summary')}>
                <Textarea rows={4} {...form.bind('summary')} />
            </Field>
            <Field
                label="Root cause"
                optional
                hint="Required before the document can be approved."
                error={form.error('rootCause')}
            >
                <Textarea rows={4} {...form.bind('rootCause')} />
            </Field>
        </FormSheet>
    )
}
