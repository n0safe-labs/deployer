'use client'

import { cloneElement, useId, useState } from 'react'

import {
    Field,
    FieldDescription,
    FieldError,
    FieldLabel,
} from '@n0safe-labs/ui/components/shadcn/field'

import { useFormSubmitAttempted } from './form'

import type { FocusEvent, ChangeEvent, ReactElement, ReactNode } from 'react'

interface ControlProps {
    id?: string
    required?: boolean
    disabled?: boolean
    value?: unknown
    defaultValue?: unknown
    checked?: boolean
    onBlur?: (event: FocusEvent<HTMLElement>) => void
    onChange?: (event: ChangeEvent<HTMLElement>) => void
    'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling'
    'aria-describedby'?: string
    'aria-labelledby'?: string
}

export interface FormFieldProps {
    label: ReactNode
    /** A single control element — `Input`, `Textarea`, `Select`, a switch, etc. */
    children: ReactElement<ControlProps>
    /** Overrides the control's id, which is otherwise its own or generated. */
    id?: string
    /** One sentence that explains the field; pass it instead of relying on a placeholder. */
    hint?: ReactNode
    /** Alias of `hint`, used by the existing config views. */
    help?: ReactNode
    error?: ReactNode
    required?: boolean
    disabled?: boolean
    /**
     * Client-side check, run on change and shown after blur or first submit.
     * `error` wins when the server has a message.
     */
    validate?: (value: string) => ReactNode
}

function readControlValue(target: EventTarget | null): string | null {
    if (target instanceof HTMLInputElement) return target.value
    if (target instanceof HTMLTextAreaElement) return target.value
    if (target instanceof HTMLSelectElement) return target.value
    return null
}

function toText(value: unknown): string {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    if (Array.isArray(value)) {
        return value.filter((item) => typeof item === 'string').join(',')
    }
    return ''
}

function fieldValue(control: ControlProps, draft: string | undefined): string {
    if (draft !== undefined) return draft
    return toText(control.value ?? control.checked ?? control.defaultValue)
}

/**
 * One field unit: label (`htmlFor`) → control → hint → error, with ids and
 * `aria` wiring owned here so a call site cannot forget them.
 */
export function FormField({
    label,
    children,
    id,
    hint,
    help,
    error,
    required = false,
    disabled = false,
    validate,
}: FormFieldProps) {
    const generatedId = useId()
    const controlId = id ?? children.props.id ?? `form-field-${generatedId}`
    const labelId = `${controlId}-label`
    const helpId = `${controlId}-help`
    const errorId = `${controlId}-error`
    const description = hint ?? help
    const submitted = useFormSubmitAttempted()
    const [draft, setDraft] = useState<string | undefined>(undefined)
    const [blurred, setBlurred] = useState(false)

    const clientError = validate?.(fieldValue(children.props, draft))
    const shownError = error ?? (blurred || submitted ? clientError : undefined)
    const describedBy = [
        children.props['aria-describedby'],
        description ? helpId : null,
        shownError ? errorId : null,
    ]
        .filter(Boolean)
        .join(' ')
    const labelledBy = [
        children.props['aria-labelledby'],
        // Also names controls that a `<label for>` cannot label (switch, combobox trigger).
        labelId,
    ]
        .filter(Boolean)
        .join(' ')

    const childBlur = children.props.onBlur
    const childChange = children.props.onChange

    const control = cloneElement(children, {
        id: controlId,
        required: required || children.props.required,
        disabled: disabled || children.props.disabled,
        'aria-invalid': shownError ? true : children.props['aria-invalid'],
        'aria-labelledby': labelledBy,
        ...(describedBy ? { 'aria-describedby': describedBy } : {}),
        onBlur: (event: FocusEvent<HTMLElement>) => {
            childBlur?.(event)
            setBlurred(true)
            setDraft(readControlValue(event.target) ?? '')
        },
        onChange: (event: ChangeEvent<HTMLElement>) => {
            childChange?.(event)
            setDraft(readControlValue(event.target) ?? '')
        },
    })

    return (
        <Field
            data-invalid={shownError ? true : undefined}
            data-disabled={disabled || undefined}
        >
            <FieldLabel htmlFor={controlId} id={labelId}>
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
            {description ? (
                <FieldDescription id={helpId}>{description}</FieldDescription>
            ) : null}
            {shownError ? (
                <FieldError id={errorId}>{shownError}</FieldError>
            ) : null}
        </Field>
    )
}
