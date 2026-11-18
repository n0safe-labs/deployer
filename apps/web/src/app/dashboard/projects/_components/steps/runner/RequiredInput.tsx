'use client'

import { Input } from '@n0safe-labs/ui/components/shadcn/input'

import { RequiredError } from '../required-error'

/** Text input for a required runner field: shows the "required" error once left empty. */
export function RequiredInput({
    id,
    value,
    onChange,
    onBlur,
    touched,
    message,
    placeholder,
    className,
}: {
    id?: string
    value: string
    onChange: (next: string) => void
    onBlur: () => void
    touched: boolean
    message: string
    placeholder?: string
    className?: string
}) {
    const invalid = touched && value.trim() === ''
    const errorId = id ? `${id}-error` : undefined
    return (
        <>
            <Input
                id={id}
                value={value}
                onChange={(e) => {
                    onChange(e.target.value)
                }}
                onBlur={onBlur}
                placeholder={placeholder}
                className={className}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? errorId : undefined}
                required
            />
            <RequiredError
                id={errorId}
                touched={touched}
                value={value}
                message={message}
            />
        </>
    )
}
