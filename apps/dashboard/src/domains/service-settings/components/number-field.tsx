'use client'

import { useEffect, useState } from 'react'

import { TextInput } from '@deployer/ui/dashboard'

/**
 * A numeric settings field.
 *
 * Settings are numbers on the wire, not strings: the old input sent the raw text when it could not
 * parse it, so the only feedback was a server `type` error after Save. This field keeps the text
 * being typed locally, emits a finite number (or `null` to unset), and never emits text.
 */
export function NumberField({
    value,
    onChange,
    min,
    max,
    step,
    unit,
    disabled,
    mono = true,
    ariaLabel,
    placeholder,
}: {
    value: unknown
    onChange: (next: number | null) => void
    min?: number | undefined
    max?: number | undefined
    step?: number | undefined
    unit?: string | undefined
    disabled?: boolean | undefined
    mono?: boolean | undefined
    ariaLabel?: string | undefined
    placeholder?: string | undefined
}) {
    const [text, setText] = useState(
        typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
    )

    // The form resets the draft (or a group value reloads): reflect a cleared value.
    useEffect(() => {
        if (value === null || value === undefined) {
            // eslint-disable-next-line react-hooks/set-state-in-effect -- the text adopts a value cleared or reset by the form
            setText((current) => (current === '' ? current : ''))
            return
        }
        if (typeof value === 'number' && Number.isFinite(value)) {
            setText((current) => (current === '' ? String(value) : current))
        }
    }, [value])

    return (
        <div className="flex items-center gap-2">
            <TextInput
                type="number"
                inputMode="decimal"
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                mono={mono}
                placeholder={placeholder}
                aria-label={ariaLabel}
                value={text}
                onChange={(event) => {
                    const raw = event.target.value
                    setText(raw)
                    if (raw.trim() === '') {
                        onChange(null)
                        return
                    }
                    const parsed = Number(raw)
                    if (Number.isFinite(parsed)) onChange(parsed)
                }}
            />
            {unit === undefined ? null : (
                <span className="text-muted-foreground text-xs">{unit}</span>
            )}
        </div>
    )
}
