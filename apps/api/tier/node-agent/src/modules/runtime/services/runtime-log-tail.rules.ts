import {
    RUNTIME_LOG_TAIL_AFTER_MAX_LENGTH,
    RUNTIME_LOG_TAIL_MAX_LINE_BYTES,
    parseRuntimeLogTailFieldSelectors,
    type RuntimeLogTailLevel,
    type RuntimeLogTailLine,
    type RuntimeLogTailMode,
    type RuntimeLogTailSource,
} from '@deployer/runtime-app-contracts'

export { RUNTIME_LOG_TAIL_MAX_LINE_BYTES }
export const RUNTIME_LOG_TAIL_CURSOR_PREFIX = 'tail_' as const
export const RUNTIME_LOG_TAIL_CURSOR_MAX_LENGTH =
    RUNTIME_LOG_TAIL_AFTER_MAX_LENGTH
export const RUNTIME_LOG_TAIL_MAX_FIELDS = 64
export const RUNTIME_LOG_TAIL_MAX_FIELD_DEPTH = 6
export const RUNTIME_LOG_TAIL_MAX_STRING_LENGTH = 4096
export const RUNTIME_LOG_TAIL_MAX_FIELD_KEY_LENGTH = 256

export type RuntimeLogTailCursor = {
    readonly at: string
    readonly atMs: number
    readonly containerId: string
    readonly sequence: number
    readonly deploymentId: string
}

export class RuntimeLogTailCursorInvalid extends Error {
    readonly code = 'CURSOR_INVALID' as const

    constructor(message = 'Malformed log tail cursor') {
        super(message)
        this.name = 'RuntimeLogTailCursorInvalid'
    }
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/

export function encodeRuntimeLogTailCursor(input: {
    readonly at: string | Date
    readonly containerId: string
    readonly sequence: number
    readonly deploymentId: string
}): string {
    const date = input.at instanceof Date ? input.at : new Date(input.at)
    if (
        !Number.isFinite(date.getTime()) ||
        input.containerId === '' ||
        input.deploymentId === '' ||
        !Number.isSafeInteger(input.sequence) ||
        input.sequence < 0
    ) {
        throw new TypeError('Invalid log tail cursor input')
    }
    const payload = [
        date.toISOString(),
        input.containerId,
        input.sequence,
        input.deploymentId,
    ]
    return `${RUNTIME_LOG_TAIL_CURSOR_PREFIX}${Buffer.from(
        JSON.stringify(payload),
        'utf8'
    ).toString('base64url')}`
}

export function decodeRuntimeLogTailCursor(
    raw: string
): RuntimeLogTailCursor | null {
    if (
        typeof raw !== 'string' ||
        !raw.startsWith(RUNTIME_LOG_TAIL_CURSOR_PREFIX) ||
        raw.length > RUNTIME_LOG_TAIL_CURSOR_MAX_LENGTH
    ) {
        return null
    }
    const encoded = raw.slice(RUNTIME_LOG_TAIL_CURSOR_PREFIX.length)
    if (encoded === '' || !/^[A-Za-z0-9_-]+$/.test(encoded)) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    } catch {
        return null
    }
    if (
        !Array.isArray(parsed) ||
        parsed.length !== 4 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string' ||
        typeof parsed[2] !== 'number' ||
        typeof parsed[3] !== 'string' ||
        !CURSOR_TIMESTAMP.test(parsed[0]) ||
        parsed[1] === '' ||
        parsed[3] === '' ||
        !Number.isSafeInteger(parsed[2]) ||
        parsed[2] < 0
    ) {
        return null
    }
    const atMs = Date.parse(parsed[0])
    if (Number.isNaN(atMs)) return null
    return {
        at: new Date(atMs).toISOString(),
        atMs,
        containerId: parsed[1],
        sequence: parsed[2],
        deploymentId: parsed[3],
    }
}

export function compareRuntimeLogTailCursors(
    left: Pick<RuntimeLogTailCursor, 'atMs' | 'containerId' | 'sequence'>,
    right: Pick<RuntimeLogTailCursor, 'atMs' | 'containerId' | 'sequence'>
): number {
    if (left.atMs !== right.atMs) return left.atMs - right.atMs
    const container = left.containerId.localeCompare(right.containerId)
    if (container !== 0) return container
    return left.sequence - right.sequence
}

const TIMESTAMP_PREFIX =
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s(.*)$/s

function parseTimestamp(value: string): Date | null {
    const normalized = value.replace(
        /\.(\d+)Z$/,
        (_, fraction: string) => `.${fraction.padEnd(3, '0').slice(0, 3)}Z`
    )
    const parsed = new Date(normalized)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function truncateUtf8(
    value: string,
    maxBytes: number
): {
    readonly value: string
    readonly truncated: boolean
} {
    if (Buffer.byteLength(value, 'utf8') <= maxBytes) {
        return { value, truncated: false }
    }
    let end = maxBytes
    while (end > 0) {
        const candidate = Buffer.from(value, 'utf8')
            .subarray(0, end)
            .toString('utf8')
        if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
            return { value: candidate, truncated: true }
        }
        end -= 1
    }
    return { value: '', truncated: true }
}

const SECRET_KEY_FRAGMENTS = [
    'password',
    'passwd',
    'secret',
    'token',
    'authorization',
    'apikey',
    'cookie',
    'privatekey',
    'credential',
    'session',
    'dsn',
    'accesskey',
    'clientsecret',
] as const

function normalizeSecretKey(key: string): string {
    return key.replace(/[^A-Za-z0-9]/g, '').toLowerCase()
}

export function isRuntimeLogTailSecretKey(key: string): boolean {
    const normalized = normalizeSecretKey(key)
    return SECRET_KEY_FRAGMENTS.some((fragment) =>
        normalized.includes(fragment)
    )
}

const JWT_PATTERN =
    /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g
const AUTH_SCHEME_PATTERN = /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]{4,}=*/gi
const PRIVATE_KEY_PATTERN =
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g
const AWS_KEY_PATTERN = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g
const URL_CREDENTIALS_PATTERN =
    /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s]+)(@)/gi
const SECRET_ASSIGNMENT_PATTERN =
    /\b(password|passwd|secret|token|api[_-]?key|authorization|cookie|dsn|access[_-]?key|client[_-]?secret)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi

function looksLikeSecretValue(value: string): boolean {
    const trimmed = value.trim()
    if (trimmed === '') return false
    if (/^(?:Bearer|Basic)\s+\S+$/i.test(trimmed)) return true
    if (/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed)) {
        return true
    }
    if (/^-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(trimmed)) return true
    return /^(?:AKIA|ASIA)[0-9A-Z]{16}$/.test(trimmed)
}

export function redactRuntimeLogTailString(value: string): string {
    if (looksLikeSecretValue(value)) return '[REDACTED]'
    let redacted = value
    if (PRIVATE_KEY_PATTERN.test(redacted)) {
        PRIVATE_KEY_PATTERN.lastIndex = 0
        return '[REDACTED]'
    }
    redacted = redacted.replace(PRIVATE_KEY_PATTERN, '[REDACTED]')
    redacted = redacted.replace(JWT_PATTERN, '[REDACTED]')
    redacted = redacted.replace(AUTH_SCHEME_PATTERN, '[REDACTED]')
    redacted = redacted.replace(AWS_KEY_PATTERN, '[REDACTED]')
    redacted = redacted.replace(
        URL_CREDENTIALS_PATTERN,
        (_match, prefix: string, _password: string, suffix: string) =>
            `${prefix}[REDACTED]${suffix}`
    )
    redacted = redacted.replace(
        SECRET_ASSIGNMENT_PATTERN,
        (_match, key: string, separator: string) =>
            `${key}${separator}[REDACTED]`
    )
    return redacted
}

type RedactState = {
    count: number
}

function dangerousKey(key: string): boolean {
    return key === '__proto__' || key === 'prototype' || key === 'constructor'
}

function redactStructuredValue(
    value: unknown,
    depth: number,
    state: RedactState
): unknown {
    if (depth > RUNTIME_LOG_TAIL_MAX_FIELD_DEPTH) return '[TRUNCATED]'
    if (typeof value === 'string') {
        const redacted = redactRuntimeLogTailString(value)
        return redacted.length > RUNTIME_LOG_TAIL_MAX_STRING_LENGTH
            ? `${redacted.slice(0, RUNTIME_LOG_TAIL_MAX_STRING_LENGTH)}[TRUNCATED]`
            : redacted
    }
    if (
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        value === null
    ) {
        return value
    }
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'symbol') return value.toString()
    if (typeof value === 'function') return '[FUNCTION]'
    if (value === undefined) return 'undefined'
    if (Array.isArray(value)) {
        const result: unknown[] = []
        for (const entry of value) {
            if (state.count >= RUNTIME_LOG_TAIL_MAX_FIELDS) break
            state.count += 1
            result.push(redactStructuredValue(entry, depth + 1, state))
        }
        return result
    }
    const result: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (dangerousKey(key)) continue
        if (state.count >= RUNTIME_LOG_TAIL_MAX_FIELDS) break
        state.count += 1
        const safeKey =
            key.length > RUNTIME_LOG_TAIL_MAX_FIELD_KEY_LENGTH
                ? key.slice(0, RUNTIME_LOG_TAIL_MAX_FIELD_KEY_LENGTH)
                : key
        if (isRuntimeLogTailSecretKey(key)) {
            result[safeKey] = '[REDACTED]'
            continue
        }
        result[safeKey] = redactStructuredValue(entry, depth + 1, state)
    }
    return result
}

export function redactRuntimeLogTailFields(
    value: Record<string, unknown>
): Record<string, unknown> {
    const redacted = redactStructuredValue(value, 0, { count: 0 })
    return typeof redacted === 'object' &&
        redacted !== null &&
        !Array.isArray(redacted)
        ? (redacted as Record<string, unknown>)
        : {}
}

type PathToken =
    | { readonly kind: 'property'; readonly name: string }
    | { readonly kind: 'index'; readonly index: number }

function parseSelectorTokens(selector: string): readonly PathToken[] | null {
    const tokens: PathToken[] = []
    for (const segment of selector.split('.')) {
        const match = /^([A-Za-z0-9_$-]+)((?:\[\d+\])*)$/.exec(segment)
        if (match === null) return null
        tokens.push({ kind: 'property', name: match[1] ?? '' })
        const indexes = match[2] ?? ''
        for (const indexMatch of indexes.matchAll(/\[(\d+)\]/g)) {
            tokens.push({
                kind: 'index',
                index: Number(indexMatch[1]),
            })
        }
    }
    return tokens.length === 0 ? null : tokens
}

function readPath(value: unknown, tokens: readonly PathToken[]): unknown {
    let current: unknown = value
    for (const token of tokens) {
        if (current === null || typeof current !== 'object') return undefined
        if (token.kind === 'index') {
            if (!Array.isArray(current)) return undefined
            current = current[token.index]
        } else {
            if (Array.isArray(current)) return undefined
            if (!Object.prototype.hasOwnProperty.call(current, token.name)) {
                return undefined
            }
            current = (current as Record<string, unknown>)[token.name]
        }
    }
    return current
}

function setProjectedPath(
    target: Record<string, unknown>,
    tokens: readonly PathToken[],
    value: unknown
): void {
    const last = tokens[tokens.length - 1]
    if (last === undefined) return
    let current: Record<string, unknown> | unknown[] = target
    for (let index = 0; index < tokens.length - 1; index += 1) {
        const token = tokens[index]
        const next = tokens[index + 1]
        if (token === undefined || next === undefined) return
        const createContainer = (): Record<string, unknown> | unknown[] =>
            next.kind === 'index' ? [] : {}
        if (token.kind === 'property') {
            if (dangerousKey(token.name)) return
            const record = current as Record<string, unknown>
            const existing = record[token.name]
            const valid =
                existing !== undefined &&
                typeof existing === 'object' &&
                (next.kind === 'index'
                    ? Array.isArray(existing)
                    : !Array.isArray(existing))
            if (!valid) record[token.name] = createContainer()
            current = record[token.name] as Record<string, unknown> | unknown[]
        } else {
            if (!Array.isArray(current)) return
            const existing = current[token.index]
            const valid =
                existing !== undefined &&
                typeof existing === 'object' &&
                (next.kind === 'index'
                    ? Array.isArray(existing)
                    : !Array.isArray(existing))
            if (!valid) current[token.index] = createContainer()
            current = current[token.index] as
                Record<string, unknown> | unknown[]
        }
    }
    if (last.kind === 'property') {
        if (dangerousKey(last.name)) return
        ;(current as Record<string, unknown>)[last.name] = value
    } else if (Array.isArray(current)) {
        current[last.index] = value
    }
}

export function projectRuntimeLogTailFields(
    fields: Record<string, unknown>,
    selectors: readonly string[]
): Record<string, unknown> {
    if (selectors.length === 0) return fields
    const projected: Record<string, unknown> = {}
    for (const selector of selectors) {
        const tokens = parseSelectorTokens(selector)
        if (tokens === null) continue
        const value = readPath(fields, tokens)
        if (value === undefined) continue
        setProjectedPath(projected, tokens, value)
    }
    return projected
}

const LEVEL_BY_WORD: Readonly<Record<string, RuntimeLogTailLevel>> = {
    trace: 'trace',
    debug: 'debug',
    info: 'info',
    information: 'info',
    informational: 'info',
    warn: 'warn',
    warning: 'warn',
    error: 'error',
    err: 'error',
    fatal: 'fatal',
    panic: 'fatal',
    critical: 'fatal',
    crit: 'fatal',
}

function levelFromExplicit(value: unknown): RuntimeLogTailLevel | undefined {
    if (typeof value === 'number') {
        if (value <= 10) return 'trace'
        if (value <= 20) return 'debug'
        if (value <= 30) return 'info'
        if (value <= 40) return 'warn'
        if (value <= 50) return 'error'
        if (value >= 60) return 'fatal'
        return 'info'
    }
    if (typeof value !== 'string') return undefined
    return LEVEL_BY_WORD[value.trim().toLowerCase()]
}

export function runtimeLogTailLevelOf(input: {
    readonly text: string
    readonly explicit?: unknown
}): RuntimeLogTailLevel {
    const explicit = levelFromExplicit(input.explicit)
    if (explicit !== undefined) return explicit
    if (/\b(?:fatal|panic|critical|crit)\b/i.test(input.text)) return 'fatal'
    if (/\berror\b/i.test(input.text)) return 'error'
    if (/\bwarn(?:ing)?\b/i.test(input.text)) return 'warn'
    if (/\bdebug\b/i.test(input.text)) return 'debug'
    if (/\btrace\b/i.test(input.text)) return 'trace'
    return 'info'
}

export type RuntimeLogTailParsedLine = {
    readonly at: string
    readonly atMs: number
    readonly level: RuntimeLogTailLevel
    readonly redactedText: string
    readonly message: string
    readonly fields: Record<string, unknown>
    readonly structured: Record<string, unknown>
    readonly truncated: boolean
}

export type RuntimeLogTailRawFrame = {
    readonly containerId: string
    readonly containerName: string
    readonly source: RuntimeLogTailSource
    readonly stream: 'stdout' | 'stderr'
    readonly line: string
    readonly at?: Date
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function safeJsonStringify(value: unknown, fallback: string): string {
    try {
        const serialized: unknown = JSON.stringify(value)
        return typeof serialized === 'string' ? serialized : fallback
    } catch {
        return fallback
    }
}

export function parseRuntimeLogTailLine(input: {
    readonly frame: RuntimeLogTailRawFrame
    readonly readAt: Date
    readonly selectors: readonly string[]
}): RuntimeLogTailParsedLine | null {
    const stampMatch = TIMESTAMP_PREFIX.exec(input.frame.line)
    let at = input.frame.at ?? input.readAt
    let text = input.frame.line
    if (stampMatch !== null) {
        const parsedStamp = parseTimestamp(stampMatch[1] ?? '')
        if (parsedStamp !== null) {
            at = parsedStamp
            text = stampMatch[2] ?? ''
        }
    }
    text = text.trimEnd()
    if (text.trim() === '') return null
    const limited = truncateUtf8(text, RUNTIME_LOG_TAIL_MAX_LINE_BYTES)
    const rawText = limited.value
    const truncated = limited.truncated

    let parsedObject: Record<string, unknown> | undefined
    const trimmed = rawText.trim()
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
            const parsed: unknown = JSON.parse(trimmed)
            if (isPlainObject(parsed)) parsedObject = parsed
        } catch {
            parsedObject = undefined
        }
    }

    const redactedFields =
        parsedObject === undefined
            ? {}
            : redactRuntimeLogTailFields(parsedObject)
    const redactedText =
        parsedObject === undefined
            ? redactRuntimeLogTailString(rawText)
            : safeJsonStringify(redactedFields, rawText)
    const messageSource = parsedObject?.message ?? parsedObject?.msg
    const rawMessage =
        typeof messageSource === 'string' ? messageSource : rawText
    const message = redactRuntimeLogTailString(rawMessage)

    const fields = projectRuntimeLogTailFields(redactedFields, input.selectors)
    const structuredRoot =
        parsedObject === undefined ? { message } : redactedFields
    const structured = projectRuntimeLogTailFields(
        structuredRoot,
        input.selectors
    )
    const level = runtimeLogTailLevelOf({
        text: `${redactedText}\n${message}`,
        explicit:
            parsedObject?.level ??
            parsedObject?.severity ??
            parsedObject?.lvl ??
            undefined,
    })
    return {
        at: at.toISOString(),
        atMs: at.getTime(),
        level,
        redactedText,
        message,
        fields,
        structured,
        truncated,
    }
}

export function matchesRuntimeLogTailText(
    parsed: RuntimeLogTailParsedLine,
    needle: string
): boolean {
    if (needle === '') return true
    const lowered = needle.toLowerCase()
    if (parsed.redactedText.toLowerCase().includes(lowered)) return true
    if (parsed.message.toLowerCase().includes(lowered)) return true
    try {
        return JSON.stringify(parsed.fields).toLowerCase().includes(lowered)
    } catch {
        return false
    }
}

export function renderRuntimeLogTailLine(input: {
    readonly parsed: RuntimeLogTailParsedLine
    readonly mode: RuntimeLogTailMode
    readonly id: string
    readonly cursor: string
    readonly containerId: string
    readonly containerName: string
    readonly source: RuntimeLogTailSource
    readonly stream: 'stdout' | 'stderr'
}): RuntimeLogTailLine {
    const base = {
        id: input.id,
        cursor: input.cursor,
        at: input.parsed.at,
        containerId: input.containerId,
        containerName: input.containerName,
        source: input.source,
        stream: input.stream,
        level: input.parsed.level,
        format: input.mode,
        ...(input.parsed.truncated ? { truncated: true } : {}),
    }
    switch (input.mode) {
        case 'text':
            return {
                ...base,
                text: input.parsed.redactedText,
            }
        case 'structured':
            return {
                ...base,
                message: input.parsed.message,
                fields: input.parsed.fields,
            }
        case 'fields':
            return {
                ...base,
                message: input.parsed.message,
                fields: input.parsed.fields,
            }
        case 'json': {
            let text: string
            try {
                text = JSON.stringify(input.parsed.structured)
            } catch {
                text = JSON.stringify({ message: input.parsed.message })
            }
            return {
                ...base,
                text,
                message: input.parsed.message,
                fields: input.parsed.fields,
            }
        }
    }
}

export function parseTailSelectors(
    raw: string | undefined
): readonly string[] | null {
    if (raw === undefined) return []
    return parseRuntimeLogTailFieldSelectors(raw)
}
