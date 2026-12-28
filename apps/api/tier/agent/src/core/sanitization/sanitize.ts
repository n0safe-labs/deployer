import type { JsonValue } from '@deployer/agent-contracts'

/**
 * Pure, recursive JSON-safe conversion and credential redaction.
 *
 * Used on every result and error the agent boundary hands to an LLM: no
 * credential-shaped string, sensitive key, cycle or unbounded value survives.
 */

export type SanitizeOptions = {
    readonly maxDepth?: number
    readonly maxStringLength?: number
    /** Max array items emitted before a trailing `[Truncated]` marker (default 1000). */
    readonly maxArrayLength?: number
    /** Max own enumerable object keys emitted before a `[Truncated]` marker entry (default 1000). */
    readonly maxObjectKeys?: number
}

type ResolvedOptions = {
    readonly maxDepth: number
    readonly maxStringLength: number
    readonly maxArrayLength: number
    readonly maxObjectKeys: number
}

const REDACTED = '[REDACTED]'
const CIRCULAR = '[Circular]'
const MAX_DEPTH = '[MaxDepth]'
const TRUNCATED = '[Truncated]'
const DEFAULT_MAX_DEPTH = 8
const DEFAULT_MAX_STRING_LENGTH = 4_000
const DEFAULT_MAX_ARRAY_LENGTH = 1_000
const DEFAULT_MAX_OBJECT_KEYS = 1_000

const SENSITIVE_KEY_FRAGMENTS = [
    'authorization',
    'authentication',
    'cookie',
    'apikey',
    'token',
    'password',
    'passwd',
    'pwd',
    'secret',
    'privatekey',
    'signingkey',
    'credential',
    'dsn',
    'connectionstring',
    'passphrase',
    'session',
    'jwt',
    'bearer',
    'sastoken',
    'accountkey',
    'sharedaccesskey',
    'signature',
] as const

const AUTH_KEY_WORDS = new Set([
    'auth',
    'authorization',
    'authentication',
    'oauth',
    'xauth',
])

const SECRET_PARENT_KEY = /secret|env|environment/i

const URL_CREDENTIALS =
    /((?:jdbc:)?[a-z][a-z0-9+.-]*:\/\/)([^/\s:@]*):([^/\s@]+)@/gi
const PEM_PRIVATE_KEY =
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE(?: KEY)?(?: BLOCK)?-*[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE(?: KEY)?(?: BLOCK)?-*|$)/gi
const DIGEST_AUTH =
    /\b(Digest)\s+[A-Za-z0-9_.-]+=(?:"(?:[^"\\]|\\.)*"|[^\s,]+)(?:,\s*[A-Za-z0-9_.-]+=(?:"(?:[^"\\]|\\.)*"|[^\s,]+))*/gi
const AUTH_SCHEME = /\b(Bearer|Basic|Digest|Negotiate)\s+[^\s,;'"]+/gi
const API_KEY_SHAPE = /\bdk_[A-Za-z0-9._-]+/g
const JWT_SHAPE = /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g
const JWT_PREFIX_SHAPE = /\beyJ[A-Za-z0-9_-]{8,}/g
const SECRET_ASSIGNMENT =
    /(?<![A-Za-z0-9])(proxy[_-]?authorization|authorization|authentication|x[_-]?auth(?:[_-]?token)?|oauth(?:[_-]?(?:token|secret))?|auth(?:[_-]?token)?|set[_-]?cookie|cookie|x[_-]?api[_-]?key|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|signing[_-]?key|client[_-]?secret|connection[_-]?string|shared[_-]?access[_-]?key|account[_-]?key|sas[_-]?token|credentials?|pass[_-]?phrase|session(?:[_-]?(?:id|token))?|password|passwd|pwd|secret|token|dsn|jwt(?:[_-]?token)?|bearer(?:[_-]?token)?|signature|sig)(["']?\s*[:=]\s*)((?:(?:Bearer|Basic|Digest|Negotiate)\s+)?(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\s,;&]+))/gi

/** Redact credential-shaped runs while preserving the readable surrounding text. */
export function redactText(text: string): string {
    let redacted = text
        .replace(URL_CREDENTIALS, '$1[REDACTED]@')
        .replace(PEM_PRIVATE_KEY, REDACTED)
        .replace(DIGEST_AUTH, '$1 [REDACTED]')
        .replace(AUTH_SCHEME, '$1 [REDACTED]')
        .replace(API_KEY_SHAPE, REDACTED)
        .replace(JWT_SHAPE, REDACTED)
        .replace(JWT_PREFIX_SHAPE, REDACTED)
    redacted = redacted.replace(
        SECRET_ASSIGNMENT,
        (_match, key: string, separator: string) =>
            `${key}${separator}${REDACTED}`
    )
    return redacted
}

function normalizeKey(key: string): string {
    return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function keyWords(key: string): string[] {
    return key
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
}

function isSensitiveKey(key: string, parentKey: string | undefined): boolean {
    const normalized = normalizeKey(key)
    if (
        SENSITIVE_KEY_FRAGMENTS.some((fragment) =>
            normalized.includes(fragment)
        )
    ) {
        return true
    }
    if (keyWords(key).some((word) => AUTH_KEY_WORDS.has(word))) {
        return true
    }
    return (
        key.toLowerCase() === 'value' &&
        parentKey !== undefined &&
        SECRET_PARENT_KEY.test(parentKey)
    )
}

function resolveLimit(value: number | undefined, fallback: number): number {
    if (value === undefined || !Number.isFinite(value)) return fallback
    return Math.max(0, Math.floor(value))
}

function resolveOptions(options: SanitizeOptions = {}): ResolvedOptions {
    return {
        maxDepth: resolveLimit(options.maxDepth, DEFAULT_MAX_DEPTH),
        maxStringLength: resolveLimit(
            options.maxStringLength,
            DEFAULT_MAX_STRING_LENGTH
        ),
        maxArrayLength: resolveLimit(
            options.maxArrayLength,
            DEFAULT_MAX_ARRAY_LENGTH
        ),
        maxObjectKeys: resolveLimit(
            options.maxObjectKeys,
            DEFAULT_MAX_OBJECT_KEYS
        ),
    }
}

function bounded(value: string, max: number): string {
    return value.length <= max ? value : value.slice(0, max)
}

function isDropped(value: unknown): boolean {
    return (
        value === undefined ||
        typeof value === 'function' ||
        typeof value === 'symbol'
    )
}

function setOwn(
    target: Record<string, JsonValue>,
    key: string,
    value: JsonValue
): void {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
    })
}

function sanitizeRecordEntries(
    value: Record<string, unknown>,
    options: ResolvedOptions,
    depth: number,
    parentKey: string | undefined,
    seen: WeakSet<object>
): Record<string, JsonValue> {
    const out: Record<string, JsonValue> = {}
    let inspected = 0
    let truncated = false
    for (const rawKey in value) {
        if (!Object.prototype.hasOwnProperty.call(value, rawKey)) continue
        if (inspected >= options.maxObjectKeys) {
            truncated = true
            break
        }
        inspected += 1
        const item = value[rawKey]
        if (isDropped(item)) continue
        const key = bounded(redactText(rawKey), options.maxStringLength)
        if (isSensitiveKey(rawKey, parentKey)) {
            setOwn(out, key, REDACTED)
            continue
        }
        const sanitized = sanitizeValue(item, options, depth + 1, rawKey, seen)
        if (sanitized !== undefined) setOwn(out, key, sanitized)
    }
    if (truncated) setOwn(out, TRUNCATED, true)
    return out
}

function sanitizeError(
    error: Error,
    options: ResolvedOptions,
    depth: number,
    seen: WeakSet<object>
): JsonValue {
    if (seen.has(error)) return CIRCULAR
    if (depth >= options.maxDepth) return MAX_DEPTH
    seen.add(error)
    try {
        const out: Record<string, JsonValue> = {}
        const setField = (key: string, value: JsonValue | undefined): void => {
            if (value !== undefined) setOwn(out, key, value)
        }
        const sanitizeString = (value: unknown): string | undefined =>
            typeof value === 'string'
                ? bounded(redactText(value), options.maxStringLength)
                : undefined
        setField('name', sanitizeString(error.name))
        setField('message', sanitizeString(error.message))
        setField('stack', sanitizeString(error.stack))
        if ('cause' in error) {
            const cause = (error as Error & { cause?: unknown }).cause
            if (cause !== undefined) {
                setField(
                    'cause',
                    sanitizeValue(cause, options, depth + 1, 'cause', seen)
                )
            }
        }
        const aggregateErrors = (error as Error & { errors?: unknown }).errors
        if (Array.isArray(aggregateErrors)) {
            setField(
                'errors',
                sanitizeValue(
                    aggregateErrors,
                    options,
                    depth + 1,
                    'errors',
                    seen
                )
            )
        }
        let extraKeys = 0
        let truncated = false
        for (const rawKey in error) {
            if (!Object.prototype.hasOwnProperty.call(error, rawKey)) continue
            if (
                rawKey === 'name' ||
                rawKey === 'message' ||
                rawKey === 'stack' ||
                rawKey === 'cause' ||
                rawKey === 'errors'
            ) {
                continue
            }
            if (extraKeys >= options.maxObjectKeys) {
                truncated = true
                break
            }
            extraKeys += 1
            const item = (error as unknown as Record<string, unknown>)[rawKey]
            if (isDropped(item)) continue
            const key = bounded(redactText(rawKey), options.maxStringLength)
            if (isSensitiveKey(rawKey, undefined)) {
                setOwn(out, key, REDACTED)
                continue
            }
            const sanitized = sanitizeValue(
                item,
                options,
                depth + 1,
                rawKey,
                seen
            )
            if (sanitized !== undefined) setOwn(out, key, sanitized)
        }
        if (truncated) setOwn(out, TRUNCATED, true)
        return out
    } finally {
        seen.delete(error)
    }
}

function sanitizeValue(
    value: unknown,
    options: ResolvedOptions,
    depth: number,
    parentKey: string | undefined,
    seen: WeakSet<object>
): JsonValue | undefined {
    if (value === null) return null
    if (typeof value === 'string') {
        return bounded(redactText(value), options.maxStringLength)
    }
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value === 'boolean') return value
    if (typeof value === 'bigint') {
        return bounded(value.toString(), options.maxStringLength)
    }
    if (isDropped(value)) return undefined
    if (value instanceof Date) {
        const time = value.getTime()
        return Number.isNaN(time)
            ? null
            : bounded(value.toISOString(), options.maxStringLength)
    }
    if (value instanceof Error) {
        return sanitizeError(value, options, depth, seen)
    }

    if (Array.isArray(value)) {
        if (seen.has(value)) return CIRCULAR
        if (depth >= options.maxDepth) return MAX_DEPTH
        seen.add(value)
        try {
            const out: JsonValue[] = []
            const limit = Math.min(value.length, options.maxArrayLength)
            for (let index = 0; index < limit; index += 1) {
                const sanitized = sanitizeValue(
                    value[index],
                    options,
                    depth + 1,
                    parentKey,
                    seen
                )
                if (sanitized !== undefined) out.push(sanitized)
            }
            if (value.length > limit) out.push(TRUNCATED)
            return out
        } finally {
            seen.delete(value)
        }
    }

    if (typeof value === 'object') {
        if (seen.has(value)) return CIRCULAR
        if (depth >= options.maxDepth) return MAX_DEPTH
        seen.add(value)
        try {
            return sanitizeRecordEntries(
                value as Record<string, unknown>,
                options,
                depth,
                parentKey,
                seen
            )
        } finally {
            seen.delete(value)
        }
    }

    return null
}

/** A bounded, redacted, JSON-safe deep copy of any value. */
export function sanitizeJsonValue(
    value: unknown,
    options?: SanitizeOptions
): JsonValue {
    const resolved = resolveOptions(options)
    const result = sanitizeValue(value, resolved, 0, undefined, new WeakSet())
    return result === undefined ? null : result
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== 'object' || value === null) return false
    if (Array.isArray(value) || value instanceof Date) return false
    const prototype: unknown = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/** A JSON object for any value: arrays become `{ items }`, scalars `{ value }`. */
export function sanitizeJsonObject(
    value: unknown,
    options?: SanitizeOptions
): Record<string, JsonValue> {
    if (Array.isArray(value)) {
        return { items: sanitizeJsonValue(value, options) }
    }
    if (isPlainObject(value)) {
        const resolved = resolveOptions(options)
        const seen = new WeakSet()
        seen.add(value)
        try {
            return sanitizeRecordEntries(value, resolved, 0, undefined, seen)
        } finally {
            seen.delete(value)
        }
    }
    return { value: sanitizeJsonValue(value, options) }
}
