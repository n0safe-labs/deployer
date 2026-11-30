'use client'

import { createContext, useContext, useState } from 'react'

import type { ReactNode } from 'react'

const SubmitAttemptedContext = createContext(false)

/**
 * True once the enclosing `<Form>` has been submitted, which is when field
 * errors are allowed to appear. Fields outside a `<Form>` keep the `false`.
 */
export function useFormSubmitAttempted(): boolean {
    return useContext(SubmitAttemptedContext)
}

interface FormBaseProps {
    children: ReactNode
    /** Lets a submit button outside the form (e.g. a sheet footer) join it. */
    id?: string
    className?: string
    /** Blocks submission while a mutation is in flight. */
    pending?: boolean
}

export interface FormSubmitProps extends FormBaseProps {
    /** Enter and the submit button run `onSubmit`. */
    mode?: 'submit'
    onSubmit: () => void
    onStep?: never
}

export interface FormStepProps extends FormBaseProps {
    /**
     * Wizard step: Enter advances the step through `onStep`. There is no
     * submit handler in this mode, so Enter can never trigger the action that
     * follows the last step (e.g. a deploy).
     */
    mode: 'step'
    onStep: () => void
    onSubmit?: never
}

export type FormProps = FormSubmitProps | FormStepProps

/** The only `<form>` in the tree: Enter submits once, and only in submit mode. */
export function Form(props: FormProps) {
    const { children, className, id, pending = false } = props
    const [attempted, setAttempted] = useState(false)

    return (
        <SubmitAttemptedContext.Provider value={attempted}>
            <form
                id={id}
                aria-busy={pending || undefined}
                className={className}
                noValidate
                onSubmit={(event) => {
                    event.preventDefault()
                    if (pending) return
                    setAttempted(true)
                    if (props.mode === 'step') props.onStep()
                    else props.onSubmit()
                }}
            >
                {children}
            </form>
        </SubmitAttemptedContext.Provider>
    )
}
