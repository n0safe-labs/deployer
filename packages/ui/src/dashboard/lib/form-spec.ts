import type { FormErrors, Rule, Rules } from './form-model'

/**
 * A field that exists only in some states of the form.
 *
 * The dashboard's forms are not flat: a service can be an application, a worker or a
 * database, and it can come from git or from an image. Which fields exist, which are
 * required and which rules apply all change with that choice. Doing it with `{condition ? (
 * <Field/> ) : null}` at every call site leaves three holes: hidden fields are still
 * validated, still submitted, and stale values come back when the state returns.
 *
 * A `FormSpec` closes them:
 * - `visible(values)` decides whether the field exists at all;
 * - `required` may depend on the same values;
 * - `normalizeForm` clears a field that stopped existing;
 * - `validateSpec` only validates fields that exist;
 * - `payloadOf` only returns fields that exist.
 */
export interface FormField<T> {
    key: keyof T & string
    /** Exists in this state? Default: always. */
    visible?: (values: Readonly<T>) => boolean
    /** Required in this state? Default: not required. */
    required?: boolean | ((values: Readonly<T>) => boolean)
    /** The message when it is required and empty. Defaults to "Enter <key>". */
    requiredMessage?: string
    /** Rules for this field, or a function of the whole form when they depend on it. */
    rules?:
        | readonly Rule<string>[]
        | ((values: Readonly<T>) => readonly Rule<string>[])
    /** Why the field is not editable here (rendered instead of the control). */
    note?: (values: Readonly<T>) => string | undefined
}

export interface FormSpec<T> {
    initial: T
    fields: readonly FormField<T>[]
}

export function fieldOf<T>(
    spec: FormSpec<T>,
    key: keyof T & string
): FormField<T> | undefined {
    return spec.fields.find((field) => field.key === key)
}

export function isVisible<T>(
    spec: FormSpec<T>,
    key: keyof T & string,
    values: Readonly<T>
): boolean {
    const field = fieldOf(spec, key)
    return field?.visible === undefined ? true : field.visible(values)
}

export function isRequired<T>(
    spec: FormSpec<T>,
    key: keyof T & string,
    values: Readonly<T>
): boolean {
    const required = fieldOf(spec, key)?.required
    return typeof required === 'function' ? required(values) : required === true
}

export function visibleKeys<T>(
    spec: FormSpec<T>,
    values: Readonly<T>
): Array<keyof T & string> {
    return spec.fields
        .filter((field) => field.visible === undefined || field.visible(values))
        .map((field) => field.key)
}

/** Clears every field that no longer exists, so a stale value cannot be resubmitted. */
export function normalizeForm<T extends Record<string, unknown>>(
    spec: FormSpec<T>,
    values: T
): T {
    let next = values
    for (const field of spec.fields) {
        if (field.visible !== undefined && !field.visible(values)) {
            if (next[field.key] !== spec.initial[field.key]) {
                next = { ...next, [field.key]: spec.initial[field.key] }
            }
        }
    }
    return next
}

/** Required-ness plus the field's own rules, for the fields that exist in this state. */
export function validateSpec<T extends Record<string, unknown>>(
    spec: FormSpec<T>,
    values: T,
    messages: { required: (key: keyof T & string) => string }
): FormErrors<T> {
    const errors: Record<string, string | undefined> = {}
    for (const field of spec.fields) {
        if (field.visible !== undefined && !field.visible(values)) continue
        const required =
            typeof field.required === 'function'
                ? field.required(values)
                : field.required === true
        const raw = values[field.key]
        if (required && typeof raw === 'string' && raw.trim() === '') {
            errors[field.key] =
                field.requiredMessage ?? messages.required(field.key)
            continue
        }
        const fieldRules =
            typeof field.rules === 'function'
                ? field.rules(values)
                : (field.rules ?? [])
        if (fieldRules.length === 0 || typeof raw !== 'string') continue
        for (const rule of fieldRules) {
            const message = rule(raw)
            if (message !== undefined) {
                errors[field.key] = message
                break
            }
        }
    }
    return errors as FormErrors<T>
}

/**
 * What to send: only the fields that exist in this state, so a hidden field's stale value
 * never reaches the API.
 */
export function payloadOf<T extends Record<string, unknown>>(
    spec: FormSpec<T>,
    values: T
): Partial<T> {
    const payload: Partial<T> = {}
    for (const key of visibleKeys(spec, values)) payload[key] = values[key]
    return payload
}

/** Convenience for the common case: a spec's `fields` also carry `Rules<T>`. */
export function rulesFromSpec<T extends Record<string, unknown>>(
    spec: FormSpec<T>,
    values: T
): Rules<T> {
    const rules: Record<string, readonly Rule<string>[]> = {}
    for (const field of spec.fields) {
        if (field.visible !== undefined && !field.visible(values)) continue
        const list =
            typeof field.rules === 'function'
                ? field.rules(values)
                : field.rules
        if (list !== undefined && list.length > 0) rules[field.key] = list
    }
    return rules as Rules<T>
}
