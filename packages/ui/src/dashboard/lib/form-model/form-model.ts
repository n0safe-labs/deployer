/**
 * The pure half of the form helpers: validation rules and dirty checks. Values live in TanStack
 * Form (see `useFormState`); these functions stay pure so they can be tested without a render.
 */
export type FormErrors<T> = Partial<Record<keyof T & string, string>>

/** Returns an error message, or `undefined` when the value is fine. */
export type Rule<V> = (value: V) => string | undefined

export type Rules<T> = { [K in keyof T]?: readonly Rule<T[K]>[] }

/**
 * Ready-made string rules. Messages tell the person what to do ("Enter a name"), not what is
 * wrong ("Invalid"). Whitespace-only counts as empty.
 */
export const rules = {
    required:
        (message: string): Rule<string> =>
        (value) =>
            value.trim() === '' ? message : undefined,
    minLength:
        (min: number, message?: string): Rule<string> =>
        (value) =>
            value.length < min
                ? (message ?? `Use at least ${String(min)} characters`)
                : undefined,
    maxLength:
        (max: number, message?: string): Rule<string> =>
        (value) =>
            value.length > max
                ? (message ?? `Use at most ${String(max)} characters`)
                : undefined,
    matches:
        (pattern: RegExp, message: string): Rule<string> =>
        (value) =>
            pattern.test(value) ? undefined : message,
    email:
        (message = 'Enter a valid email address'): Rule<string> =>
        (value) =>
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
                ? undefined
                : message,

    // ── the strict rules ────────────────────────────────────────────────────
    // Every one of these passes an empty value: they compose after `required`, so an
    // optional field must not complain about being blank. Each message states the rule
    // the person has to satisfy, not "invalid".

    /** A DNS label: what a service name becomes (hostname, container name). */
    slug:
        (message = 'Use lowercase letters, digits and dashes'): Rule<string> =>
        (value) =>
            value.trim() === '' ||
            /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value.trim())
                ? undefined
                : message,

    /** A fully qualified domain: at least two labels, no scheme, port or path. */
    domain:
        (
            message = 'Use a domain like example.com, without https:// or a path'
        ): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            if (v.includes('://') || v.includes('/') || v.includes(':'))
                return message
            const labels = v.split('.')
            const ok =
                labels.length >= 2 &&
                labels.every((label) =>
                    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
                ) &&
                /^[a-z]{2,}$/.test(labels.at(-1) ?? '')
            return ok ? undefined : message
        },

    /** A repository: https or scp-style ssh, host with a dot, no whitespace. */
    repository:
        (message = 'Use an https:// or git@host:path URL'): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            if (/\s/.test(v) || !/^(https:\/\/|ssh:\/\/|git@)[^\s]+$/.test(v))
                return message
            const host =
                v
                    .replace(/^(https:\/\/|ssh:\/\/)/, '')
                    .replace(/^git@/, '')
                    .split(/[/:]/)[0] ?? ''
            return host.includes('.') ? undefined : message
        },

    /** A git ref: no whitespace and none of git's forbidden characters. */
    gitRef:
        (
            message = 'Use a branch name without spaces or ~^:?*[ characters'
        ): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            const bad =
                /[\s~^:?*[\\]/.test(v) ||
                v.includes('..') ||
                v.startsWith('/') ||
                v.endsWith('/') ||
                v.endsWith('.lock')
            return bad ? message : undefined
        },

    /** A path inside the repository: relative, no `..`, no leading slash. */
    relativePath:
        (
            message = 'Use a path inside the repository, like apps/web/Dockerfile'
        ): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            const bad =
                v.startsWith('/') ||
                v.startsWith('\\') ||
                /(^|\/)\.\.(\/|$)/.test(v) ||
                /\s/.test(v)
            return bad ? message : undefined
        },

    /** An HTTP path the health check can hit: starts with `/`, no spaces or fragment. */
    httpPath:
        (
            message = 'Use a path that starts with /, like /health'
        ): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            return v.startsWith('/') && !/[\s#]/.test(v) ? undefined : message
        },

    /** 1–65535. The value is a string in the form; parse at submit. */
    port:
        (message = 'Enter a port between 1 and 65535'): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            return /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 65535
                ? undefined
                : message
        },

    /** A whole number inside a range, given as the string the input holds. */
    intBetween:
        (min: number, max: number, message?: string): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            const ok = /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max
            return ok
                ? undefined
                : (message ??
                      `Enter a whole number from ${String(min)} to ${String(max)}`)
        },

    /** A container image reference: no spaces, optional registry, tag or digest. */
    imageRef:
        (
            message = 'Use an image reference like redis:7 or ghcr.io/acme/api:1.4'
        ): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            const ok =
                /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*(?::[\w][\w.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/.test(
                    v
                )
            return ok ? undefined : message
        },

    /** An environment variable name, minus the ones an image already owns. */
    envKey:
        (
            message = 'Use letters, digits and underscores, starting with a letter'
        ): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return message
            const reserved = new Set([
                'PATH',
                'HOME',
                'HOSTNAME',
                'LD_PRELOAD',
                'LD_LIBRARY_PATH',
                'PWD',
                'SHELL',
                'USER',
            ])
            return reserved.has(v)
                ? `${v} is set by the image; pick another name`
                : undefined
        },

    /** A five-field cron expression, or one of the usual macros. */
    cron:
        (message = 'Use five cron fields, like 0 3 * * *'): Rule<string> =>
        (value) => {
            const v = value.trim()
            if (v === '') return undefined
            if (
                /^@(yearly|annually|monthly|weekly|daily|midnight|hourly)$/.test(
                    v
                )
            )
                return undefined
            const fields = v.split(/\s+/)
            if (fields.length !== 5) return message
            const ranges: [number, number][] = [
                [0, 59],
                [0, 23],
                [1, 31],
                [1, 12],
                [0, 7],
            ]
            const ok = fields.every((field, index) => {
                if (!/^[\d*/,-]+$/.test(field)) return false
                const [lo, hi] = ranges[index] ?? [0, 0]
                return field.split(',').every((part) => {
                    const [step] = part.split('/')
                    const bounds = (step ?? '').split('-')
                    return bounds.every(
                        (n) =>
                            n === '' ||
                            n === '*' ||
                            (Number(n) >= lo && Number(n) <= hi)
                    )
                })
            })
            return ok ? undefined : message
        },
}

/** The first failing rule's message per field. Fields without rules, or passing, are absent. */
export function validateFields<T extends Record<string, unknown>>(
    values: T,
    fieldRules: Rules<T>
): FormErrors<T> {
    const errors: Record<string, string> = {}
    for (const key of Object.keys(fieldRules) as (keyof T & string)[]) {
        const list = fieldRules[key]
        if (!list) continue
        for (const rule of list) {
            const message = rule(values[key])
            if (message !== undefined) {
                errors[key] = message
                break
            }
        }
    }
    return errors as FormErrors<T>
}

export function hasErrors(errors: object): boolean {
    return Object.values(errors).some((message) => message !== undefined)
}

/** Shallow comparison: has any field changed from `baseline`? */
export function isDirty<T extends Record<string, unknown>>(
    values: T,
    baseline: T
): boolean {
    const keys = new Set([...Object.keys(values), ...Object.keys(baseline)])
    for (const key of keys) {
        if (!Object.is(values[key], baseline[key])) return true
    }
    return false
}
