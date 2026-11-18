import {
    entityToUiKey,
    initialFormValues,
    UI_TO_ENTITY,
    type ConfigField,
} from '@/app/dashboard/projects/_components/provider-config/config-fields'

/**
 * One service's build config, edited against the config that was fetched.
 *
 * Nothing here rebuilds the object from schema keys: the fetched config is the
 * base, and a save replaces only the keys the operator actually edited. That is
 * what keeps a runner contract (`strategy`, `ports`, `volumeMounts`, `args`,
 * `secretRefs`, `networkMode`, `gracefulShutdownSeconds`) and every stored key
 * the schema does not list byte-for-byte across a save (wave-4/09 §4.4, §4.5).
 */

export function entityKeyFor(uiKey: string): string {
    return UI_TO_ENTITY[uiKey] ?? uiKey
}

/** A control's text. Never coerces an object to `[object Object]`. */
export function asText(value: unknown): string {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value)
    return ''
}

/** The raw JSON text a json/array control holds; objects are serialised, not coerced. */
export function asJsonText(value: unknown): string {
    if (typeof value === 'string') return value
    if (value === undefined || value === null) return ''
    return JSON.stringify(value, null, 2)
}

/**
 * Form values keyed by the schema's UI key: text-ish fields hold their text (a
 * number keeps its digits until save), booleans hold a boolean, and JSON/array
 * fields hold their raw text so an invalid edit stays visible instead of being
 * dropped.
 */
export function seedValues(
    fields: readonly ConfigField[],
    stored: Record<string, unknown> | null | undefined
): Record<string, unknown> {
    const seeded = initialFormValues(fields, stored, entityToUiKey)
    const values: Record<string, unknown> = {}
    for (const field of fields) {
        const value = seeded[field.key]
        if (field.type === 'boolean') values[field.key] = Boolean(value)
        else if (field.type === 'json' || field.type === 'array')
            values[field.key] =
                value === undefined ? '' : JSON.stringify(value, null, 2)
        else
            values[field.key] =
                value === undefined || value === null ? '' : asText(value)
    }
    return values
}

export type JsonParse =
    | { readonly ok: true; readonly value: unknown }
    | { readonly ok: false }

export function parseJson(raw: string): JsonParse {
    try {
        return { ok: true, value: JSON.parse(raw) }
    } catch {
        return { ok: false }
    }
}

function sameValue(
    field: ConfigField,
    before: unknown,
    after: unknown
): boolean {
    if (field.type === 'json' || field.type === 'array') {
        const a = parseJson(asJsonText(before))
        const b = parseJson(asJsonText(after))
        if (a.ok && b.ok)
            return JSON.stringify(a.value) === JSON.stringify(b.value)
        return asJsonText(before) === asJsonText(after)
    }
    return before === after
}

/** One message per field, so the save bar can name them and focus the first. */
export function validateValues(
    fields: readonly ConfigField[],
    seed: Record<string, unknown>,
    values: Record<string, unknown>
): Record<string, string> {
    const errors: Record<string, string> = {}
    for (const field of fields) {
        if (field.type === 'boolean') continue
        const rawValue = values[field.key]
        const text =
            field.type === 'json' || field.type === 'array'
                ? asJsonText(rawValue)
                : asText(rawValue)
        const trimmed = text.trim()
        const minLength =
            typeof field.schema.minLength === 'number'
                ? field.schema.minLength
                : undefined

        if (field.type === 'json' || field.type === 'array') {
            if (!trimmed) {
                if (field.required) errors[field.key] = 'Required.'
                continue
            }
            const parsed = parseJson(text)
            if (!parsed.ok) {
                errors[field.key] = 'Enter valid JSON.'
                continue
            }
            if (field.type === 'array' && !Array.isArray(parsed.value))
                errors[field.key] = 'Enter a JSON array.'
            continue
        }

        if (!trimmed) {
            if (field.required) errors[field.key] = 'Required.'
            else if (asText(seed[field.key]).trim())
                errors[field.key] =
                    'This stored value cannot be cleared here; enter a value.'
            continue
        }
        if (minLength !== undefined && text.length < minLength)
            errors[field.key] = `At least ${String(minLength)} characters.`
        else if (field.type === 'url' && !/^https?:\/\//i.test(trimmed))
            errors[field.key] = 'Enter a full http(s):// URL.'
    }
    return errors
}

/** What to write: the fetched config verbatim, with only edited keys replaced. */
export function mergeEdits(
    stored: Record<string, unknown>,
    fields: readonly ConfigField[],
    seed: Record<string, unknown>,
    values: Record<string, unknown>
): Record<string, unknown> {
    const next = { ...stored }
    for (const field of fields) {
        const value = values[field.key]
        if (sameValue(field, seed[field.key], value)) continue
        const key = entityKeyFor(field.key)
        if (field.type === 'boolean') {
            next[key] = Boolean(value)
        } else if (field.type === 'json' || field.type === 'array') {
            const parsed = parseJson(asJsonText(value))
            if (parsed.ok) next[key] = parsed.value
        } else {
            const text = asText(value).trim()
            if (text) next[key] = text
        }
    }
    return next
}
