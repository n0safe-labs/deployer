'use client'

import { cloneElement, useId } from 'react'

import {
    Field,
    FieldDescription,
    FieldError,
    FieldLabel,
} from '@n0safe-labs/ui/components/shadcn/field'

import type { ReactElement, ReactNode } from 'react'

interface ControlProps {
    id?: string
    required?: boolean
    'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling'
    'aria-describedby'?: string
}

export interface FormFieldProps {
    label: ReactNode
    /** A single control element — `Input`, `Textarea`, `Select`, a switch, etc. */
    children: ReactElement<ControlProps>
    /** Overrides the control's id, which is otherwise its own or generated. */
    id?: string
    help?: ReactNode
    error?: ReactNode
    required?: boolean
}

/**
 * One field unit: label (`htmlFor`) → control → help → error, with ids and
 * `aria` wiring owned here so a call site cannot forget them.
 */
export function FormField({
    label,
    children,
    id,
    help,
    error,
    required = false,
}: FormFieldProps) {
    const generatedId = useId()
    const controlId = id ?? children.props.id ?? `form-field-${generatedId}`
    const helpId = `${controlId}-help`
    const errorId = `${controlId}-error`
    const describedBy = [
        children.props['aria-describedby'],
        help ? helpId : null,
        error ? errorId : null,
    ]
        .filter(Boolean)
        .join(' ')

    const control = cloneElement(children, {
        id: controlId,
        required: required || children.props.required,
        'aria-invalid': error ? true : children.props['aria-invalid'],
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    })

    return (
        <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor={controlId}>
                {label}
                {required ? (
                    <>
                        <span aria-hidden="true" className="text-destructive">
                            *
                        </span>
                        <span className="sr-only">(required)</span>
                    </>
                ) : null}
            </FieldLabel>
            {control}
            {help ? (
                <FieldDescription id={helpId}>{help}</FieldDescription>
            ) : null}
            {error ? <FieldError id={errorId}>{error}</FieldError> : null}
        </Field>
    )
}
