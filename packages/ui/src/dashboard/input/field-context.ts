'use client'

import { createContext, useContext } from 'react'

/** What a `Field` tells the control inside it. Controls read this; call sites never wire ids. */
export interface FieldControl {
    id: string
    /**
     * The field wraps several controls (a radio group, a list of checkboxes). None of them may
     * take the field's single `id`: that gave every row the same id and pointed every label at
     * the first control.
     */
    group?: boolean
    describedBy: string | undefined
    invalid: boolean
    required: boolean
}

export const FieldContext = createContext<FieldControl | null>(null)

export function useFieldControl(): FieldControl | null {
    return useContext(FieldContext)
}

interface OwnAria {
    id?: string | undefined
    'aria-describedby'?: string | undefined
    'aria-invalid'?:
        boolean | 'true' | 'false' | 'grammar' | 'spelling' | undefined
    required?: boolean | undefined
}

/**
 * Merge a control's own props with the surrounding `Field`: explicit props win, descriptions are
 * joined. Returned object is spread onto the underlying element.
 */
export function fieldProps(field: FieldControl | null, own: OwnAria) {
    const describedBy =
        [own['aria-describedby'], field?.describedBy]
            .filter(Boolean)
            .join(' ') || undefined
    return {
        id: own.id ?? (field?.group === true ? undefined : field?.id),
        'aria-describedby': describedBy,
        'aria-invalid':
            own['aria-invalid'] ?? (field?.invalid ? true : undefined),
        required: own.required ?? (field?.required ? true : undefined),
    }
}
