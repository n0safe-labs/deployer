import type { ImportContext } from './warnings'

export const IMPORT_VALUE_PLACEHOLDER = 'IMPORT_NEEDS_VALUE'

export function isRecord(value: unknown): value is Record<string, unknown> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.getPrototypeOf(value) === Object.prototype
    )
}

export function asTrimmedString(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const text = value.trim()
    return text === '' ? null : text
}

/** A path segment for messages: `.name`, `[0]`, or `["name.with.dots"]`. */
export function joinPath(base: string, segment: string | number): string {
    if (typeof segment === 'number') return `${base}[${String(segment)}]`
    if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(segment)) {
        return base === '$' ? `$.${segment}` : `${base}.${segment}`
    }
    return `${base}[${JSON.stringify(segment)}]`
}

export function joinPathKey(base: string, key: string): string {
    return joinPath(base, key)
}

const NAME_MAX = 100

/**
 * A project/group/service name from an external source. Empty names fall back
 * to a caller-provided default; an over-long name is reported and truncated
 * because the schema cannot store it. No title-casing or slugging is applied:
 * the source name is what the import preserves.
 */
export function importedName(
    ctx: ImportContext,
    raw: unknown,
    fallback: string,
    path: string,
    code: string
): string {
    const text = asTrimmedString(raw)
    if (text === null) return fallback
    if (text.length <= NAME_MAX) return text
    ctx.warn(
        code,
        path,
        `name is longer than ${String(NAME_MAX)} characters and was truncated; TODO: shorten it in the generated file`
    )
    return text.slice(0, NAME_MAX)
}

const DESCRIPTION_MAX = 500

/** Optional description, truncated only because the schema cannot store more. */
export function importedDescription(
    ctx: ImportContext,
    raw: unknown,
    path: string,
    code: string
): string | undefined {
    const text = asTrimmedString(raw)
    if (text === null) return undefined
    if (text.length <= DESCRIPTION_MAX) return text
    ctx.warn(
        code,
        path,
        `description is longer than ${String(DESCRIPTION_MAX)} characters and was truncated; TODO: shorten it in the generated file`
    )
    return text.slice(0, DESCRIPTION_MAX)
}

const VARIABLE_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/

export function isVariableKey(value: string): boolean {
    return value.length <= 256 && VARIABLE_KEY.test(value)
}

const SECRET_KEY =
    /PASSWORD|PASSWD|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|CREDENTIAL|DATABASE[_-]?URL|CONNECTION[_-]?STRING|DSN/i

/**
 * The importers never read a credential value. Sources that do not mark
 * secrets (docker-compose, Dokploy's dotenv blob) still commonly carry one, so
 * a key that looks like a credential is treated as secret and replaced with a
 * placeholder. Over-redacting is safe; leaking is not.
 */
export function looksLikeSecretKey(key: string): boolean {
    return SECRET_KEY.test(key)
}

const INTERPOLATION = /\$\{[^}]+\}|\$[A-Za-z_][A-Za-z0-9_]*/g

/** Compose-style `$$` is a literal `$`; every other `$VAR` is unresolved. */
export function findUnresolvedInterpolation(value: string): string[] {
    const unescaped = value.replace(/\$\$/g, '\u0000')
    const matches = [...unescaped.matchAll(INTERPOLATION)].map(
        (match) => match[0]
    )
    return [...new Set(matches)]
}

export function unescapeComposeDollars(value: string): string {
    return value.replace(/\$\$/g, '$')
}

const DURATION = /^(\d+(?:\.\d+)?(?:ms|us|ns|h|m|s))+$/
const DURATION_PART = /(\d+(?:\.\d+)?)(ms|us|ns|h|m|s)/g

/**
 * Compose/Docker durations (`30s`, `1m30s`, `500ms`) to whole seconds. The
 * target schema stores integer seconds and has no sub-second field.
 */
export function durationSeconds(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) && value >= 0 ? Math.ceil(value) : null
    }
    if (typeof value !== 'string') return null
    const text = value.trim()
    if (!DURATION.test(text)) return null
    let milliseconds = 0
    for (const match of text.matchAll(DURATION_PART)) {
        const amount = Number(match[1])
        const unit = match[2]
        if (!Number.isFinite(amount)) return null
        switch (unit) {
            case 'h':
                milliseconds += amount * 3_600_000
                break
            case 'm':
                milliseconds += amount * 60_000
                break
            case 's':
                milliseconds += amount * 1_000
                break
            case 'ms':
                milliseconds += amount
                break
            case 'us':
                milliseconds += amount / 1_000
                break
            case 'ns':
                milliseconds += amount / 1_000_000
                break
        }
    }
    return Math.ceil(milliseconds / 1_000)
}

const MEMORY = /^(\d+(?:\.\d+)?)\s*(k|m|g|kb|mb|gb|kib|mib|gib|b)?$/i

/**
 * Compose memory (`512M`, `1GiB`, `64m`) to the schema's compact `512m` / `1g`
 * form. A raw byte count is ambiguous between decimal and binary, so it is
 * reported by the caller instead of guessed.
 */
export function normalizeMemory(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const match = MEMORY.exec(value.trim())
    if (match === null) return null
    const amount = match[1]
    const unit = match[2]?.toLowerCase()
    if (amount === undefined) return null
    switch (unit) {
        case undefined:
            return null
        case 'k':
        case 'kb':
        case 'kib':
            return `${amount}k`
        case 'm':
        case 'mb':
        case 'mib':
            return `${amount}m`
        case 'g':
        case 'gb':
        case 'gib':
            return `${amount}g`
        default:
            return null
    }
}

const CPU = /^\d+(?:\.\d+)?$/

export function normalizeCpu(value: unknown): string | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) && value >= 0 ? String(value) : null
    }
    if (typeof value !== 'string') return null
    const text = value.trim()
    return CPU.test(text) ? text : null
}

export function normalizeInteger(
    value: unknown,
    min: number,
    max: number
): number | null {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && /^\d+$/.test(value.trim())
              ? Number(value)
              : Number.NaN
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null
    return parsed
}
