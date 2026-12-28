#!/usr/bin/env bun
/**
 * Conformance runner for the runtime protocol vectors.
 *
 * Offline (default, or --offline): validates vector structure/coverage against
 * the checked-in OpenAPI document and JSON Schema bundle. No socket or Docker
 * required, safe for CI.
 *
 * Real mode (--socket): sends each vector over the node runtime Unix socket
 * with node:http, validates status, headers, JSON, and SSE framing.
 *
 * Usage:
 *   bun --bun scripts/runtime-conformance.ts [--offline] [--vectors <dir>]
 *   DEPLOYER_RUNTIME_TOKEN=... bun --bun scripts/runtime-conformance.ts \
 *     --socket /run/deployer-runtime/runtime.sock --token <token> \
 *     [--token-no-logs <token>] [--token-no-new-scopes <token>]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

export const PROCEDURES = {
    'meta.info': { method: 'GET', path: '/v1/meta' },
    'meta.whoami': { method: 'GET', path: '/v1/meta/whoami' },
    'discovery.resolve': {
        method: 'GET',
        path: '/v1/discovery/services/{name}',
    },
    'discovery.list': { method: 'GET', path: '/v1/discovery/services' },
    'logs.query': { method: 'GET', path: '/v1/logs' },
    'logs.stream': { method: 'GET', path: '/v1/logs/stream' },
    'metrics.snapshot': { method: 'GET', path: '/v1/metrics' },
    'config.get': { method: 'GET', path: '/v1/config' },
    'flags.evaluate': { method: 'GET', path: '/v1/flags' },
    'jobs.list': { method: 'GET', path: '/v1/jobs' },
    'jobs.enqueue': { method: 'POST', path: '/v1/jobs' },
    'jobs.get': { method: 'GET', path: '/v1/jobs/{id}' },
    'jobs.listRuns': { method: 'GET', path: '/v1/jobs/{id}/runs' },
} as const

export const CATEGORIES = [
    'happy',
    'auth',
    'error',
    'version',
    'limits',
    'sse',
] as const
export const SSE_KINDS = ['comment', 'message', 'close', 'error'] as const
export const ALLOWED_PLACEHOLDERS = [
    'token',
    'tokenNoLogs',
    'tokenNoNewScopes',
] as const
export const TOKEN_VARIANTS = ['tokenNoLogs', 'tokenNoNewScopes'] as const
const TOKEN_VARIANT_PLACEHOLDERS: Record<string, string> = {
    tokenNoLogs: 'tokenNoLogs',
    tokenNoNewScopes: 'tokenNoNewScopes',
}

/**
 * Actual wire taxonomy. FAILED_DEPENDENCY is declared at 424 by the contract
 * but the common status map lacks a key, so raising it falls back to 400.
 * Do not add invented codes such as FAILED_PRECONDITION.
 */
export const ERROR_TAXONOMY: Record<string, readonly number[]> = {
    NOT_FOUND: [404],
    BAD_REQUEST: [400],
    CONFLICT: [409],
    UNAUTHORIZED: [401],
    FORBIDDEN: [403],
    FAILED_DEPENDENCY: [400, 424],
    BAD_GATEWAY: [502],
    UNAUTHENTICATED: [401],
    RESOURCE_EXHAUSTED: [413],
    PAYLOAD_TOO_LARGE: [413],
    WORKLOAD_TOKEN_SECRET_UNAVAILABLE: [500],
    INTERNAL_SERVER_ERROR: [500],
}
const ALLOWED_ERROR_STATUSES = new Set(Object.values(ERROR_TAXONOMY).flat())

type JsonObject = Record<string, any>

export type SseEventFrame = {
    kind: 'event'
    event: string
    data: string
    id?: string
    retry?: number
}

export type SseFrame = { kind: 'comment'; comment: string } | SseEventFrame

/** Incremental SSE parser: split chunks, CRLF, multi-line data, comments, id, retry. */
export class SseParser {
    private buffer = ''
    private dataLines: string[] = []
    private eventName: string | undefined
    private id: string | undefined
    private retry: number | undefined
    private sawField = false

    push(chunk: string): SseFrame[] {
        this.buffer += chunk
        const frames: SseFrame[] = []
        let start = 0
        for (let index = 0; index < this.buffer.length; index += 1) {
            const char = this.buffer[index]
            if (char === '\n') {
                frames.push(
                    ...this.processLine(this.buffer.slice(start, index))
                )
                start = index + 1
            } else if (char === '\r') {
                if (index + 1 >= this.buffer.length) break
                frames.push(
                    ...this.processLine(this.buffer.slice(start, index))
                )
                if (this.buffer[index + 1] === '\n') index += 1
                start = index + 1
            }
        }
        this.buffer = this.buffer.slice(start)
        return frames
    }

    end(): SseFrame[] {
        const frames: SseFrame[] = []
        if (this.buffer.length > 0) {
            let line = this.buffer
            if (line.endsWith('\r')) line = line.slice(0, -1)
            frames.push(...this.processLine(line))
            this.buffer = ''
        }
        const tail = this.dispatch()
        if (tail !== undefined) frames.push(tail)
        return frames
    }

    private processLine(line: string): SseFrame[] {
        if (line === '') {
            const frame = this.dispatch()
            return frame === undefined ? [] : [frame]
        }
        if (line.startsWith(':')) {
            const rest = line.slice(1)
            return [
                {
                    kind: 'comment',
                    comment: rest.startsWith(' ') ? rest.slice(1) : rest,
                },
            ]
        }
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let value = colon === -1 ? '' : line.slice(colon + 1)
        if (value.startsWith(' ')) value = value.slice(1)
        if (field === 'data') {
            this.dataLines.push(value)
            this.sawField = true
        } else if (field === 'event') {
            this.eventName = value
            this.sawField = true
        } else if (field === 'id') {
            if (!value.includes('\0')) this.id = value
            this.sawField = true
        } else if (field === 'retry') {
            if (/^\d+$/.test(value)) this.retry = Number(value)
            this.sawField = true
        }
        return []
    }

    private dispatch(): SseFrame | undefined {
        const hasData = this.dataLines.length > 0
        const hasEvent = this.eventName !== undefined
        const hasMeta = this.id !== undefined || this.retry !== undefined
        if (!this.sawField && !hasData && !hasEvent && !hasMeta)
            return undefined
        if (!hasData && !hasEvent && !hasMeta) {
            this.sawField = false
            return undefined
        }
        const frame: SseEventFrame = {
            kind: 'event',
            event: this.eventName ?? 'message',
            data: this.dataLines.join('\n'),
        }
        if (this.id !== undefined) frame.id = this.id
        if (this.retry !== undefined) frame.retry = this.retry
        this.dataLines = []
        this.eventName = undefined
        this.id = undefined
        this.retry = undefined
        this.sawField = false
        return frame
    }
}

export type LoadedVector = { file: string; data: unknown }

function isRecord(value: unknown): value is JsonObject {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function jsonEqual(left: unknown, right: unknown): boolean {
    if (left === right) return true
    if (Array.isArray(left) && Array.isArray(right)) {
        return (
            left.length === right.length &&
            left.every((item, index) => jsonEqual(item, right[index]))
        )
    }
    if (isRecord(left) && isRecord(right)) {
        const leftKeys = Object.keys(left)
        const rightKeys = Object.keys(right)
        if (leftKeys.length !== rightKeys.length) return false
        return leftKeys.every(
            (key) =>
                Object.prototype.hasOwnProperty.call(right, key) &&
                jsonEqual(left[key], right[key])
        )
    }
    return false
}

function matchesType(value: unknown, type: string): boolean {
    if (type === 'object') return isRecord(value)
    if (type === 'array') return Array.isArray(value)
    if (type === 'string') return typeof value === 'string'
    if (type === 'number')
        return typeof value === 'number' && Number.isFinite(value)
    if (type === 'integer')
        return typeof value === 'number' && Number.isInteger(value)
    if (type === 'boolean') return typeof value === 'boolean'
    if (type === 'null') return value === null
    return true
}

/** Minimal JSON Schema (draft 2020-12 subset) validator for generated schemas. */
export function validateJsonSchema(
    value: unknown,
    schema: unknown,
    path = '$',
    root: unknown = schema
): string[] {
    if (schema === false) return [`${path}: schema is false`]
    if (!isRecord(schema)) return []
    if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/')) {
        let cursor: unknown = root
        for (const rawPart of schema.$ref.slice(2).split('/')) {
            const part = rawPart.replaceAll('~1', '/').replaceAll('~0', '~')
            cursor = isRecord(cursor) ? cursor[part] : undefined
        }
        if (cursor !== undefined) {
            return validateJsonSchema(value, cursor, path, root)
        }
        return [`${path}: unresolved $ref ${schema.$ref}`]
    }

    const errors: string[] = []
    if (Array.isArray(schema.anyOf)) {
        if (
            !schema.anyOf.some(
                (item: unknown) =>
                    validateJsonSchema(value, item, path, root).length === 0
            )
        ) {
            errors.push(`${path}: does not match anyOf`)
        }
    }
    if (Array.isArray(schema.oneOf)) {
        const matches = schema.oneOf.filter(
            (item: unknown) =>
                validateJsonSchema(value, item, path, root).length === 0
        ).length
        if (matches !== 1)
            errors.push(
                `${path}: expected one oneOf match, got ${String(matches)}`
            )
    }
    if (Array.isArray(schema.allOf)) {
        for (const item of schema.allOf) {
            errors.push(...validateJsonSchema(value, item, path, root))
        }
    }
    if (
        Object.prototype.hasOwnProperty.call(schema, 'const') &&
        !jsonEqual(value, schema.const)
    ) {
        errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`)
    }
    if (
        Array.isArray(schema.enum) &&
        !schema.enum.some((item: unknown) => jsonEqual(value, item))
    ) {
        errors.push(`${path}: not in enum`)
    }
    if (schema.type !== undefined) {
        const types = Array.isArray(schema.type) ? schema.type : [schema.type]
        if (!types.some((type: string) => matchesType(value, type))) {
            errors.push(`${path}: expected type ${types.join('|')}`)
            return errors
        }
    }
    if (typeof value === 'string') {
        if (
            typeof schema.minLength === 'number' &&
            value.length < schema.minLength
        ) {
            errors.push(`${path}: shorter than minLength`)
        }
        if (
            typeof schema.maxLength === 'number' &&
            value.length > schema.maxLength
        ) {
            errors.push(`${path}: longer than maxLength`)
        }
        if (typeof schema.pattern === 'string') {
            try {
                if (!new RegExp(schema.pattern).test(value))
                    errors.push(`${path}: pattern mismatch`)
            } catch {
                errors.push(`${path}: invalid pattern in schema`)
            }
        }
    }
    if (typeof value === 'number') {
        if (typeof schema.minimum === 'number' && value < schema.minimum) {
            errors.push(`${path}: below minimum ${String(schema.minimum)}`)
        }
        if (typeof schema.maximum === 'number' && value > schema.maximum) {
            errors.push(`${path}: above maximum ${String(schema.maximum)}`)
        }
        if (
            typeof schema.exclusiveMinimum === 'number' &&
            value <= schema.exclusiveMinimum
        ) {
            errors.push(`${path}: not above exclusiveMinimum`)
        }
        if (
            typeof schema.exclusiveMaximum === 'number' &&
            value >= schema.exclusiveMaximum
        ) {
            errors.push(`${path}: not below exclusiveMaximum`)
        }
    }
    if (Array.isArray(value)) {
        if (
            typeof schema.minItems === 'number' &&
            value.length < schema.minItems
        ) {
            errors.push(`${path}: fewer than minItems`)
        }
        if (
            typeof schema.maxItems === 'number' &&
            value.length > schema.maxItems
        ) {
            errors.push(`${path}: more than maxItems`)
        }
        if (schema.items !== undefined) {
            value.forEach((item, index) => {
                errors.push(
                    ...validateJsonSchema(
                        item,
                        schema.items,
                        `${path}[${String(index)}]`,
                        root
                    )
                )
            })
        }
    }
    if (isRecord(value)) {
        if (Array.isArray(schema.required)) {
            for (const key of schema.required) {
                if (
                    typeof key === 'string' &&
                    !Object.prototype.hasOwnProperty.call(value, key)
                ) {
                    errors.push(`${path}.${key}: missing required property`)
                }
            }
        }
        const properties = isRecord(schema.properties) ? schema.properties : {}
        for (const [key, propertySchema] of Object.entries(properties)) {
            if (Object.prototype.hasOwnProperty.call(value, key)) {
                errors.push(
                    ...validateJsonSchema(
                        value[key],
                        propertySchema,
                        `${path}.${key}`,
                        root
                    )
                )
            }
        }
        for (const key of Object.keys(value)) {
            if (Object.prototype.hasOwnProperty.call(properties, key)) continue
            if (schema.additionalProperties === false) {
                errors.push(`${path}.${key}: additional property not allowed`)
            } else if (isRecord(schema.additionalProperties)) {
                errors.push(
                    ...validateJsonSchema(
                        value[key],
                        schema.additionalProperties,
                        `${path}.${key}`,
                        root
                    )
                )
            }
        }
    }
    return errors
}

/** Required response headers: case-insensitive lookup, exact/prefix/regex match. */
export function headerMatcherError(
    actual: string | undefined,
    expected: unknown
): string | null {
    if (actual === undefined) return 'header is missing'
    if (typeof expected === 'string') {
        return actual === expected
            ? null
            : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
    }
    if (!isRecord(expected)) return 'invalid header matcher'
    if (typeof expected.equals === 'string') {
        return headerMatcherError(actual, expected.equals)
    }
    if (typeof expected.prefix === 'string') {
        return actual.startsWith(expected.prefix)
            ? null
            : `expected prefix ${JSON.stringify(expected.prefix)}, got ${JSON.stringify(actual)}`
    }
    if (typeof expected.matches === 'string') {
        try {
            return new RegExp(expected.matches).test(actual)
                ? null
                : `expected match /${expected.matches}/, got ${JSON.stringify(actual)}`
        } catch {
            return 'invalid header matcher regex'
        }
    }
    return 'header matcher needs equals, prefix, or matches'
}

/** Recursive JSON subset match. */
export function matchJsonSubset(
    actual: unknown,
    expected: unknown,
    path = '$'
): string | null {
    if (isRecord(expected)) {
        if (!isRecord(actual)) return `${path}: expected object`
        for (const [key, expectedValue] of Object.entries(expected)) {
            if (!Object.prototype.hasOwnProperty.call(actual, key))
                return `${path}.${key}: missing`
            const error = matchJsonSubset(
                actual[key],
                expectedValue,
                `${path}.${key}`
            )
            if (error !== null) return error
        }
        return null
    }
    if (Array.isArray(expected)) {
        if (!Array.isArray(actual)) return `${path}: expected array`
        if (actual.length !== expected.length) {
            return `${path}: expected array length ${String(expected.length)}, got ${String(actual.length)}`
        }
        for (let index = 0; index < expected.length; index += 1) {
            const error = matchJsonSubset(
                actual[index],
                expected[index],
                `${path}[${String(index)}]`
            )
            if (error !== null) return error
        }
        return null
    }
    return jsonEqual(actual, expected)
        ? null
        : `${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
}

function stripApiPrefix(path: string): string | null {
    if (path === '/api') return '/'
    if (path.startsWith('/api/')) return path.slice(4)
    return null
}

function matchPathTemplate(
    template: string,
    actualPath: string
): Record<string, string> | null {
    const templateParts = template.split('/')
    const actualParts = actualPath.split('/')
    if (templateParts.length !== actualParts.length) return null
    const params: Record<string, string> = {}
    for (let index = 0; index < templateParts.length; index += 1) {
        const expectedPart = templateParts[index] ?? ''
        const actualPart = actualParts[index] ?? ''
        if (expectedPart.startsWith('{') && expectedPart.endsWith('}')) {
            if (actualPart === '') return null
            try {
                params[expectedPart.slice(1, -1)] =
                    decodeURIComponent(actualPart)
            } catch {
                return null
            }
        } else if (expectedPart !== actualPart) {
            return null
        }
    }
    return params
}

function parameterIssue(value: unknown, schema: unknown): string | null {
    if (!isRecord(schema)) return null
    const raw = typeof value === 'string' ? value : String(value)
    let typed: unknown = raw
    if (schema.type === 'integer' || schema.type === 'number') {
        if (raw.trim() === '' || !/^-?(?:\d+|\d*\.\d+)$/.test(raw)) {
            return `value ${JSON.stringify(raw)} is not a ${schema.type}`
        }
        typed = Number(raw)
        if (schema.type === 'integer' && !Number.isInteger(typed)) {
            return `value ${JSON.stringify(raw)} is not an integer`
        }
    } else if (schema.type === 'string' && typeof value !== 'string') {
        typed = raw
    }
    const errors = validateJsonSchema(typed, schema)
    return errors[0] ?? null
}

function collectPlaceholders(value: unknown, out: string[] = []): string[] {
    if (typeof value === 'string') {
        for (const match of value.matchAll(/\{\{([^{}]*)\}\}/g)) {
            out.push(match[1] ?? '')
        }
        if (value.replaceAll(/\{\{[^{}]*\}\}/g, '').includes('{{')) {
            out.push('<malformed>')
        }
        return out
    }
    if (Array.isArray(value)) {
        for (const item of value) collectPlaceholders(item, out)
        return out
    }
    if (isRecord(value)) {
        for (const item of Object.values(value)) collectPlaceholders(item, out)
    }
    return out
}

function validateHeaderExpectations(expected: unknown): string[] {
    if (!isRecord(expected)) return ['expect.headers must be an object']
    const errors: string[] = []
    for (const [name, matcher] of Object.entries(expected)) {
        if (name.trim() === '' || name !== name.toLowerCase()) {
            errors.push(
                `expect.headers.${name}: header names must be non-empty lowercase`
            )
        }
        if (typeof matcher === 'string') continue
        if (!isRecord(matcher)) {
            errors.push(
                `expect.headers.${name}: must be string or matcher object`
            )
            continue
        }
        const keys = Object.keys(matcher)
        const allowed = ['equals', 'prefix', 'matches']
        if (keys.length !== 1 || !allowed.includes(keys[0] ?? '')) {
            errors.push(
                `expect.headers.${name}: matcher needs exactly one of equals/prefix/matches`
            )
            continue
        }
        const key = keys[0] ?? ''
        if (typeof matcher[key] !== 'string') {
            errors.push(`expect.headers.${name}.${key}: must be a string`)
        }
        if (key === 'matches' && typeof matcher.matches === 'string') {
            try {
                new RegExp(matcher.matches)
            } catch {
                errors.push(`expect.headers.${name}.matches: invalid regex`)
            }
        }
    }
    return errors
}

function validateOneVector(
    file: string,
    data: unknown,
    openApi: JsonObject,
    schemaNames: ReadonlySet<string>
): string[] {
    const errors: string[] = []
    const fail = (message: string) => errors.push(`${file}: ${message}`)
    if (!isRecord(data)) {
        fail('vector must be a JSON object')
        return errors
    }

    const allowedTopLevel = [
        'name',
        'description',
        'procedure',
        'category',
        'requiresTokenVariant',
        'request',
        'expect',
    ]
    for (const key of Object.keys(data)) {
        if (!allowedTopLevel.includes(key)) fail(`unknown field '${key}'`)
    }
    if (typeof data.name !== 'string' || data.name.trim() === '')
        fail('name must be a non-empty string')
    if (typeof data.description !== 'string')
        fail('description must be a string')
    if (typeof data.procedure !== 'string' || !(data.procedure in PROCEDURES)) {
        fail(`unknown procedure '${String(data.procedure)}'`)
    }
    if (
        typeof data.category !== 'string' ||
        !CATEGORIES.includes(data.category as any)
    ) {
        fail(`unknown category '${String(data.category)}'`)
    }
    if (data.requiresTokenVariant !== undefined) {
        if (
            typeof data.requiresTokenVariant !== 'string' ||
            !TOKEN_VARIANTS.includes(data.requiresTokenVariant as any)
        ) {
            fail(
                `unknown requiresTokenVariant '${String(data.requiresTokenVariant)}'`
            )
        }
    }

    const procedureInfo =
        typeof data.procedure === 'string' && data.procedure in PROCEDURES
            ? PROCEDURES[data.procedure as keyof typeof PROCEDURES]
            : undefined
    if (procedureInfo !== undefined) {
        const operation =
            openApi.paths?.[procedureInfo.path]?.[
                procedureInfo.method.toLowerCase()
            ]
        if (!isRecord(operation)) {
            fail(
                `OpenAPI is missing ${procedureInfo.method} ${procedureInfo.path}`
            )
        } else if (operation.operationId !== data.procedure) {
            fail(
                `OpenAPI operationId at ${procedureInfo.path} is '${String(operation.operationId)}', expected '${data.procedure}'`
            )
        }
    }

    const request = data.request
    let expectedStatusForValidation = 0
    const expect = data.expect
    if (isRecord(expect) && typeof expect.status === 'number') {
        expectedStatusForValidation = expect.status
    }

    if (!isRecord(request)) {
        fail('request must be an object')
        return errors
    }
    for (const key of Object.keys(request)) {
        if (
            ![
                'method',
                'path',
                'query',
                'headers',
                'headersOnly',
                'body',
            ].includes(key)
        ) {
            fail(`request has unknown field '${key}'`)
        }
    }
    if (typeof request.method !== 'string' || request.method.trim() === '') {
        fail('request.method must be a string')
    }
    if (typeof request.path !== 'string') {
        fail('request.path must be a string')
        return errors
    }
    if (request.path.includes('?'))
        fail('query belongs in request.query, not request.path')
    const apiPath = stripApiPrefix(request.path)
    if (apiPath === null) {
        fail('request.path must start with /api')
        return errors
    }

    const content =
        procedureInfo === undefined
            ? undefined
            : openApi.paths?.[procedureInfo.path]?.[
                  procedureInfo.method.toLowerCase()
              ]
    if (procedureInfo !== undefined) {
        if (request.method !== procedureInfo.method) {
            fail(
                `method ${String(request.method)} does not match ${procedureInfo.method} for ${data.procedure}`
            )
        }
        const params = matchPathTemplate(procedureInfo.path, apiPath)
        if (params === null) {
            fail(
                `path ${request.path} does not match OpenAPI path ${procedureInfo.path}`
            )
        } else if (isRecord(content)) {
            const parameters = Array.isArray(content.parameters)
                ? content.parameters
                : []
            for (const parameter of parameters) {
                if (!isRecord(parameter) || parameter.in !== 'path') continue
                const value = params[String(parameter.name)]
                if (value === undefined) continue
                const issue =
                    value === undefined
                        ? 'missing path parameter'
                        : parameterIssue(value, parameter.schema)
                if (issue !== null && !(expectedStatusForValidation === 400)) {
                    fail(`path parameter ${String(parameter.name)}: ${issue}`)
                }
            }
        }
    }

    if (request.query !== undefined) {
        if (!isRecord(request.query)) {
            fail('request.query must be an object')
        } else if (isRecord(content)) {
            const parameters = Array.isArray(content.parameters)
                ? content.parameters
                : []
            const querySchemas = new Map<string, unknown>()
            for (const parameter of parameters) {
                if (isRecord(parameter) && parameter.in === 'query') {
                    querySchemas.set(String(parameter.name), parameter.schema)
                }
            }
            for (const [name, value] of Object.entries(request.query)) {
                if (!querySchemas.has(name)) {
                    fail(`unknown query parameter '${name}'`)
                    continue
                }
                if (!['string', 'number', 'boolean'].includes(typeof value)) {
                    fail(
                        `query parameter '${name}' must be string/number/boolean`
                    )
                    continue
                }
                const issue = parameterIssue(value, querySchemas.get(name))
                if (issue !== null && expectedStatusForValidation !== 400) {
                    fail(`query parameter '${name}': ${issue}`)
                }
            }
        }
    }

    if (request.headers !== undefined) {
        if (!isRecord(request.headers)) {
            fail('request.headers must be an object')
        } else {
            for (const [name, value] of Object.entries(request.headers)) {
                if (name.trim() === '' || typeof value !== 'string') {
                    fail(
                        `request.headers.${name}: header values must be strings`
                    )
                }
            }
        }
    }
    if (
        request.headersOnly !== undefined &&
        typeof request.headersOnly !== 'boolean'
    ) {
        fail('request.headersOnly must be a boolean')
    }
    if (request.headersOnly === true) {
        const contentLength = isRecord(request.headers)
            ? request.headers['content-length']
            : undefined
        if (
            typeof contentLength !== 'string' ||
            !/^\d+$/.test(contentLength) ||
            Number(contentLength) <= 16 * 1024 * 1024
        ) {
            fail(
                'headersOnly body-limit vector needs content-length above 16 MiB'
            )
        }
    }

    if (!isRecord(expect)) {
        fail('expect must be an object')
        return errors
    }
    for (const key of Object.keys(expect)) {
        if (!['status', 'headers', 'schema', 'json', 'sse'].includes(key)) {
            fail(`expect has unknown field '${key}'`)
        }
    }
    if (!Number.isInteger(expect.status)) {
        fail('expect.status must be an integer')
        return errors
    }
    const status = expect.status as number
    const isDeclaredError = status >= 400
    if (!isDeclaredError && status !== 200) {
        fail(`unsupported expected success status ${String(status)}`)
    }
    if (isDeclaredError) {
        const code = isRecord(expect.json) ? expect.json.code : undefined
        if (typeof code !== 'string') {
            fail('error vector must expect.json.code string')
        } else if (ERROR_TAXONOMY[code] === undefined) {
            fail(`error code '${code}' is not in the actual taxonomy`)
        } else if (!ERROR_TAXONOMY[code]?.includes(status)) {
            fail(
                `code ${code} does not map to status ${String(status)} in the actual taxonomy`
            )
        }
        if (status === 426) fail('426 is not a server behavior')
    }
    if (status >= 400 && !ALLOWED_ERROR_STATUSES.has(status)) {
        fail(`status ${String(status)} is not in the actual taxonomy`)
    }
    if (expect.headers !== undefined) {
        for (const issue of validateHeaderExpectations(expect.headers))
            fail(issue)
    }
    if (expect.schema !== undefined) {
        if (
            typeof expect.schema !== 'string' ||
            !schemaNames.has(expect.schema)
        ) {
            fail(`referenced schema '${String(expect.schema)}' does not exist`)
        }
    }
    if (expect.json !== undefined && !isRecord(expect.json)) {
        fail('expect.json must be an object subset')
    }
    if (expect.sse !== undefined) {
        if (!isRecord(expect.sse)) {
            fail('expect.sse must be an object')
        } else {
            for (const key of Object.keys(expect.sse)) {
                if (!['accept', 'timeoutMs', 'messageSchema'].includes(key)) {
                    fail(`expect.sse has unknown field '${key}'`)
                }
            }
            if (
                !Array.isArray(expect.sse.accept) ||
                expect.sse.accept.length === 0
            ) {
                fail('expect.sse.accept must be a non-empty array')
            } else {
                const unique = new Set(expect.sse.accept)
                if (unique.size !== expect.sse.accept.length) {
                    fail('expect.sse.accept must not contain duplicates')
                }
                for (const kind of expect.sse.accept) {
                    if (
                        typeof kind !== 'string' ||
                        !SSE_KINDS.includes(kind as any)
                    ) {
                        fail(`invalid SSE accept kind '${String(kind)}'`)
                    }
                }
            }
            if (
                expect.sse.timeoutMs !== undefined &&
                (typeof expect.sse.timeoutMs !== 'number' ||
                    !Number.isFinite(expect.sse.timeoutMs) ||
                    expect.sse.timeoutMs < 1 ||
                    expect.sse.timeoutMs > 30_000)
            ) {
                fail('expect.sse.timeoutMs must be a number in 1..30000')
            }
            if (
                expect.sse.messageSchema !== undefined &&
                (typeof expect.sse.messageSchema !== 'string' ||
                    !schemaNames.has(expect.sse.messageSchema))
            ) {
                fail(
                    `referenced SSE messageSchema '${String(expect.sse.messageSchema)}' does not exist`
                )
            }
            if (status !== 200) fail('expect.sse requires expect.status 200')
            const acceptHeader = isRecord(request.headers)
                ? request.headers.accept
                : undefined
            if (
                typeof acceptHeader !== 'string' ||
                !acceptHeader.includes('text/event-stream')
            ) {
                fail('SSE vector must send Accept: text/event-stream')
            }
        }
    }

    const placeholders = collectPlaceholders(data)
    for (const placeholder of placeholders) {
        if (placeholder === '<malformed>') {
            fail('malformed placeholder syntax')
        } else if (!ALLOWED_PLACEHOLDERS.includes(placeholder as any)) {
            fail(`unknown placeholder {{${placeholder}}}`)
        }
    }
    for (const [variant, placeholder] of Object.entries(
        TOKEN_VARIANT_PLACEHOLDERS
    )) {
        const usesPlaceholder = placeholders.includes(placeholder)
        if (usesPlaceholder && data.requiresTokenVariant !== variant) {
            fail(
                `{{${placeholder}}} requires requiresTokenVariant: "${variant}"`
            )
        }
        if (data.requiresTokenVariant === variant && !usesPlaceholder) {
            fail(
                `requiresTokenVariant ${variant} must be used in the vector request`
            )
        }
    }
    return errors
}

/** Offline structural validation: shape, OpenAPI match, taxonomy, coverage, placeholders. */
export function validateVectorsOffline(
    vectors: readonly LoadedVector[],
    openApi: JsonObject,
    schemaNames: ReadonlySet<string>
): string[] {
    const errors: string[] = []
    if (!isRecord(openApi) || openApi.openapi !== '3.1.0') {
        errors.push(
            'protocol/openapi/runtime-v1.json: expected OpenAPI 3.1.0 document'
        )
    }
    for (const [procedure, info] of Object.entries(PROCEDURES)) {
        const operation =
            openApi.paths?.[info.path]?.[info.method.toLowerCase()]
        if (!isRecord(operation)) {
            errors.push(
                `OpenAPI: missing ${info.method} ${info.path} for ${procedure}`
            )
        } else if (operation.operationId !== procedure) {
            errors.push(
                `OpenAPI: ${info.method} ${info.path} operationId is '${String(operation.operationId)}', expected '${procedure}'`
            )
        }
    }

    const names = new Set<string>()
    const seenProcedures = new Set<string>()
    const seenCategories = new Set<string>()
    for (const vector of vectors) {
        errors.push(
            ...validateOneVector(vector.file, vector.data, openApi, schemaNames)
        )
        if (isRecord(vector.data)) {
            if (typeof vector.data.name === 'string') {
                if (names.has(vector.data.name)) {
                    errors.push(
                        `${vector.file}: duplicate vector name '${vector.data.name}'`
                    )
                }
                names.add(vector.data.name)
            }
            if (typeof vector.data.procedure === 'string') {
                seenProcedures.add(vector.data.procedure)
            }
            if (typeof vector.data.category === 'string') {
                seenCategories.add(vector.data.category)
            }
        }
    }
    for (const procedure of Object.keys(PROCEDURES)) {
        if (!seenProcedures.has(procedure)) {
            errors.push(`coverage: no vector covers procedure '${procedure}'`)
        }
    }
    for (const category of CATEGORIES) {
        if (!seenCategories.has(category)) {
            errors.push(`coverage: no vector covers category '${category}'`)
        }
    }
    return errors
}

export function loadVectors(vectorsDir: string): LoadedVector[] {
    const files = readdirSync(vectorsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => entry.name)
        .sort((left, right) => left.localeCompare(right))
    return files.map((file) => ({
        file,
        data: JSON.parse(
            readFileSync(join(vectorsDir, file), 'utf8')
        ) as unknown,
    }))
}

export function loadProtocolArtifacts(root = ROOT): {
    openApi: JsonObject
    schemaFiles: Map<string, JsonObject>
} {
    const openApiPath = join(root, 'protocol/openapi/runtime-v1.json')
    const schemaDir = join(root, 'protocol/schema')
    if (!existsSync(openApiPath)) {
        throw new Error(`Missing generated OpenAPI document at ${openApiPath}`)
    }
    if (!existsSync(schemaDir)) {
        throw new Error(`Missing generated schema bundle at ${schemaDir}`)
    }
    const openApi = JSON.parse(readFileSync(openApiPath, 'utf8')) as JsonObject
    const schemaFiles = new Map<string, JsonObject>()
    const schemaFileNames = readdirSync(schemaDir)
        .filter((name) => name.endsWith('.json'))
        .sort((left, right) => left.localeCompare(right))
    for (const name of schemaFileNames) {
        schemaFiles.set(
            name,
            JSON.parse(
                readFileSync(join(schemaDir, name), 'utf8')
            ) as JsonObject
        )
    }
    return { openApi, schemaFiles }
}

type PreparedRequest = {
    socketPath: string
    method: string
    path: string
    headers: Record<string, string>
    body?: string
    headersOnly: boolean
}

type RawResult = {
    status: number
    headers: Record<string, string | string[] | undefined>
    body: string
    error?: string
}

function substituteText(text: string, vars: Record<string, string>): string {
    return text.replace(/\{\{([^{}]+)\}\}/g, (_match, key: string) => {
        const value = vars[key]
        if (value === undefined)
            throw new Error(`Unresolved placeholder {{${key}}}`)
        return value
    })
}

function substituteJson(value: unknown, vars: Record<string, string>): unknown {
    if (typeof value === 'string') return substituteText(value, vars)
    if (Array.isArray(value))
        return value.map((item) => substituteJson(item, vars))
    if (isRecord(value)) {
        const out: Record<string, unknown> = {}
        for (const [key, child] of Object.entries(value)) {
            out[key] = substituteJson(child, vars)
        }
        return out
    }
    return value
}

function prepareRequest(
    data: JsonObject,
    vars: Record<string, string>,
    socketPath: string
): PreparedRequest {
    const request = data.request as JsonObject
    const method = String(request.method)
    let path = substituteText(String(request.path), vars)
    if (isRecord(request.query)) {
        const params = new URLSearchParams()
        for (const [key, value] of Object.entries(request.query)) {
            params.append(
                substituteText(key, vars),
                substituteText(String(value), vars)
            )
        }
        const query = params.toString()
        if (query !== '') path += `?${query}`
    }
    const headers: Record<string, string> = {}
    if (isRecord(request.headers)) {
        for (const [key, value] of Object.entries(request.headers)) {
            headers[key] = substituteText(String(value), vars)
        }
    }
    let body: string | undefined
    if (request.body !== undefined) {
        if (typeof request.body === 'string') {
            body = substituteText(request.body, vars)
        } else {
            body = JSON.stringify(substituteJson(request.body, vars))
            if (
                !Object.keys(headers).some(
                    (key) => key.toLowerCase() === 'content-type'
                )
            ) {
                headers['content-type'] = 'application/json'
            }
        }
    }
    return {
        socketPath,
        method,
        path,
        headers,
        body,
        headersOnly: request.headersOnly === true,
    }
}

function requestUnary(
    prepared: PreparedRequest,
    timeoutMs: number
): Promise<RawResult> {
    return new Promise((resolvePromise) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        let status = 0
        let responseHeaders: Record<string, string | string[] | undefined> = {}
        const chunks: Buffer[] = []
        let request: ReturnType<typeof httpRequest> | undefined

        const finish = (result: RawResult) => {
            if (settled) return
            settled = true
            if (timer !== undefined) clearTimeout(timer)
            request?.destroy()
            resolvePromise(result)
        }

        timer = setTimeout(() => {
            finish({
                status: 0,
                headers: {},
                body: '',
                error: `timeout after ${String(timeoutMs)}ms`,
            })
        }, timeoutMs)

        try {
            request = httpRequest(
                {
                    socketPath: prepared.socketPath,
                    method: prepared.method,
                    path: prepared.path,
                    headers: prepared.headers,
                },
                (response) => {
                    status = response.statusCode ?? 0
                    responseHeaders = response.headers
                    response.on('data', (chunk: Buffer) => {
                        chunks.push(chunk)
                    })
                    response.on('end', () => {
                        finish({
                            status,
                            headers: responseHeaders,
                            body: Buffer.concat(chunks).toString('utf8'),
                        })
                    })
                    response.on('error', (error: Error) => {
                        finish({
                            status,
                            headers: responseHeaders,
                            body: '',
                            error: error.message,
                        })
                    })
                }
            )
        } catch (error) {
            finish({
                status: 0,
                headers: {},
                body: '',
                error: error instanceof Error ? error.message : String(error),
            })
            return
        }

        if (request === undefined) return
        request.on('error', (error: Error) => {
            finish({
                status: status || 0,
                headers: responseHeaders,
                body: '',
                error: error.message,
            })
        })

        if (prepared.headersOnly) {
            request.flushHeaders()
        } else if (prepared.body !== undefined) {
            request.end(prepared.body)
        } else {
            request.end()
        }
    })
}

function sseFrameKind(frame: SseFrame): string {
    if (frame.kind === 'comment') return 'comment'
    if (
        frame.event === 'message' ||
        frame.event === 'close' ||
        frame.event === 'error'
    ) {
        return frame.event
    }
    return `unsupported:${frame.event}`
}

function requestSse(
    prepared: PreparedRequest,
    sseExpect: JsonObject,
    schemaFiles: Map<string, JsonObject>,
    defaultTimeoutMs: number
): Promise<RawResult> {
    return new Promise((resolvePromise) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        let status = 0
        let responseHeaders: Record<string, string | string[] | undefined> = {}
        let request: ReturnType<typeof httpRequest> | undefined
        const accepted = new Set<string>(sseExpect.accept as string[])
        const timeoutMs =
            typeof sseExpect.timeoutMs === 'number'
                ? sseExpect.timeoutMs
                : defaultTimeoutMs
        const parser = new SseParser()
        const decoder = new StringDecoder('utf8')
        let bodyForFailure = ''
        let framesSeen = 0

        const finish = (result: RawResult) => {
            if (settled) return
            settled = true
            if (timer !== undefined) clearTimeout(timer)
            request?.destroy()
            resolvePromise(result)
        }

        timer = setTimeout(() => {
            finish({
                status,
                headers: responseHeaders,
                body: bodyForFailure,
                error: `timeout after ${String(timeoutMs)}ms waiting for accepted SSE frame (saw ${String(framesSeen)})`,
            })
        }, timeoutMs)

        const handleFrames = (frames: readonly SseFrame[]): boolean => {
            for (const frame of frames) {
                framesSeen += 1
                const kind = sseFrameKind(frame)
                if (!(SSE_KINDS as readonly string[]).includes(kind)) {
                    finish({
                        status,
                        headers: responseHeaders,
                        body: bodyForFailure,
                        error: `invalid SSE event '${kind}'`,
                    })
                    return false
                }
                if (!accepted.has(kind)) {
                    finish({
                        status,
                        headers: responseHeaders,
                        body: bodyForFailure,
                        error: `SSE frame kind '${kind}' is not accepted (${[...accepted].join(', ')})`,
                    })
                    return false
                }
                if (frame.kind === 'event' && frame.event === 'message') {
                    const schemaName =
                        typeof sseExpect.messageSchema === 'string'
                            ? sseExpect.messageSchema
                            : undefined
                    if (schemaName !== undefined) {
                        let parsed: unknown
                        try {
                            parsed = JSON.parse(frame.data)
                        } catch {
                            finish({
                                status,
                                headers: responseHeaders,
                                body: frame.data.slice(0, 200),
                                error: 'SSE message frame data is not valid JSON',
                            })
                            return false
                        }
                        const schema = schemaFiles.get(schemaName)
                        if (schema === undefined) {
                            finish({
                                status,
                                headers: responseHeaders,
                                body: '',
                                error: `missing schema ${schemaName}`,
                            })
                            return false
                        }
                        const issues = validateJsonSchema(parsed, schema)
                        if (issues.length > 0) {
                            finish({
                                status,
                                headers: responseHeaders,
                                body: frame.data.slice(0, 200),
                                error: `SSE message data failed schema: ${issues[0] ?? 'invalid'}`,
                            })
                            return false
                        }
                    }
                }
                finish({
                    status,
                    headers: responseHeaders,
                    body: '',
                })
                return false
            }
            return true
        }

        try {
            request = httpRequest(
                {
                    socketPath: prepared.socketPath,
                    method: prepared.method,
                    path: prepared.path,
                    headers: prepared.headers,
                },
                (response) => {
                    status = response.statusCode ?? 0
                    responseHeaders = response.headers
                    const contentType = response.headers['content-type']
                    const contentTypeText = Array.isArray(contentType)
                        ? contentType.join(', ')
                        : (contentType ?? '')
                    if (
                        status !== 200 ||
                        !contentTypeText.startsWith('text/event-stream')
                    ) {
                        response.on('data', (chunk: Buffer) => {
                            if (bodyForFailure.length < 4096) {
                                bodyForFailure += chunk.toString('utf8')
                            }
                        })
                        response.on('end', () => {
                            finish({
                                status,
                                headers: responseHeaders,
                                body: bodyForFailure,
                            })
                        })
                        response.on('error', (error: Error) => {
                            finish({
                                status,
                                headers: responseHeaders,
                                body: bodyForFailure,
                                error: error.message,
                            })
                        })
                        return
                    }
                    response.on('data', (chunk: Buffer) => {
                        const text = decoder.write(chunk)
                        const frames = parser.push(text)
                        if (frames.length > 0) handleFrames(frames)
                    })
                    response.on('end', () => {
                        if (settled) return
                        const tail = parser.end()
                        if (tail.length > 0) {
                            handleFrames(tail)
                            if (settled) return
                        }
                        finish({
                            status,
                            headers: responseHeaders,
                            body: bodyForFailure,
                            error: `SSE stream ended before an accepted frame (saw ${String(framesSeen)})`,
                        })
                    })
                    response.on('error', (error: Error) => {
                        finish({
                            status,
                            headers: responseHeaders,
                            body: bodyForFailure,
                            error: error.message,
                        })
                    })
                }
            )
        } catch (error) {
            finish({
                status: 0,
                headers: {},
                body: '',
                error: error instanceof Error ? error.message : String(error),
            })
            return
        }

        if (request === undefined) return
        request.on('error', (error: Error) => {
            finish({
                status,
                headers: responseHeaders,
                body: bodyForFailure,
                error: error.message,
            })
        })
        request.end()
    })
}

function headerValue(
    headers: Record<string, string | string[] | undefined>,
    name: string
): string | undefined {
    const found = headers[name.toLowerCase()]
    if (Array.isArray(found)) return found.join(', ')
    return found
}

function redact(
    text: string,
    secrets: readonly (string | undefined)[]
): string {
    let out = text
    for (const secret of secrets) {
        if (secret !== undefined && secret.length > 0) {
            out = out.split(secret).join('[REDACTED]')
        }
    }
    return out
}

type RealContext = {
    socketPath: string
    token: string
    tokenNoLogs?: string
    tokenNoNewScopes?: string
    skipVectors?: ReadonlySet<string>
    schemaFiles: Map<string, JsonObject>
}

type VectorOutcome =
    | { kind: 'pass' }
    | { kind: 'skip'; reason: string }
    | { kind: 'fail'; reason: string }

async function runVectorReal(
    loaded: LoadedVector,
    context: RealContext
): Promise<VectorOutcome> {
    const data = loaded.data as JsonObject
    if (
        typeof data.name === 'string' &&
        context.skipVectors?.has(data.name) === true
    ) {
        return { kind: 'skip', reason: 'skipped by --skip-vector' }
    }
    if (data.requiresTokenVariant === 'tokenNoLogs' && !context.tokenNoLogs) {
        return { kind: 'skip', reason: 'requires --token-no-logs' }
    }
    if (
        data.requiresTokenVariant === 'tokenNoNewScopes' &&
        !context.tokenNoNewScopes
    ) {
        return { kind: 'skip', reason: 'requires --token-no-new-scopes' }
    }
    const vars: Record<string, string> = { token: context.token }
    if (context.tokenNoLogs !== undefined)
        vars.tokenNoLogs = context.tokenNoLogs
    if (context.tokenNoNewScopes !== undefined)
        vars.tokenNoNewScopes = context.tokenNoNewScopes
    const expect = data.expect as JsonObject
    const timeoutMs =
        isRecord(expect.sse) && typeof expect.sse.timeoutMs === 'number'
            ? expect.sse.timeoutMs
            : 3000

    let prepared: PreparedRequest
    try {
        prepared = prepareRequest(data, vars, context.socketPath)
    } catch (error) {
        return {
            kind: 'fail',
            reason: error instanceof Error ? error.message : String(error),
        }
    }

    const result = isRecord(expect.sse)
        ? await requestSse(prepared, expect.sse, context.schemaFiles, timeoutMs)
        : await requestUnary(prepared, timeoutMs)

    const secrets = [
        context.token,
        context.tokenNoLogs,
        context.tokenNoNewScopes,
    ]
    const fail = (reason: string): VectorOutcome => ({
        kind: 'fail',
        reason: redact(reason, secrets),
    })

    if (result.error !== undefined && result.status === 0)
        return fail(result.error)
    if (result.status !== expect.status) {
        const snippet =
            result.body.length > 0
                ? ` body=${JSON.stringify(result.body.slice(0, 160))}`
                : ''
        return fail(
            `expected status ${String(expect.status)}, got ${String(result.status)}${snippet}`
        )
    }
    if (isRecord(expect.headers)) {
        for (const [name, matcher] of Object.entries(expect.headers)) {
            const error = headerMatcherError(
                headerValue(result.headers, name),
                matcher
            )
            if (error !== null)
                return fail(`response header '${name}': ${error}`)
        }
    }
    if (isRecord(expect.sse)) {
        if (result.error !== undefined) return fail(result.error)
        return { kind: 'pass' }
    }
    if (result.error !== undefined) return fail(result.error)

    if (expect.schema !== undefined || expect.json !== undefined) {
        let parsed: unknown
        try {
            parsed = JSON.parse(result.body)
        } catch {
            return fail(
                `response body is not valid JSON: ${JSON.stringify(result.body.slice(0, 160))}`
            )
        }
        if (typeof expect.schema === 'string') {
            const schema = context.schemaFiles.get(expect.schema)
            if (schema === undefined)
                return fail(`missing schema ${expect.schema}`)
            const issues = validateJsonSchema(parsed, schema)
            if (issues.length > 0) {
                return fail(
                    `response failed schema ${expect.schema}: ${issues[0] ?? 'invalid'}`
                )
            }
        }
        if (isRecord(expect.json)) {
            const error = matchJsonSubset(parsed, expect.json)
            if (error !== null) return fail(`response JSON mismatch: ${error}`)
        }
    }
    return { kind: 'pass' }
}

type CliOptions = {
    vectorsDir: string
    socketPath?: string
    token?: string
    tokenNoLogs?: string
    tokenNoNewScopes?: string
    skipVectors: Set<string>
    offline: boolean
    help: boolean
}

function parseArgs(
    argv: readonly string[],
    env: Record<string, string | undefined>
): CliOptions {
    const options: CliOptions = {
        vectorsDir: join(ROOT, 'protocol/vectors'),
        skipVectors: new Set(),
        offline: false,
        help: false,
    }
    const takeValue = (
        flag: string,
        index: number
    ): { value: string; next: number } => {
        const arg = argv[index + 1]
        if (arg === undefined) throw new Error(`${flag} requires a value`)
        return { value: arg, next: index + 1 }
    }
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index] ?? ''
        if (arg === '--help' || arg === '-h') {
            options.help = true
        } else if (arg === '--offline') {
            options.offline = true
        } else if (arg === '--vectors') {
            const { value, next } = takeValue(arg, index)
            options.vectorsDir = resolve(process.cwd(), value)
            index = next
        } else if (arg.startsWith('--vectors=')) {
            options.vectorsDir = resolve(
                process.cwd(),
                arg.slice('--vectors='.length)
            )
        } else if (arg === '--socket') {
            const { value, next } = takeValue(arg, index)
            options.socketPath = value
            index = next
        } else if (arg.startsWith('--socket=')) {
            options.socketPath = arg.slice('--socket='.length)
        } else if (arg === '--token') {
            const { value, next } = takeValue(arg, index)
            options.token = value
            index = next
        } else if (arg.startsWith('--token=')) {
            options.token = arg.slice('--token='.length)
        } else if (arg === '--token-no-logs') {
            const { value, next } = takeValue(arg, index)
            options.tokenNoLogs = value
            index = next
        } else if (arg.startsWith('--token-no-logs=')) {
            options.tokenNoLogs = arg.slice('--token-no-logs='.length)
        } else if (arg === '--token-no-new-scopes') {
            const { value, next } = takeValue(arg, index)
            options.tokenNoNewScopes = value
            index = next
        } else if (arg.startsWith('--token-no-new-scopes=')) {
            options.tokenNoNewScopes = arg.slice(
                '--token-no-new-scopes='.length
            )
        } else if (arg === '--skip-vector') {
            const { value, next } = takeValue(arg, index)
            options.skipVectors.add(value)
            index = next
        } else if (arg.startsWith('--skip-vector=')) {
            options.skipVectors.add(arg.slice('--skip-vector='.length))
        } else {
            throw new Error(`Unknown argument '${arg}'`)
        }
    }
    if (
        options.token === undefined &&
        env.DEPLOYER_RUNTIME_TOKEN !== undefined
    ) {
        options.token = env.DEPLOYER_RUNTIME_TOKEN
    }
    return options
}

const USAGE = `Usage: runtime-conformance.ts [options]

  --offline             Structural validation only (default when no --socket)
  --vectors <dir>       Vector directory (default: protocol/vectors)
  --socket <path>       Runtime Unix socket for real mode
  --token <token>       Valid workload token (fallback: DEPLOYER_RUNTIME_TOKEN)
  --token-no-logs <tok> Valid workload token without logs.read (enables that vector)
  --token-no-new-scopes <tok> Valid workload token without config.read/flags.read/jobs.read
  --skip-vector <name>  Skip one vector by name (repeatable; e.g. owner-backed happy paths)
  -h, --help            Show this help

Real mode sends each vector over the Unix socket, never prints tokens, and
skips token-variant vectors with an explicit SKIP when their token is absent.`

function offlineMain(options: CliOptions): number {
    const vectors = loadVectors(options.vectorsDir)
    const { openApi, schemaFiles } = loadProtocolArtifacts()
    const errors = validateVectorsOffline(
        vectors,
        openApi,
        new Set(schemaFiles.keys())
    )
    if (errors.length > 0) {
        for (const error of errors) console.error(`FAIL: ${error}`)
        console.error(`FAIL offline: ${String(errors.length)} error(s)`)
        return 1
    }
    console.log(
        `PASS offline: ${String(vectors.length)} vectors, ${String(Object.keys(PROCEDURES).length)} procedures, ${String(schemaFiles.size)} schemas`
    )
    return 0
}

async function realMain(options: CliOptions): Promise<number> {
    if (options.socketPath === undefined) {
        console.error('FAIL: real mode requires --socket')
        return 1
    }
    if (options.token === undefined || options.token === '') {
        console.error(
            'FAIL: real mode requires --token or DEPLOYER_RUNTIME_TOKEN'
        )
        return 1
    }
    if (!existsSync(options.socketPath)) {
        console.error(`FAIL: socket not found: ${options.socketPath}`)
        return 1
    }
    const vectors = loadVectors(options.vectorsDir)
    const { schemaFiles } = loadProtocolArtifacts()
    const context: RealContext = {
        socketPath: options.socketPath,
        token: options.token,
        tokenNoLogs: options.tokenNoLogs,
        tokenNoNewScopes: options.tokenNoNewScopes,
        skipVectors: options.skipVectors,
        schemaFiles,
    }
    let passed = 0
    let skipped = 0
    let failed = 0
    for (const vector of vectors) {
        const name =
            isRecord(vector.data) && typeof vector.data.name === 'string'
                ? vector.data.name
                : vector.file
        const outcome = await runVectorReal(vector, context)
        if (outcome.kind === 'pass') {
            passed += 1
            console.log(`PASS ${name}`)
        } else if (outcome.kind === 'skip') {
            skipped += 1
            console.log(`SKIP ${name}: ${outcome.reason}`)
        } else {
            failed += 1
            console.error(`FAIL ${name}: ${outcome.reason}`)
        }
    }
    if (failed > 0) {
        console.error(
            `FAIL real: ${String(passed)} passed, ${String(skipped)} skipped, ${String(failed)} failed`
        )
        return 1
    }
    console.log(
        `PASS real: ${String(passed)} passed, ${String(skipped)} skipped`
    )
    return 0
}

async function main(argv: readonly string[]): Promise<number> {
    let options: CliOptions
    try {
        options = parseArgs(argv, process.env)
    } catch (error) {
        console.error(
            `FAIL: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`
        )
        return 1
    }
    if (options.help) {
        console.log(USAGE)
        return 0
    }
    if (options.offline || options.socketPath === undefined) {
        return offlineMain(options)
    }
    return realMain(options)
}

const invokedDirectly =
    (import.meta as { main?: boolean }).main === true ||
    (process.argv[1] !== undefined &&
        resolve(process.argv[1]) === fileURLToPath(import.meta.url))

if (invokedDirectly) {
    main(process.argv.slice(2)).then(
        (code) => {
            process.exitCode = code
        },
        (error: unknown) => {
            console.error(
                `runtime-conformance failed: ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
            process.exitCode = 1
        }
    )
}
