'use client'

import { useState } from 'react'

import { Field, Textarea } from '@deployer/ui/dashboard'

/**
 * The second way to edit settings: the same object the typed form builds, as JSON.
 *
 * It is not an escape hatch around validation — the server validates the same payload — but it is
 * the only sane way to paste a whole configuration, and it keeps working for a key the form has
 * not grown an editor for yet. `null` unset a key; a key absent from the object is untouched.
 */
export function JsonLane({
    seed,
    onChange,
    hint,
}: {
    /** The values to start from when the lane opens (the parent remounts it per session). */
    seed: Record<string, unknown>
    onChange: (values: Record<string, unknown> | null) => void
    hint?: string
}) {
    const [text, setText] = useState(() => JSON.stringify(seed, null, 2))
    const [error, setError] = useState<string | null>(null)

    return (
        <Field
            label="Settings JSON"
            hint={
                hint ??
                'One object of setting keys. null unsets a key; a key you leave out is untouched.'
            }
            group
        >
            <Textarea
                value={text}
                rows={16}
                mono
                aria-label="Settings JSON"
                aria-invalid={error !== null}
                onChange={(event) => {
                    setText(event.target.value)
                    try {
                        const parsed = JSON.parse(event.target.value) as unknown
                        if (
                            parsed === null ||
                            typeof parsed !== 'object' ||
                            Array.isArray(parsed)
                        ) {
                            setError('The value must be a JSON object.')
                            onChange(null)
                            return
                        }
                        setError(null)
                        onChange(parsed as Record<string, unknown>)
                    } catch {
                        setError('Not valid JSON.')
                        onChange(null)
                    }
                }}
            />
            {error === null ? null : (
                <p className="text-destructive text-xs">{error}</p>
            )}
        </Field>
    )
}
