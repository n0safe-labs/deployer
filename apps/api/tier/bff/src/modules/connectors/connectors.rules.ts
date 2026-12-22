/**
 * Pure rules for external database connectors (H08 feature 2).
 *
 * Everything here is database-free so the safety matrix, field validation,
 * credential-free error redaction and history SQL redaction can be tested
 * without a live server or Nest container:
 *
 * - connector field validation per dialect (host/port/database/username/sslMode,
 *   write-only password, bounded JSON options);
 * - strict single-statement read-only SQL validation (only SELECT, and safe
 *   SHOW / DESCRIBE / EXPLAIN SELECT; unsafe keywords are refused anywhere
 *   outside strings, comments and quoted identifiers);
 * - bounded, redacted history SQL and credential-free driver error text;
 * - row/timeout cap resolution.
 */
export const CONNECTOR_DIALECT_INPUTS = [
    'postgres',
    'postgresql',
    'mysql',
    'sqlite',
] as const
export type ConnectorDialectInput = (typeof CONNECTOR_DIALECT_INPUTS)[number]

export const CONNECTOR_DIALECTS = ['postgres', 'mysql', 'sqlite'] as const
export type ConnectorDialect = (typeof CONNECTOR_DIALECTS)[number]

export const CONNECTOR_SSL_MODES = [
    'disable',
    'prefer',
    'require',
    'verify-ca',
    'verify-full',
] as const
export type ConnectorSslMode = (typeof CONNECTOR_SSL_MODES)[number]

export const CONNECTOR_STATUSES = ['untested', 'ok', 'failed'] as const
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number]

export const CONNECTOR_QUERY_STATUSES = [
    'ok',
    'refused',
    'failed',
    'error',
] as const
export type ConnectorQueryStatus = (typeof CONNECTOR_QUERY_STATUSES)[number]

export const CONNECTOR_QUERY_MAX_BYTES = 16 * 1024
export const CONNECTOR_QUERY_DEFAULT_ROW_LIMIT = 200
export const CONNECTOR_QUERY_MAX_ROW_LIMIT = 200
export const CONNECTOR_QUERY_DEFAULT_TIMEOUT_MS = 5000
export const CONNECTOR_QUERY_MIN_TIMEOUT_MS = 100
export const CONNECTOR_QUERY_MAX_TIMEOUT_MS = 5000
export const CONNECTOR_TEST_TIMEOUT_MS = 5000
export const CONNECTOR_HISTORY_SQL_MAX = 4096
export const CONNECTOR_ERROR_MAX = 500
export const CONNECTOR_OPTIONS_MAX_KEYS = 64
export const CONNECTOR_OPTIONS_MAX_DEPTH = 3
export const CONNECTOR_OPTIONS_MAX_NODES = 512
export const CONNECTOR_OPTIONS_MAX_STRING = 1024

export function normalizeConnectorDialect(
    value: string
): ConnectorDialect | null {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'postgres' || normalized === 'postgresql') {
        return 'postgres'
    }
    if (normalized === 'mysql') return 'mysql'
    if (normalized === 'sqlite') return 'sqlite'
    return null
}

export type ConnectorFields = {
    readonly dialect: ConnectorDialect
    readonly host: string | null
    readonly port: number | null
    readonly database: string
    readonly username: string | null
    readonly sslMode: ConnectorSslMode
    readonly options: Record<string, unknown>
}

export type ConnectorConfigInput = {
    readonly dialect: string
    readonly host?: string | null
    readonly port?: number | null
    readonly database?: string | null
    readonly username?: string | null
    readonly password?: string | null
    readonly sslMode?: string | null
    readonly options?: unknown
    readonly hasExistingSecret?: boolean
}

export type ConnectorConfigValidation =
    | {
          readonly ok: true
          readonly fields: ConnectorFields
          /** The new plaintext password to seal, or null when the stored one is kept. */
          readonly password: string | null
      }
    | { readonly ok: false; readonly reason: string }

const failConfig = (reason: string): ConnectorConfigValidation => ({
    ok: false,
    reason,
})

function hasControlCharacter(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index)
        if (code <= 0x1f || code === 0x7f) return true
    }
    return false
}

function validateOptions(
    value: unknown
):
    | { ok: true; options: Record<string, unknown> }
    | { ok: false; reason: string } {
    if (value === undefined || value === null) return { ok: true, options: {} }
    if (typeof value !== 'object' || Array.isArray(value)) {
        return { ok: false, reason: 'options must be a JSON object' }
    }
    let nodes = 0
    const walk = (
        node: unknown,
        depth: number
    ): { ok: true; value: unknown } | { ok: false; reason: string } => {
        nodes += 1
        if (nodes > CONNECTOR_OPTIONS_MAX_NODES) {
            return { ok: false, reason: 'options are too large' }
        }
        if (node === null || typeof node === 'string') {
            if (
                typeof node === 'string' &&
                node.length > CONNECTOR_OPTIONS_MAX_STRING
            ) {
                return { ok: false, reason: 'options string value is too long' }
            }
            return { ok: true, value: node }
        }
        if (typeof node === 'number') {
            if (!Number.isFinite(node)) {
                return { ok: false, reason: 'options numbers must be finite' }
            }
            return { ok: true, value: node }
        }
        if (typeof node === 'boolean') return { ok: true, value: node }
        if (depth >= CONNECTOR_OPTIONS_MAX_DEPTH) {
            return { ok: false, reason: 'options are nested too deeply' }
        }
        if (Array.isArray(node)) {
            if (node.length > CONNECTOR_OPTIONS_MAX_KEYS) {
                return { ok: false, reason: 'options array is too long' }
            }
            const items: unknown[] = []
            for (const item of node) {
                const next = walk(item, depth + 1)
                if (!next.ok) return next
                items.push(next.value)
            }
            return { ok: true, value: items }
        }
        if (typeof node === 'object') {
            const entries = Object.entries(node as Record<string, unknown>)
            if (entries.length > CONNECTOR_OPTIONS_MAX_KEYS) {
                return { ok: false, reason: 'options have too many keys' }
            }
            const result: Record<string, unknown> = {}
            for (const [key, child] of entries) {
                if (
                    key.length === 0 ||
                    key.length > 128 ||
                    hasControlCharacter(key)
                ) {
                    return { ok: false, reason: 'options key is invalid' }
                }
                if (
                    key === '__proto__' ||
                    key === 'constructor' ||
                    key === 'prototype'
                ) {
                    return { ok: false, reason: 'options key is not allowed' }
                }
                const next = walk(child, depth + 1)
                if (!next.ok) return next
                result[key] = next.value
            }
            return { ok: true, value: result }
        }
        return { ok: false, reason: 'options must contain JSON values' }
    }
    const out = walk(value, 0)
    if (!out.ok) return out
    return { ok: true, options: out.value as Record<string, unknown> }
}

function validatePassword(
    password: string | null | undefined
): { ok: true; password: string | null } | { ok: false; reason: string } {
    if (password === undefined || password === null) {
        return { ok: true, password: null }
    }
    if (typeof password !== 'string') {
        return { ok: false, reason: 'password must be a string' }
    }
    if (
        password.length === 0 ||
        password.length > 4096 ||
        password.includes('\u0000')
    ) {
        return {
            ok: false,
            reason: 'password must be 1..4096 characters without NUL bytes',
        }
    }
    return { ok: true, password }
}

function cleanText(
    value: unknown
): { ok: true; value: string } | { ok: false; reason: string } {
    if (typeof value !== 'string')
        return { ok: false, reason: 'must be a string' }
    const trimmed = value.trim()
    if (trimmed.length === 0 || hasControlCharacter(trimmed)) {
        return {
            ok: false,
            reason: 'must be non-empty text without control characters',
        }
    }
    return { ok: true, value: trimmed }
}

/** Validate connector fields per dialect. Password is write-only and returned separately. */
export function validateConnectorConfig(
    input: ConnectorConfigInput
): ConnectorConfigValidation {
    const dialect = normalizeConnectorDialect(input.dialect)
    if (dialect === null) {
        return failConfig(
            `unsupported dialect: ${input.dialect} (use postgres, postgresql, mysql or sqlite)`
        )
    }

    const passwordResult = validatePassword(input.password)
    if (!passwordResult.ok) return failConfig(passwordResult.reason)
    const password = passwordResult.password
    if (
        (dialect === 'postgres' || dialect === 'mysql') &&
        password === null &&
        input.hasExistingSecret !== true
    ) {
        return failConfig(`${dialect} connector requires a password`)
    }

    const optionsResult = validateOptions(input.options)
    if (!optionsResult.ok) return failConfig(optionsResult.reason)

    const rawSsl = input.sslMode
    const sslProvided = rawSsl !== undefined && rawSsl !== null && rawSsl !== ''

    if (dialect === 'sqlite') {
        if (
            input.host !== undefined &&
            input.host !== null &&
            input.host.trim() !== ''
        ) {
            return failConfig('sqlite connectors do not use a host')
        }
        if (input.port !== undefined && input.port !== null) {
            return failConfig('sqlite connectors do not use a port')
        }
        if (
            input.username !== undefined &&
            input.username !== null &&
            input.username.trim() !== ''
        ) {
            return failConfig('sqlite connectors do not use a username')
        }
        let sslMode: ConnectorSslMode = 'disable'
        if (sslProvided) {
            if (!(CONNECTOR_SSL_MODES as readonly string[]).includes(rawSsl)) {
                return failConfig(`unsupported sslMode: ${rawSsl}`)
            }
            if (rawSsl !== 'disable') {
                return failConfig(
                    'sqlite connectors only support sslMode disable'
                )
            }
            sslMode = 'disable'
        }
        const database = cleanText(input.database)
        if (!database.ok) return failConfig(`database ${database.reason}`)
        if (database.value.length > 1024) {
            return failConfig('database must be at most 1024 characters')
        }
        if (database.value.includes('://')) {
            return failConfig('sqlite database must be a file path, not a URL')
        }
        return {
            ok: true,
            fields: {
                dialect,
                host: null,
                port: null,
                database: database.value,
                username: null,
                sslMode,
                options: optionsResult.options,
            },
            password,
        }
    }

    const host = cleanText(input.host)
    if (!host.ok) return failConfig(`host ${host.reason}`)
    if (host.value.length > 253 || !/^[A-Za-z0-9._:[\]-]+$/.test(host.value)) {
        return failConfig(
            'host must be a hostname or IP address without scheme, credentials or whitespace'
        )
    }

    const database = cleanText(input.database)
    if (!database.ok) return failConfig(`database ${database.reason}`)
    if (database.value.length > 1024) {
        return failConfig('database must be at most 1024 characters')
    }

    const username = cleanText(input.username)
    if (!username.ok) return failConfig(`username ${username.reason}`)
    if (username.value.length > 255) {
        return failConfig('username must be at most 255 characters')
    }

    const defaultPort = dialect === 'postgres' ? 5432 : 3306
    const port = input.port ?? defaultPort
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return failConfig('port must be an integer between 1 and 65535')
    }

    let sslMode: ConnectorSslMode = 'prefer'
    if (sslProvided) {
        if (!(CONNECTOR_SSL_MODES as readonly string[]).includes(rawSsl)) {
            return failConfig(`unsupported sslMode: ${rawSsl}`)
        }
        sslMode = rawSsl as ConnectorSslMode
    }

    return {
        ok: true,
        fields: {
            dialect,
            host: host.value,
            port,
            database: database.value,
            username: username.value,
            sslMode,
            options: optionsResult.options,
        },
        password,
    }
}

export type QueryLimits = {
    readonly maxRows: number
    readonly timeoutMs: number
}

export function resolveQueryLimits(
    input: { readonly maxRows?: number; readonly timeoutMs?: number } = {}
): { ok: true; limits: QueryLimits } | { ok: false; reason: string } {
    const maxRows = input.maxRows ?? CONNECTOR_QUERY_DEFAULT_ROW_LIMIT
    if (
        !Number.isInteger(maxRows) ||
        maxRows < 1 ||
        maxRows > CONNECTOR_QUERY_MAX_ROW_LIMIT
    ) {
        return {
            ok: false,
            reason: `maxRows must be an integer between 1 and ${String(CONNECTOR_QUERY_MAX_ROW_LIMIT)}`,
        }
    }
    const timeoutMs = input.timeoutMs ?? CONNECTOR_QUERY_DEFAULT_TIMEOUT_MS
    if (
        !Number.isInteger(timeoutMs) ||
        timeoutMs < CONNECTOR_QUERY_MIN_TIMEOUT_MS ||
        timeoutMs > CONNECTOR_QUERY_MAX_TIMEOUT_MS
    ) {
        return {
            ok: false,
            reason: `timeoutMs must be an integer between ${String(CONNECTOR_QUERY_MIN_TIMEOUT_MS)} and ${String(CONNECTOR_QUERY_MAX_TIMEOUT_MS)}`,
        }
    }
    return { ok: true, limits: { maxRows, timeoutMs } }
}

export type SqlValidationResult =
    | {
          readonly ok: true
          readonly normalizedSql: string
          readonly leadingKeyword: 'SELECT' | 'SHOW' | 'DESCRIBE' | 'EXPLAIN'
      }
    | {
          readonly ok: false
          readonly code:
              'query_empty' | 'query_too_long' | 'query_not_read_only'
          readonly reason: string
      }

type SqlToken = {
    readonly type: 'word' | 'quoted' | 'string' | 'symbol'
    readonly value: string
    readonly upper: string
    readonly start: number
    readonly end: number
}

const UNSAFE_KEYWORDS = new Set([
    'INSERT',
    'UPDATE',
    'DELETE',
    'DROP',
    'ALTER',
    'CREATE',
    'TRUNCATE',
    'GRANT',
    'REVOKE',
    'CALL',
    'COPY',
    'VACUUM',
    'ANALYZE',
    'ANALYSE',
    'SET',
    'RESET',
    'BEGIN',
    'COMMIT',
    'ROLLBACK',
    'SAVEPOINT',
    'RELEASE',
    'LOCK',
    'UNLOCK',
    'MERGE',
    'EXECUTE',
    'EXEC',
    'PREPARE',
    'DEALLOCATE',
    'LISTEN',
    'NOTIFY',
    'UNLISTEN',
    'LOAD',
    'DISCARD',
    'CHECKPOINT',
    'CLUSTER',
    'REINDEX',
    'REFRESH',
    'SECURITY',
    'INTO',
    'IMPORT',
    'DO',
    'HANDLER',
    'UPSERT',
    'NEXTVAL',
    'SETVAL',
    'PG_TERMINATE_BACKEND',
    'PG_CANCEL_BACKEND',
    'PG_RELOAD_CONF',
    'PG_ROTATE_LOGFILE',
    'SLEEP',
    'PG_SLEEP',
    'BENCHMARK',
    'LOAD_FILE',
    'GET_LOCK',
    'RELEASE_LOCK',
    'MASTER_POS_WAIT',
    'OUTFILE',
    'DUMPFILE',
    'PROCEDURE',
])

type SqlCommentRange = {
    readonly start: number
    readonly end: number
}

type SqlScan =
    | {
          readonly ok: true
          readonly tokens: readonly SqlToken[]
          readonly comments: readonly SqlCommentRange[]
      }
    | { readonly ok: false; readonly reason: string }

const isIdentifierChar = (value: string | undefined): boolean =>
    value !== undefined && /[A-Za-z0-9_$]/.test(value)

const isDashCommentStart = (
    sql: string,
    index: number,
    dialect: ConnectorDialect
): boolean => {
    if (sql[index] !== '-' || sql[index + 1] !== '-') return false
    if (dialect !== 'mysql') return true
    const third = sql[index + 2]
    return third === undefined || /\s/.test(third) || third.charCodeAt(0) < 0x20
}

const lineCommentEnd = (sql: string, start: number): number => {
    let index = start
    while (index < sql.length && sql[index] !== '\n' && sql[index] !== '\r') {
        index += 1
    }
    return index
}

type QuotedScan = {
    readonly end: number
    readonly closed: boolean
    readonly error?: string
}

function scanQuoted(
    sql: string,
    start: number,
    quote: "'" | '"' | '`' | '[',
    dialect: ConnectorDialect
): QuotedScan {
    const closeQuote = quote === '[' ? ']' : quote
    let index = start + 1
    while (index < sql.length) {
        const char = sql[index]
        if (char === '\\' && dialect === 'mysql' && quote !== '[') {
            if (quote === "'") {
                index += 2
                continue
            }
            return {
                end: index + 1,
                closed: false,
                error: 'backslash escapes are only supported in mysql single-quoted strings',
            }
        }
        if (char === closeQuote) {
            if (quote !== '[' && sql[index + 1] === closeQuote) {
                index += 2
                continue
            }
            return { end: index + 1, closed: true }
        }
        index += 1
    }
    return {
        end: sql.length,
        closed: false,
        error:
            quote === "'"
                ? 'unterminated string literal'
                : 'unterminated quoted identifier',
    }
}

function scanPostgresEscapeString(sql: string, start: number): QuotedScan {
    let index = start + 2
    while (index < sql.length) {
        const char = sql[index]
        if (char === '\\') {
            index += 2
            continue
        }
        if (char === "'") {
            if (sql[index + 1] === "'") {
                index += 2
                continue
            }
            return { end: index + 1, closed: true }
        }
        index += 1
    }
    return {
        end: sql.length,
        closed: false,
        error: 'unterminated string literal',
    }
}

type BlockCommentScan = {
    readonly end: number
    readonly closed: boolean
    readonly nested: boolean
    readonly executable: boolean
}

function scanBlockComment(sql: string, start: number): BlockCommentScan {
    const executable = sql[start + 2] === '!' || sql[start + 2] === '+'
    let depth = 1
    let nested = false
    let index = start + 2
    while (index < sql.length && depth > 0) {
        if (sql[index] === '/' && sql[index + 1] === '*') {
            nested = true
            depth += 1
            index += 2
        } else if (sql[index] === '*' && sql[index + 1] === '/') {
            depth -= 1
            index += 2
        } else {
            index += 1
        }
    }
    return {
        end: index,
        closed: depth === 0,
        nested,
        executable,
    }
}

function scanSql(sql: string, dialect: ConnectorDialect): SqlScan {
    const tokens: SqlToken[] = []
    const comments: SqlCommentRange[] = []
    const length = sql.length
    let i = 0
    while (i < length) {
        const char = sql[i] ?? ''
        const next = sql[i + 1] ?? ''

        if (/\s/.test(char)) {
            i += 1
            continue
        }

        if (isDashCommentStart(sql, i, dialect)) {
            const end = lineCommentEnd(sql, i)
            comments.push({ start: i, end })
            i = end
            continue
        }

        if (dialect === 'mysql' && char === '#') {
            const end = lineCommentEnd(sql, i)
            comments.push({ start: i, end })
            i = end
            continue
        }

        if (char === '/' && next === '*') {
            const block = scanBlockComment(sql, i)
            if (block.executable) {
                return {
                    ok: false,
                    reason: 'executable comments are not allowed',
                }
            }
            if (block.nested) {
                return {
                    ok: false,
                    reason: 'nested block comments are not allowed',
                }
            }
            if (!block.closed) {
                return { ok: false, reason: 'unterminated block comment' }
            }
            comments.push({ start: i, end: block.end })
            i = block.end
            continue
        }

        if (
            dialect === 'postgres' &&
            (char === 'E' || char === 'e') &&
            next === "'" &&
            !isIdentifierChar(sql[i - 1])
        ) {
            const escaped = scanPostgresEscapeString(sql, i)
            if (!escaped.closed) {
                return {
                    ok: false,
                    reason: escaped.error ?? 'unterminated string literal',
                }
            }
            tokens.push({
                type: 'string',
                value: "'",
                upper: '',
                start: i,
                end: escaped.end,
            })
            i = escaped.end
            continue
        }

        const isQuote =
            char === "'" ||
            char === '"' ||
            (char === '`' && (dialect === 'mysql' || dialect === 'sqlite')) ||
            (char === '[' && dialect === 'sqlite')
        if (isQuote) {
            const quote = char
            const quoted = scanQuoted(sql, i, quote, dialect)
            if (!quoted.closed) {
                return {
                    ok: false,
                    reason: quoted.error ?? 'unterminated quoted text',
                }
            }
            tokens.push({
                type: quote === "'" ? 'string' : 'quoted',
                value: quote === "'" ? "'" : sql.slice(i, quoted.end),
                upper: '',
                start: i,
                end: quoted.end,
            })
            i = quoted.end
            continue
        }

        if (dialect === 'postgres' && char === '$') {
            const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i))
            if (match !== null) {
                const delimiter = match[0]
                const close = sql.indexOf(delimiter, i + delimiter.length)
                if (close === -1) {
                    return {
                        ok: false,
                        reason: 'unterminated dollar-quoted string',
                    }
                }
                const end = close + delimiter.length
                tokens.push({
                    type: 'string',
                    value: '$$',
                    upper: '',
                    start: i,
                    end,
                })
                i = end
                continue
            }
        }

        if (/[A-Za-z_]/.test(char)) {
            let j = i + 1
            while (j < length && /[A-Za-z0-9_$]/.test(sql[j] ?? '')) j += 1
            const value = sql.slice(i, j)
            tokens.push({
                type: 'word',
                value,
                upper: value.toUpperCase(),
                start: i,
                end: j,
            })
            i = j
            continue
        }

        if (/[0-9]/.test(char)) {
            let j = i + 1
            while (j < length && /[0-9.]/.test(sql[j] ?? '')) j += 1
            tokens.push({
                type: 'symbol',
                value: 'number',
                upper: '',
                start: i,
                end: j,
            })
            i = j
            continue
        }

        tokens.push({
            type: 'symbol',
            value: char,
            upper: '',
            start: i,
            end: i + 1,
        })
        i += 1
    }
    return { ok: true, tokens, comments }
}

const sqlFailure = (
    code: 'query_empty' | 'query_too_long' | 'query_not_read_only',
    reason: string
): SqlValidationResult => ({ ok: false, code, reason })

/**
 * Strict read-only single-statement validation, dialect-aware.
 *
 * Comments are never executed: every permitted comment is removed from
 * `normalizedSql` (replaced by a single space so tokens cannot merge) and the
 * driver executes exactly that comment-free string. Executable (`/*!`) and
 * nested block comments are refused. MySQL `#` comments and whitespace-aware
 * `--` comments are handled for `mysql`; Postgres E-strings and dollar quotes
 * are handled for `postgres`; MySQL single-quoted backslash escapes are
 * respected while backslash-looking text cannot hide a second statement.
 */
export function validateReadOnlySql(
    sql: string,
    dialectInput = 'postgres'
): SqlValidationResult {
    if (typeof sql !== 'string') {
        return sqlFailure('query_empty', 'statement is empty')
    }
    if (sql.includes('\u0000')) {
        return sqlFailure(
            'query_not_read_only',
            'statement contains a NUL byte'
        )
    }
    const dialect = normalizeConnectorDialect(dialectInput)
    if (dialect === null) {
        return sqlFailure(
            'query_not_read_only',
            `unsupported dialect for SQL validation: ${dialectInput}`
        )
    }
    const trimmed = sql.trim()
    if (trimmed === '') {
        return sqlFailure('query_empty', 'statement is empty')
    }
    if (new TextEncoder().encode(trimmed).length > CONNECTOR_QUERY_MAX_BYTES) {
        return sqlFailure(
            'query_too_long',
            `statement exceeds ${String(CONNECTOR_QUERY_MAX_BYTES)} bytes`
        )
    }

    const scanned = scanSql(trimmed, dialect)
    if (!scanned.ok) {
        return sqlFailure('query_not_read_only', scanned.reason)
    }
    if (scanned.tokens.length === 0) {
        return sqlFailure('query_empty', 'statement is empty')
    }

    const semicolons = scanned.tokens.filter(
        (token) => token.type === 'symbol' && token.value === ';'
    )
    if (semicolons.length > 1) {
        return sqlFailure(
            'query_not_read_only',
            'multiple statements are not allowed'
        )
    }
    let tokens = [...scanned.tokens]
    let trailingSemicolon: SqlToken | undefined
    if (semicolons.length === 1) {
        const semicolon = semicolons[0]
        if (
            semicolon === undefined ||
            tokens[tokens.length - 1] !== semicolon
        ) {
            return sqlFailure(
                'query_not_read_only',
                'multiple statements are not allowed'
            )
        }
        trailingSemicolon = semicolon
        tokens = tokens.slice(0, -1)
    }
    if (tokens.length === 0) {
        return sqlFailure('query_empty', 'statement is empty')
    }

    const first = tokens[0]
    if (first?.type !== 'word') {
        return sqlFailure(
            'query_not_read_only',
            'only SELECT, SHOW, DESCRIBE and EXPLAIN SELECT are allowed'
        )
    }
    const lead = first.upper
    if (
        lead !== 'SELECT' &&
        lead !== 'SHOW' &&
        lead !== 'DESCRIBE' &&
        lead !== 'EXPLAIN'
    ) {
        return sqlFailure(
            'query_not_read_only',
            `only SELECT, SHOW, DESCRIBE and EXPLAIN SELECT are allowed (got ${lead})`
        )
    }
    if (lead === 'EXPLAIN') {
        const second = tokens[1]
        if (second?.type !== 'word' || second.upper !== 'SELECT') {
            return sqlFailure(
                'query_not_read_only',
                'only EXPLAIN SELECT is allowed'
            )
        }
    }
    if ((lead === 'SHOW' || lead === 'DESCRIBE') && tokens.length < 2) {
        return sqlFailure(
            'query_not_read_only',
            `${lead} needs an object to inspect`
        )
    }

    for (const token of tokens) {
        if (token.type === 'word' && UNSAFE_KEYWORDS.has(token.upper)) {
            return sqlFailure(
                'query_not_read_only',
                `forbidden keyword ${token.upper}`
            )
        }
    }

    const words = tokens
        .filter((token) => token.type === 'word')
        .map((token) => token.upper)
    for (let index = 0; index < words.length; index += 1) {
        if (words[index] === 'FOR' && words[index + 1] === 'SHARE') {
            return sqlFailure(
                'query_not_read_only',
                'forbidden locking clause FOR SHARE'
            )
        }
        if (
            words[index] === 'FOR' &&
            words[index + 1] === 'KEY' &&
            words[index + 2] === 'SHARE'
        ) {
            return sqlFailure(
                'query_not_read_only',
                'forbidden locking clause FOR KEY SHARE'
            )
        }
        if (words[index] === 'FOR' && words[index + 1] === 'UPDATE') {
            return sqlFailure(
                'query_not_read_only',
                'forbidden locking clause FOR UPDATE'
            )
        }
    }

    const removals = [
        ...scanned.comments.map((range) => ({
            start: range.start,
            end: range.end,
            replacement: ' ',
        })),
        ...(trailingSemicolon === undefined
            ? []
            : [
                  {
                      start: trailingSemicolon.start,
                      end: trailingSemicolon.end,
                      replacement: '',
                  },
              ]),
    ].sort((left, right) => left.start - right.start)
    let normalizedSql = ''
    let cursor = 0
    for (const removal of removals) {
        if (removal.start < cursor) continue
        normalizedSql +=
            trimmed.slice(cursor, removal.start) + removal.replacement
        cursor = removal.end
    }
    normalizedSql = (normalizedSql + trimmed.slice(cursor)).trim()

    return {
        ok: true,
        normalizedSql,
        leadingKeyword: lead,
    }
}

/** True when SQL passes the read-only single-statement check. */
export function isReadOnlySql(sql: string, dialect = 'postgres'): boolean {
    return validateReadOnlySql(sql, dialect).ok
}

/**
 * Wrap a validated SELECT in a bounded outer LIMIT so the database itself only
 * returns maxRows + 1 rows (one extra row detects truncation). EXPLAIN SELECT,
 * SHOW and DESCRIBE cannot be safely wrapped; the driver still caps their
 * result parsing at maxRows + 1 rows.
 */
export function buildBoundedReadOnlySql(
    validation: Extract<SqlValidationResult, { readonly ok: true }>,
    maxRows: number
): string {
    const cap = Number.isFinite(maxRows)
        ? Math.min(
              Math.max(Math.trunc(maxRows), 1),
              CONNECTOR_QUERY_MAX_ROW_LIMIT
          )
        : CONNECTOR_QUERY_MAX_ROW_LIMIT
    if (validation.leadingKeyword === 'SELECT') {
        return `SELECT * FROM (${validation.normalizedSql}) AS deployer_readonly LIMIT ${String(cap + 1)}`
    }
    return validation.normalizedSql
}

/**
 * Bounded SQL for the history row: comments are removed with the same
 * dialect-aware lexical rules as validation (including MySQL `#`, `--`
 * variants and executable/nested comments), string/dollar literals become
 * placeholders, quoted identifiers are kept only when closed, whitespace is
 * collapsed and the result is capped. A malformed/unterminated literal is
 * consumed to the end so its content never leaks.
 */
export function redactSqlForHistory(
    sql: string,
    dialectOrMaxLength: ConnectorDialect | number = 'postgres',
    maxLengthArg = CONNECTOR_HISTORY_SQL_MAX
): string {
    if (typeof sql !== 'string') return ''
    const dialect =
        typeof dialectOrMaxLength === 'string'
            ? (normalizeConnectorDialect(dialectOrMaxLength) ?? 'postgres')
            : 'postgres'
    const maxLength =
        typeof dialectOrMaxLength === 'number'
            ? dialectOrMaxLength
            : maxLengthArg
    const limit = Math.max(0, Math.floor(maxLength))
    if (limit === 0) return ''
    let out = ''
    const length = sql.length
    let i = 0
    while (i < length) {
        const char = sql[i] ?? ''
        const next = sql[i + 1] ?? ''

        if (isDashCommentStart(sql, i, dialect)) {
            i = lineCommentEnd(sql, i)
            out += ' '
            continue
        }
        if (dialect === 'mysql' && char === '#') {
            i = lineCommentEnd(sql, i)
            out += ' '
            continue
        }
        if (char === '/' && next === '*') {
            const block = scanBlockComment(sql, i)
            out += ' '
            i = block.end
            continue
        }
        if (
            dialect === 'postgres' &&
            (char === 'E' || char === 'e') &&
            next === "'" &&
            !isIdentifierChar(sql[i - 1])
        ) {
            const escaped = scanPostgresEscapeString(sql, i)
            out += "'?'"
            i = escaped.end
            continue
        }
        if (char === "'") {
            let j = i + 1
            while (j < length) {
                const current = sql[j] ?? ''
                if (dialect === 'mysql' && current === '\\') {
                    j += 2
                    continue
                }
                if (current === "'") {
                    if (sql[j + 1] === "'") {
                        j += 2
                        continue
                    }
                    j += 1
                    break
                }
                j += 1
            }
            out += "'?'"
            i = Math.min(j, length)
            continue
        }
        if (dialect === 'postgres' && char === '$') {
            const match = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i))
            if (match !== null) {
                const delimiter = match[0]
                const close = sql.indexOf(delimiter, i + delimiter.length)
                out += '?'
                i = close === -1 ? length : close + delimiter.length
                continue
            }
        }
        if (char === '"') {
            if (dialect === 'mysql') {
                let j = i + 1
                while (j < length) {
                    const current = sql[j] ?? ''
                    if (current === '\\') {
                        j += 2
                        continue
                    }
                    if (current === '"') {
                        if (sql[j + 1] === '"') {
                            j += 2
                            continue
                        }
                        j += 1
                        break
                    }
                    j += 1
                }
                out += '"?"'
                i = Math.min(j, length)
                continue
            }
            let j = i + 1
            let closed = false
            while (j < length) {
                if (sql[j] === '"') {
                    if (sql[j + 1] === '"') {
                        j += 2
                        continue
                    }
                    j += 1
                    closed = true
                    break
                }
                j += 1
            }
            out += closed ? sql.slice(i, j) : '"?"'
            i = closed ? j : length
            continue
        }
        if (char === '`' && (dialect === 'mysql' || dialect === 'sqlite')) {
            let j = i + 1
            let closed = false
            while (j < length) {
                if (sql[j] === '`') {
                    if (sql[j + 1] === '`') {
                        j += 2
                        continue
                    }
                    j += 1
                    closed = true
                    break
                }
                j += 1
            }
            out += closed ? sql.slice(i, j) : '`?`'
            i = closed ? j : length
            continue
        }
        if (dialect === 'sqlite' && char === '[') {
            const close = sql.indexOf(']', i + 1)
            if (close === -1) {
                out += '[?]'
                i = length
                continue
            }
            out += sql.slice(i, close + 1)
            i = close + 1
            continue
        }
        out += char
        i += 1
    }
    const collapsed = out.replace(/\s+/g, ' ').trim()
    if (collapsed.length > limit) {
        return `${collapsed.slice(0, Math.max(0, limit - 1))}…`
    }
    return collapsed
}

/**
 * Credential-free, bounded error text. URL userinfo, key=value secrets, bearer
 * tokens and any supplied secret values are redacted; a hostile object whose
 * `message` getter throws falls back to a constant rather than leaking.
 */
export function sanitizeConnectorError(
    error: unknown,
    secrets: readonly (string | null | undefined)[] = []
): string {
    const fallback = 'database connector driver failed'
    try {
        let raw = ''
        if (typeof error === 'string') raw = error
        else if (error instanceof Error) raw = error.message
        else if (error !== null && typeof error === 'object') {
            const message: unknown = (error as { readonly message?: unknown })
                .message
            if (typeof message === 'string') raw = message
        }
        if (raw.trim() === '') raw = fallback

        let text = raw
        for (const secret of secrets) {
            if (typeof secret !== 'string' || secret.length === 0) continue
            text = text.split(secret).join('[redacted]')
        }
        text = text.replace(
            /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s@]+)@/gi,
            '$1[redacted]@'
        )
        text = text.replace(
            /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
            'Bearer [redacted]'
        )
        text = text.replace(
            /\b(password|passwd|pwd|secret|token|api[_-]?key|authorization|credential|credentials)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;)]+)/gi,
            '$1=[redacted]'
        )
        text = text.replace(/\s+/g, ' ').trim()
        if (text === '') text = fallback
        if (text.length > CONNECTOR_ERROR_MAX) {
            text = `${text.slice(0, CONNECTOR_ERROR_MAX - 1)}…`
        }
        return text
    } catch {
        return fallback
    }
}

/** Bound a known-safe sentence (for example a rules refusal) for persistence. */
export function boundConnectorReason(
    reason: string,
    maxLength = CONNECTOR_ERROR_MAX
): string {
    const collapsed = reason.replace(/\s+/g, ' ').trim()
    if (collapsed.length <= maxLength) return collapsed
    return `${collapsed.slice(0, Math.max(0, maxLength - 1))}…`
}

/** The manual path named by a `connector_driver_unavailable` refusal. */
export function driverManualPath(dialect: string): string {
    switch (dialect) {
        case 'postgres':
        case 'postgresql':
            return 'psql "postgresql://<user>@<host>:<port>/<database>" -c "<query>"'
        case 'mysql':
            return 'mysql -h <host> -P <port> -u <user> -p <database> -e "<query>"'
        case 'sqlite':
            return 'sqlite3 <database-file> "<query>"'
        default:
            return "use the dialect's CLI client (psql, mysql or sqlite3) manually"
    }
}

export function connectorServerLabel(connection: {
    readonly dialect: string
    readonly host: string | null
    readonly port: number | null
    readonly database: string
}): string {
    if (
        (connection.dialect === 'postgres' || connection.dialect === 'mysql') &&
        connection.host !== null &&
        connection.port !== null
    ) {
        return `${connection.host}:${String(connection.port)}`
    }
    if (connection.dialect === 'sqlite') return 'sqlite file'
    return connection.dialect
}
