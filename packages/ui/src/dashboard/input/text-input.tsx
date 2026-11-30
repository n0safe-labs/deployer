'use client'

import type { ComponentProps } from 'react'

import { cn } from '../lib/cn'

import { CONTROL } from './control-styles'
import { fieldProps, useFieldControl } from './field-context'

/**
 * A single-line input. Inside a `Field` it is wired automatically. `mono` is for values that are
 * machine text (ids, hostnames, tokens), the same rule as `MonoId`.
 */
export function TextInput({
    className,
    mono = false,
    type = 'text',
    ...props
}: ComponentProps<'input'> & { mono?: boolean }) {
    const field = useFieldControl()
    return (
        <input
            type={type}
            {...props}
            {...fieldProps(field, props)}
            className={cn(CONTROL, 'h-9', mono && 'font-mono', className)}
        />
    )
}

/** A multi-line input. Grows vertically only; 3 rows by default. */
export function Textarea({
    className,
    mono = false,
    rows = 3,
    ...props
}: ComponentProps<'textarea'> & { mono?: boolean }) {
    const field = useFieldControl()
    return (
        <textarea
            rows={rows}
            {...props}
            {...fieldProps(field, props)}
            className={cn(
                CONTROL,
                'min-h-20 resize-y py-2',
                mono && 'font-mono',
                className
            )}
        />
    )
}
