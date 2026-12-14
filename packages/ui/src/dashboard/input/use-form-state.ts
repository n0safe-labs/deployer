'use client'

import { useForm, useSelector } from '@tanstack/react-form'
import { useState, type ChangeEvent, type SyntheticEvent } from 'react'

import {
    hasErrors,
    isDirty,
    validateFields,
    type FormErrors,
    type Rules,
} from '../lib/form-model/form-model'
import {
    isRequired,
    isVisible,
    normalizeForm,
    payloadOf,
    validateSpec,
    type FormSpec,
} from '../lib/form-spec/form-spec'

type StringKeys<T> = {
    [K in keyof T]: T[K] extends string ? K : never
}[keyof T] &
    string

export interface UseFormStateOptions<T extends Record<string, unknown>> {
    initial: T
    /** Declarative per-field rules (see `rules`). */
    rules?: Rules<T>
    /** Anything the rules cannot say (two fields that must agree). Merged over `rules`. */
    validate?: (values: T) => FormErrors<T>
    /**
     * Fields that exist only in some states. When given, hidden fields are cleared on change,
     * skipped by validation, and omitted by `payload()`.
     */
    spec?: FormSpec<T>
}

export interface FormState<T extends Record<string, unknown>> {
    values: T
    set: <K extends keyof T>(key: K, value: T[K]) => void
    setValues: (patch: Partial<T>) => void
    /** Props for a `TextInput` / `Textarea` bound to a string field. */
    bind: <K extends StringKeys<T>>(
        key: K
    ) => {
        name: K
        value: string
        onChange: (
            event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
        ) => void
        onBlur: () => void
    }
    /** The error to SHOW for a field: only after it was left or a submit was attempted. */
    error: (key: keyof T & string) => string | undefined
    /** Every current error, shown or not. */
    errors: FormErrors<T>
    isValid: boolean
    dirty: boolean
    submitting: boolean
    /**
     * Returns the `<form onSubmit>` handler: it prevents the browser submit, reveals all errors,
     * focuses the first invalid field, and only calls `onValid` with the values when everything
     * passes. While an async `onValid` runs, `submitting` is true.
     */
    submit: (
        onValid: (values: T) => void | Promise<void>
    ) => (event?: SyntheticEvent<HTMLFormElement>) => void
    /** Errors from the server ("name already taken"), cleared per field as it is edited. */
    setServerErrors: (errors: FormErrors<T>) => void
    /** Back to the initial values (or to `next`, which also becomes the new baseline). */
    reset: (next?: T) => void
    /** Does this field exist in the form's current state? True without a `spec`. */
    visible: (key: keyof T & string) => boolean
    /** Is it required *in this state*? */
    required: (key: keyof T & string) => boolean
    /** Why the field is not editable here, when the spec says so. */
    note: (key: keyof T & string) => string | undefined
    /** Only the fields that exist in this state — what to send. */
    payload: () => Partial<T>
}

/**
 * The app's form facade over TanStack Form. `values`, changes and resets are owned by a
 * `useForm` instance; this hook adds the things the console's forms need everywhere: the
 * declarative `rules`/`spec` model, errors that stay quiet until blur or submit, server
 * errors that clear as the field is edited, and the busy state of an async submit.
 *
 * The public shape is unchanged, so every existing form (34 files) gains TanStack Form's
 * state model, devtools registration and reset semantics without touching call sites.
 *
 * ```tsx
 * const form = useFormState({
 *   initial: { name: '', repo: '' },
 *   rules: { name: [rules.required('Enter a project name')] },
 * })
 * <form onSubmit={form.submit((values) => create.mutate(values))}>
 *   <Field label="Name" error={form.error('name')} required><TextInput {...form.bind('name')} /></Field>
 * </form>
 * ```
 */
export function useFormState<T extends Record<string, unknown>>(
    options: UseFormStateOptions<T>
): FormState<T> {
    const form = useForm({
        defaultValues: options.initial,
    })
    const values = useSelector(form.store, (state) => state.values)
    const [baseline, setBaseline] = useState<T>(options.initial)
    const [touched, setTouched] = useState<Record<string, boolean>>({})
    const [attempted, setAttempted] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [serverErrors, setServerErrorsState] = useState<FormErrors<T>>({})

    function validateAll(current: T): FormErrors<T> {
        const specErrors: Record<string, string | undefined> =
            options.spec === undefined
                ? {}
                : validateSpec(options.spec, current, {
                      required: (key) => `Enter ${key}`,
                  })
        const merged: Record<string, string | undefined> = {
            ...specErrors,
            ...(options.rules ? validateFields(current, options.rules) : {}),
            ...(options.validate ? options.validate(current) : {}),
        }
        return merged as FormErrors<T>
    }

    const withState = (next: T): T =>
        options.spec === undefined ? next : normalizeForm(options.spec, next)

    const errors: FormErrors<T> = { ...validateAll(values), ...serverErrors }

    function clearServerError(key: string) {
        setServerErrorsState((previous) => {
            if (!(key in previous)) return previous
            const next: Record<string, string | undefined> = { ...previous }
            Reflect.deleteProperty(next, key)
            return next as FormErrors<T>
        })
    }

    /** Write a whole values object through the form, applying the spec's normalization. */
    function replace(next: T) {
        const normalized = withState(next)
        for (const key of Object.keys(normalized) as (keyof T & string)[]) {
            if (!Object.is(form.state.values[key], normalized[key])) {
                form.setFieldValue(key, normalized[key] as never)
            }
        }
    }

    function set<K extends keyof T>(key: K, value: T[K]) {
        replace({ ...form.state.values, [key]: value })
        clearServerError(String(key))
    }

    return {
        values,
        set,
        setValues: (patch) => {
            replace({ ...form.state.values, ...patch })
            for (const key of Object.keys(patch)) clearServerError(key)
        },
        bind: (key) => ({
            name: key,
            value: String(values[key]),
            onChange: (event) => {
                set(key, event.target.value as unknown as T[typeof key])
            },
            onBlur: () => {
                setTouched((previous) => ({ ...previous, [key]: true }))
            },
        }),
        error: (key) =>
            touched[key] === true || attempted ? errors[key] : undefined,
        errors,
        isValid: !hasErrors(errors),
        dirty: isDirty(values, baseline),
        submitting,
        submit: (onValid) => (event) => {
            event?.preventDefault()
            setAttempted(true)
            if (hasErrors({ ...validateAll(values), ...serverErrors })) {
                const formElement = event?.currentTarget
                // Focus after the errors have rendered so `aria-invalid` is set.
                setTimeout(() => {
                    formElement
                        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
                        ?.focus()
                }, 0)
                return
            }
            setSubmitting(true)
            void (async () => {
                try {
                    await onValid(values)
                } finally {
                    setSubmitting(false)
                }
            })()
        },
        setServerErrors: (next) => {
            setServerErrorsState(next)
            setAttempted(true)
        },
        visible: (key) =>
            options.spec === undefined
                ? true
                : isVisible(options.spec, key, values),
        required: (key) =>
            options.spec === undefined
                ? false
                : isRequired(options.spec, key, values),
        note: (key) =>
            options.spec?.fields
                .find((field) => field.key === key)
                ?.note?.(values),
        payload: () =>
            options.spec === undefined
                ? { ...values }
                : payloadOf(options.spec, values),
        reset: (next) => {
            const target = next ?? baseline
            form.reset(target)
            if (next) setBaseline(next)
            setTouched({})
            setAttempted(false)
            setServerErrorsState({})
        },
    }
}
