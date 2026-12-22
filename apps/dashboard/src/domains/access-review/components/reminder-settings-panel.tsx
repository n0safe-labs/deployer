'use client'

import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    Panel,
    SkeletonRows,
    Switch,
    TextInput,
} from '@deployer/ui/dashboard'

import { ACCESS_REVIEW_EXTENSION_COPY } from '../copy'
import {
    useAccessReviewReminderSettings,
    useUpdateAccessReviewReminderSettings,
} from '../hooks'
import {
    reminderSettingsFormFromView,
    reminderSettingsSourceLabel,
    reminderSettingsUpdateFromForm,
    reminderSettingsUpdatedLabel,
    type ReminderSettingsForm,
    type ReminderSettingsFormErrors,
} from '../model'

function messageOf(error: unknown, fallback: string): string {
    return error instanceof Error && error.message.trim() !== ''
        ? error.message
        : fallback
}

/** Per-organization scheduler cadence and cap for access-review reminders. */
export function ReminderSettingsPanel({ canWrite }: { canWrite: boolean }) {
    const copy = ACCESS_REVIEW_EXTENSION_COPY.reminderSettings
    const query = useAccessReviewReminderSettings()
    const update = useUpdateAccessReviewReminderSettings()
    const [override, setOverride] = useState<ReminderSettingsForm | null>(null)
    const [errors, setErrors] = useState<ReminderSettingsFormErrors>({})

    const view = query.data
    const base = reminderSettingsFormFromView(view)
    const form = override ?? base
    const dirty = override !== null

    const patch = (next: Partial<ReminderSettingsForm>) => {
        setOverride({ ...form, ...next })
        setErrors({})
    }

    const save = () => {
        const parsed = reminderSettingsUpdateFromForm(form)
        if (!parsed.ok) {
            setErrors(parsed.errors)
            return
        }
        update.mutate(parsed.value, {
            onSuccess: () => {
                setOverride(null)
                setErrors({})
            },
        })
    }

    return (
        <Panel title={copy.title} description={copy.description} padded>
            <div className="space-y-4">
                {query.isError && view === undefined ? (
                    <InlineAlert tone="danger" title={copy.readRefused}>
                        {messageOf(query.error, copy.readRefused)}
                    </InlineAlert>
                ) : query.isPending && view === undefined ? (
                    <SkeletonRows rows={4} />
                ) : (
                    <>
                        <div className="text-muted-foreground space-y-1 text-sm">
                            <p>{reminderSettingsSourceLabel(view)}</p>
                            <p>{reminderSettingsUpdatedLabel(view)}</p>
                        </div>
                        <Switch
                            checked={form.enabled}
                            disabled={!canWrite || update.isPending}
                            onCheckedChange={(checked) => {
                                patch({ enabled: checked })
                            }}
                            label={copy.enabledLabel}
                            description={copy.enabledHint}
                        />
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Field
                                label={copy.cadenceLabel}
                                hint={copy.cadenceHint}
                                error={errors.cadenceHours}
                            >
                                <TextInput
                                    value={form.cadenceHours}
                                    disabled={!canWrite || update.isPending}
                                    inputMode="numeric"
                                    placeholder={copy.cadencePlaceholder}
                                    onChange={(event) => {
                                        patch({
                                            cadenceHours: event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                            <Field
                                label={copy.maxLabel}
                                hint={copy.maxHint}
                                error={errors.maxRemindersPerCampaign}
                            >
                                <TextInput
                                    value={form.maxRemindersPerCampaign}
                                    disabled={!canWrite || update.isPending}
                                    inputMode="numeric"
                                    placeholder={copy.maxPlaceholder}
                                    onChange={(event) => {
                                        patch({
                                            maxRemindersPerCampaign:
                                                event.target.value,
                                        })
                                    }}
                                />
                            </Field>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                variant="primary"
                                loading={update.isPending}
                                disabled={
                                    !canWrite || !dirty || update.isPending
                                }
                                onClick={save}
                            >
                                {copy.save}
                            </Button>
                            {dirty ? (
                                <Button
                                    variant="quiet"
                                    disabled={update.isPending}
                                    onClick={() => {
                                        setOverride(null)
                                        setErrors({})
                                    }}
                                >
                                    {copy.reset}
                                </Button>
                            ) : null}
                        </div>
                        {update.error ? (
                            <InlineAlert
                                tone="danger"
                                title={copy.writeRefused}
                            >
                                {messageOf(update.error, copy.writeRefused)}
                            </InlineAlert>
                        ) : null}
                    </>
                )}
            </div>
        </Panel>
    )
}
