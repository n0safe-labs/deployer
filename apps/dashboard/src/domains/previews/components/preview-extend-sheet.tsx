'use client'

import { useState } from 'react'

import type { PullRequestPreview } from '@deployer/bff-contracts/modules/previews'
import {
    errorMessage,
    Field,
    FormSheet,
    TextInput,
} from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import { useExtendPrPreview } from '../pr-previews/hooks'

/** Extend one preview's TTL by a whole number of hours. */
export function PreviewExtendSheet({
    preview,
    onClose,
}: {
    preview: Pick<
        PullRequestPreview,
        'id' | 'serviceName' | 'pullRequestNumber'
    >
    onClose: () => void
}) {
    const extend = useExtendPrPreview()
    const [hours, setHours] = useState('24')
    const [fieldError, setFieldError] = useState<string | null>(null)
    const label = `${preview.serviceName} #${String(preview.pullRequestNumber)}`

    return (
        <FormSheet
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={previewCopy.actions.extendTitle(label)}
            description={previewCopy.actions.extendDescription}
            submitLabel={previewCopy.actions.extendSubmit}
            pending={extend.pending}
            error={extend.error ? errorMessage(extend.error) : undefined}
            onSubmit={(event) => {
                event.preventDefault()
                const parsed = Number(hours)
                if (
                    hours.trim() === '' ||
                    !Number.isInteger(parsed) ||
                    parsed < 1 ||
                    parsed > 2160
                ) {
                    setFieldError(previewCopy.actions.extendValidation)
                    return
                }
                setFieldError(null)
                extend.mutate(
                    { id: preview.id, hours: parsed },
                    { onSuccess: onClose }
                )
            }}
        >
            <Field
                label={previewCopy.actions.extendHoursLabel}
                hint={previewCopy.actions.extendHoursHint}
                error={fieldError ?? undefined}
                required
            >
                <TextInput
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={2160}
                    value={hours}
                    placeholder={previewCopy.actions.extendPlaceholder}
                    onChange={(event) => {
                        setHours(event.target.value)
                    }}
                />
            </Field>
        </FormSheet>
    )
}
