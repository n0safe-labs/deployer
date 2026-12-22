import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

/**
 * Generate the Runtime SDK API reference from the protocol OpenAPI document.
 *
 * `--check` compares the committed `API.md` instead of writing it; drift exits
 * 1 with a clear message. The source document is produced by the protocol
 * package from the runtime contract, so the SDK reference cannot invent paths.
 */
const openapiPath = fileURLToPath(
    new URL('../../../protocol/openapi.json', import.meta.url)
)
const outputPath = fileURLToPath(new URL('../API.md', import.meta.url))

export class ProtocolOpenApiUnavailableError extends Error {
    readonly code = 'PROTOCOL_OPENAPI_UNAVAILABLE'

    constructor(path: string, cause?: unknown) {
        super(
            `PROTOCOL_OPENAPI_UNAVAILABLE: cannot read "${path}"${
                cause instanceof Error ? `: ${cause.message}` : ''
            }. Generate the protocol OpenAPI document before running docs:api.`
        )
        this.name = 'ProtocolOpenApiUnavailableError'
    }
}

type JsonRecord = Record<string, unknown>

const HTTP_METHODS = [
    'get',
    'put',
    'post',
    'delete',
    'patch',
    'head',
    'options',
    'trace',
] as const

const CANONICAL_ERRORS = [
    ['INVALID_ARGUMENT', 400],
    ['UNAUTHENTICATED', 401],
    ['PERMISSION_DENIED', 403],
    ['NOT_FOUND', 404],
    ['CONFLICT', 409],
    ['FAILED_PRECONDITION', 412],
    ['RESOURCE_EXHAUSTED', 429],
    ['UNAVAILABLE', 503],
    ['DEADLINE_EXCEEDED', 504],
    ['INTERNAL', 500],
    ['ABORTED', 408],
] as const

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function refName(ref: string): string {
    return ref.split('/').pop() ?? ref
}

function schemaSummary(schema: unknown, depth = 0): string {
    if (!isRecord(schema)) return 'unknown'
    if (typeof schema.$ref === 'string') return `\`${refName(schema.$ref)}\``
    if (schema.const !== undefined)
        return `const ${JSON.stringify(schema.const)}`
    if (Array.isArray(schema.enum)) {
        return `enum(${schema.enum.map((value) => JSON.stringify(value)).join(', ')})`
    }
    if (Array.isArray(schema.type)) {
        return schema.type
            .map((entry) =>
                schemaSummary({ ...schema, type: entry }, depth + 1)
            )
            .join(' | ')
    }
    const type = typeof schema.type === 'string' ? schema.type : undefined
    if (Array.isArray(schema.anyOf)) {
        return schema.anyOf
            .map((item) => schemaSummary(item, depth + 1))
            .join(' | ')
    }
    if (Array.isArray(schema.oneOf)) {
        return schema.oneOf
            .map((item) => schemaSummary(item, depth + 1))
            .join(' | ')
    }
    if (type === 'array') {
        return `array<${schemaSummary(schema.items, depth + 1)}>`
    }
    if (type === 'object' || isRecord(schema.properties)) {
        const properties = isRecord(schema.properties) ? schema.properties : {}
        const required = new Set(
            Array.isArray(schema.required)
                ? schema.required.filter(
                      (name): name is string => typeof name === 'string'
                  )
                : []
        )
        const names = Object.keys(properties).sort()
        if (names.length === 0) {
            return schema.additionalProperties === false ? 'object{}' : 'object'
        }
        if (depth >= 1) {
            return `{ ${names
                .map(
                    (name) =>
                        `${name}${required.has(name) ? '' : '?'}: ${schemaSummary(properties[name], depth + 1)}`
                )
                .join('; ')} }`
        }
        return `object { ${names
            .map(
                (name) =>
                    `${name}${required.has(name) ? '' : '?'}: ${schemaSummary(properties[name], depth + 1)}`
            )
            .join('; ')} }`
    }
    return type ?? 'unknown'
}

type RefResolver = (value: unknown) => JsonRecord

function makeResolver(document: JsonRecord): RefResolver {
    const resolve = (value: unknown, depth = 0): JsonRecord => {
        if (!isRecord(value)) return {}
        if (typeof value.$ref === 'string' && depth < 4) {
            const parts = value.$ref.replace(/^#\//u, '').split('/')
            let target: unknown = document
            for (const part of parts) {
                if (!isRecord(target)) return value
                target = target[part]
            }
            if (isRecord(target)) return resolve(target, depth + 1)
        }
        return value
    }
    return resolve
}

function renderParameters(
    operation: JsonRecord,
    resolve: RefResolver
): string[] {
    const parameters = Array.isArray(operation.parameters)
        ? operation.parameters.map(resolve)
        : []
    if (parameters.length === 0) return ['- Parameters: none']
    const lines = ['- Parameters:']
    for (const parameter of parameters) {
        const name = typeof parameter.name === 'string' ? parameter.name : '?'
        const location = typeof parameter.in === 'string' ? parameter.in : '?'
        const required = parameter.required === true ? 'required' : 'optional'
        lines.push(
            `  - \`${name}\` (${location}, ${required}): ${schemaSummary(parameter.schema)}`
        )
    }
    return lines
}

function renderRequest(operation: JsonRecord, resolve: RefResolver): string[] {
    if (!isRecord(operation.requestBody)) return ['- Request body: none']
    const requestBody = resolve(operation.requestBody)
    const content = isRecord(requestBody.content) ? requestBody.content : {}
    const lines = [
        `- Request body:${requestBody.required === true ? ' required' : ' optional'}`,
    ]
    for (const mediaType of Object.keys(content).sort()) {
        const media = isRecord(content[mediaType]) ? content[mediaType] : {}
        lines.push(`  - \`${mediaType}\`: ${schemaSummary(media.schema)}`)
    }
    return lines
}

function renderResponses(
    operation: JsonRecord,
    resolve: RefResolver
): string[] {
    if (!isRecord(operation.responses)) return ['- Responses: none']
    const lines = ['- Responses:']
    for (const status of Object.keys(operation.responses).sort()) {
        const response = resolve(operation.responses[status])
        const description =
            typeof response.description === 'string'
                ? ` — ${response.description}`
                : ''
        const content = isRecord(response.content) ? response.content : {}
        const media = Object.keys(content).sort()
        if (media.length === 0) {
            lines.push(`  - \`${status}\`${description}`)
            continue
        }
        for (const mediaType of media) {
            const body = isRecord(content[mediaType]) ? content[mediaType] : {}
            lines.push(
                `  - \`${status}\` \`${mediaType}\`${description}: ${schemaSummary(body.schema)}`
            )
        }
    }
    return lines
}

function renderDocument(document: JsonRecord): string {
    const info = isRecord(document.info) ? document.info : {}
    const title =
        typeof info.title === 'string' ? info.title : 'Deployer Runtime API'
    const version = typeof info.version === 'string' ? info.version : '1'
    const paths = isRecord(document.paths) ? document.paths : {}
    const resolve = makeResolver(document)
    const lines: string[] = [
        '# `@deployer/runtime-sdk` API reference',
        '',
        '> Generated from `protocol/openapi.json` by `packages/runtime-sdk/scripts/generate-api-reference.ts`.',
        '> Do not edit by hand: run `bun run docs:api` in `packages/runtime-sdk`.',
        '',
        `OpenAPI document: **${title}** (version \`${version}\`).`,
        '',
        '## Protocol v1 transport contract',
        '',
        '- Prefix: `/api`; the OpenAPI paths below already include it.',
        '- Authentication: every procedure requires `Authorization: Bearer <workload token>`; `meta.info` authenticates too and is the only pre-negotiation call.',
        '- Request header: `x-deployer-runtime-version: 1` on every request (missing/unsupported -> HTTP 426 `FAILED_PRECONDITION` with `x-deployer-runtime-version-min`/`-max`).',
        '- Optional headers: `x-deployer-timeout-ms` (per-call deadline), `Idempotency-Key` (mutations), `x-deployer-subject-id` (flag evaluation/subject context), `traceparent` (W3C trace propagation), `Last-Event-ID` (SSE resume; `after` query wins).',
        '- Response headers: `x-deployer-runtime-version`, `x-request-id`.',
        '- Error envelope: `{ code, message, requestId?, reason?, retryable?, retryAfterMs?, minVersion?, maxVersion?, actualVersion?, details?, data? }`; tokens are redacted recursively.',
        '- Feature gating: `meta.info` advertises `{ protocolVersion, minProtocolVersion, maxProtocolVersion, features }`; `meta.*` (including `meta.deployment`) -> `identity`, `discovery.*` (including `discovery.wait`) -> `discovery`, `config.*` -> `config`, `flags.*` -> `flags`, `logs.*` -> `logs`, `metrics.*` -> `metrics`, `usage.*` -> `usage`, `health.*` -> `health`, `storage.*` -> `storage`, `databases.*` -> `database`, `secrets.*` -> `secrets`, `processes.*` -> `processes`, `jobs.*` -> `jobs`, `schedules.*` -> `schedules`, `events.*` -> `events`, `auth.peerAssertion`/`auth.peerVerify` -> `auth`, `accessLog.query` -> `access_log`. An unsupported feature is a 412 `FAILED_PRECONDITION` with `details.feature` (or a client-side `RuntimeProtocolError` with reason `feature-unsupported`).',
        '- SSE framing: `text/event-stream`, frames `event: message`, `id: <opaque cursor>`, `data: <JSON>`; `: comment` heartbeats; `event: close` and `event: error`; 45 000 ms silence timeout.',
        '',
        '### Canonical error codes',
        '',
        '| Code | HTTP status |',
        '| --- | --- |',
        ...CANONICAL_ERRORS.map(
            ([code, status]) => `| \`${code}\` | ${String(status)} |`
        ),
        '',
        '## Endpoints',
        '',
    ]

    let endpointCount = 0
    for (const path of Object.keys(paths).sort()) {
        const pathItem = paths[path]
        if (!isRecord(pathItem)) continue
        for (const method of HTTP_METHODS) {
            const operation = pathItem[method]
            if (!isRecord(operation)) continue
            endpointCount += 1
            lines.push(`### \`${method.toUpperCase()} ${path}\``, '')
            if (typeof operation.operationId === 'string') {
                lines.push(`- Operation ID: \`${operation.operationId}\``)
            }
            if (typeof operation.summary === 'string') {
                lines.push(`- Summary: ${operation.summary}`)
            }
            if (typeof operation.description === 'string') {
                lines.push(
                    `- Description: ${operation.description.replace(/\s+/gu, ' ').trim()}`
                )
            }
            lines.push(
                '- Auth: Bearer workload token',
                '- Version header: `x-deployer-runtime-version: 1` required',
                ...renderParameters(operation, resolve),
                ...renderRequest(operation, resolve),
                ...renderResponses(operation, resolve),
                ''
            )
        }
    }
    if (endpointCount === 0) {
        lines.push('_No endpoints found in the OpenAPI document._', '')
    }

    const components = isRecord(document.components) ? document.components : {}
    const schemas = isRecord(components.schemas) ? components.schemas : {}
    lines.push('## Schemas', '')
    const schemaNames = Object.keys(schemas).sort()
    if (schemaNames.length === 0) {
        lines.push('_No component schemas in the OpenAPI document._', '')
    }
    for (const name of schemaNames) {
        const schema = schemas[name]
        lines.push(`### \`${name}\``, '')
        lines.push(`- Shape: ${schemaSummary(schema)}`)
        if (isRecord(schema) && typeof schema.description === 'string') {
            lines.push(
                `- Description: ${schema.description.replace(/\s+/gu, ' ').trim()}`
            )
        }
        lines.push('')
    }

    return `${lines
        .join('\n')
        .replace(/[ \t]+$/gmu, '')
        .trimEnd()}\n`
}

async function main(): Promise<void> {
    const check = process.argv.includes('--check')
    let raw: string
    try {
        raw = await readFile(openapiPath, 'utf8')
    } catch (error) {
        throw new ProtocolOpenApiUnavailableError(openapiPath, error)
    }
    let document: unknown
    try {
        document = JSON.parse(raw) as unknown
    } catch (error) {
        throw new ProtocolOpenApiUnavailableError(
            openapiPath,
            new Error(
                `invalid JSON: ${error instanceof Error ? error.message : String(error)}`
            )
        )
    }
    if (!isRecord(document)) {
        throw new ProtocolOpenApiUnavailableError(
            openapiPath,
            new Error('the document must be a JSON object')
        )
    }
    const content = renderDocument(document)

    if (check) {
        let existing: string | undefined
        try {
            existing = await readFile(outputPath, 'utf8')
        } catch {
            existing = undefined
        }
        if (existing !== content) {
            process.stderr.write(
                `docs:api: ${outputPath} is out of date; run \`bun run docs:api\` in packages/runtime-sdk.\n`
            )
            process.exitCode = 1
        }
        return
    }

    await writeFile(outputPath, content, 'utf8')
    process.stdout.write(`Wrote ${outputPath}\n`)
}

main().catch((error: unknown) => {
    if (error instanceof ProtocolOpenApiUnavailableError) {
        process.stderr.write(`${error.message}\n`)
    } else {
        process.stderr.write(
            `docs:api: ${error instanceof Error ? error.message : String(error)}\n`
        )
    }
    process.exitCode = 1
})
