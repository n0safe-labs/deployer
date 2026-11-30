'use client'

import { CircleAlert } from 'lucide-react'
import { useId, type ReactNode } from 'react'

import { cn } from '../lib/cn'

import { FieldContext, type FieldControl } from './field-context'

/**
 * A labelled form control. The label, hint and error are wired to the control for you
 * (`htmlFor`, `aria-describedby`, `aria-invalid`, `required`): put one control inside and give
 * it no ids.
 *
 * ```tsx
 * <Field label="Project name" hint="Lowercase, no spaces." error={errors.name} required>
 *   <TextInput {...form.bind('name')} />
 * </Field>
 * ```
 *
 * For a control that is a GROUP (radio group, segmented control), pass `group`: the label then
 * names the group instead of pointing at one input.
 *
 * Copy: labels are nouns in sentence case ("Project name"); errors say what to do ("Enter a
 * name"), never just "Invalid".
 */
export function Field({
    label,
    hint,
    error,
    required = false,
    optional = false,
    group = false,
    hideLabel = false,
    className,
    children,
}: {
    label: string
    /** Help shown under the label, always visible. */
    hint?: ReactNode
    /** Shown under the control with an icon; also marks the control invalid. */
    error?: string | undefined
    /** Adds a marker and sets `required` on the control. */
    required?: boolean
    /** Adds "(optional)" after the label. Prefer this over marking everything required. */
    optional?: boolean
    group?: boolean
    /** Keep the label for assistive tech but do not show it (search fields). */
    hideLabel?: boolean
    className?: string
    children: ReactNode
}) {
    const base = useId()
    const controlId = `${base}-control`
    const labelId = `${base}-label`
    const hintId = `${base}-hint`
    const errorId = `${base}-error`

    const describedBy =
        [hint ? hintId : undefined, error ? errorId : undefined]
            .filter(Boolean)
            .join(' ') || undefined

    const control: FieldControl = {
        id: controlId,
        group,
        describedBy,
        invalid: Boolean(error),
        required,
    }

    const labelClass = cn('text-sm font-medium', hideLabel && 'sr-only')
    const labelContent = (
        <>
            {label}
            {required ? (
                <span aria-hidden className="text-muted-foreground">
                    {' '}
                    *
                </span>
            ) : null}
            {optional ? (
                <span className="text-muted-foreground font-normal">
                    {' '}
                    (optional)
                </span>
            ) : null}
        </>
    )

    return (
        <FieldContext.Provider value={control}>
            <div
                role={group ? 'group' : undefined}
                aria-labelledby={group ? labelId : undefined}
                aria-describedby={group ? describedBy : undefined}
                className={cn('space-y-1.5', className)}
            >
                {group ? (
                    <span id={labelId} className={cn('block', labelClass)}>
                        {labelContent}
                    </span>
                ) : (
                    <label
                        htmlFor={controlId}
                        className={cn('block', labelClass)}
                    >
                        {labelContent}
                    </label>
                )}
                {hint ? (
                    <p id={hintId} className="text-muted-foreground text-sm">
                        {hint}
                    </p>
                ) : null}
                {children}
                {error ? (
                    <p
                        id={errorId}
                        aria-live="polite"
                        className="text-fault flex items-start gap-1.5 text-sm"
                    >
                        <CircleAlert
                            aria-hidden
                            className="mt-0.5 size-4 shrink-0"
                        />
                        <span>{error}</span>
                    </p>
                ) : null}
            </div>
        </FieldContext.Provider>
    )
}
