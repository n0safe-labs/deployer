'use client'

import { useEffect, useId, useRef } from 'react'

import {
    Field,
    FieldDescription,
    FieldError,
    FieldTitle,
} from '@n0safe-labs/ui/components/shadcn/field'

import type { ReactElement, ReactNode } from 'react'

export interface ComboboxFieldProps {
    label: ReactNode
    /**
     * A combobox that renders its own `role="combobox"` trigger and does not
     * forward `aria` props — `SearchableSelect`, `AutocompleteField`.
     */
    children: ReactElement
    id?: string
    hint?: ReactNode
    error?: ReactNode
    required?: boolean
}

/**
 * Accessible-name wrapper for the in-tree comboboxes. The trigger is named
 * here instead of inside `SearchableSelect`/`AutocompleteField` so those files
 * stay untouched.
 */
export function ComboboxField({
    label,
    children,
    id,
    hint,
    error,
    required = false,
}: ComboboxFieldProps) {
    const generatedId = useId()
    const fieldId = id ?? `combobox-field-${generatedId}`
    const labelId = `${fieldId}-label`
    const hintId = `${fieldId}-hint`
    const errorId = `${fieldId}-error`
    const wrapperRef = useRef<HTMLDivElement>(null)
    const describedBy = [hint ? hintId : null, error ? errorId : null]
        .filter(Boolean)
        .join(' ')
    const invalid = Boolean(error)

    useEffect(() => {
        const trigger =
            wrapperRef.current?.querySelector<HTMLElement>('[role="combobox"]')
        if (!trigger) return

        trigger.setAttribute('aria-labelledby', labelId)
        if (describedBy) trigger.setAttribute('aria-describedby', describedBy)
        else trigger.removeAttribute('aria-describedby')

        if (invalid) trigger.setAttribute('aria-invalid', 'true')
        else trigger.removeAttribute('aria-invalid')

        if (required) trigger.setAttribute('aria-required', 'true')
        else trigger.removeAttribute('aria-required')
    }, [labelId, describedBy, invalid, required])

    return (
        <Field data-invalid={error ? true : undefined}>
            <div ref={wrapperRef}>
                <FieldTitle id={labelId}>
                    {label}
                    {required ? (
                        <>
                            <span
                                aria-hidden="true"
                                className="text-destructive"
                            >
                                *
                            </span>
                            <span className="sr-only">(required)</span>
                        </>
                    ) : null}
                </FieldTitle>
                {children}
            </div>
            {hint ? (
                <FieldDescription id={hintId}>{hint}</FieldDescription>
            ) : null}
            {error ? <FieldError id={errorId}>{error}</FieldError> : null}
        </Field>
    )
}
