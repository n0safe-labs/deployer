/**
 * The standalone SDK generator.
 *
 * Input is a parsed OpenAPI 3.1 (or 3.2) document object. Output is two
 * TypeScript sources: `types.ts` (component schemas plus one request/response
 * type pair per operation) and `client.ts` (one typed method per operation,
 * backed by the shared transport helpers in `./http`, `./errors` and `./sse`).
 * The generated client needs no workspace-only contract package at runtime,
 * which closes the `@deployer/bff-contracts` caveat in the SDK README.
 *
 * Refusal policy (deterministic, never silent): an operation is refused —
 * named in the generated header manifest and, in strict mode, thrown —
 * when it has no usable 2xx response schema, when a root request/response/
 * event/parameter schema is typeless (`{}`) or a free-form bag
 * (`additionalProperties: true` with no properties), when a nested schema
 * declares `additionalProperties: true` with no properties, when a `$ref`
 * cannot be resolved under `#/components/schemas/`, when it uses a
 * structural keyword this generator does not model (`not`, `contains`,
 * `if`/`then`/`else`, `patternProperties`; tuple `prefixItems` is modelled),
 * or when its body is not `application/json`. Known properties beside an
 * `additionalProperties` value schema widen the extras to `unknown` via an
 * intersection, since no honest index signature survives mixed field types.
 * A nested
 * typeless schema and an empty `additionalProperties` schema are the one
 * sanctioned `unknown`: `z.record(z.string(), z.unknown())` and JSON-valued
 * fields have no narrower honest type. The word for the untyped escape
 * hatch is never emitted as a type.
 *
 * Naming: `operationId` is the namespace path (`releases.logStream` becomes
 * `client.releases.logStream`); the fallback for a missing `operationId`
 * derives `namespace.operation` from the method and path segments. Output
 * ordering (paths, methods, operations, components) is sorted, so two runs
 * over the same document are byte-identical. The header carries a stable
 * hash of the canonicalised document (keys sorted recursively).
 */

export type RefusedOperation = {
    /** Dotted operation name, or the fallback label when no id exists. */
    readonly operationId: string
    readonly method: string
    readonly path: string
    readonly reason: string
}

export type GeneratedSdk = {
    readonly typesSource: string
    readonly clientSource: string
    readonly refused: readonly RefusedOperation[]
    /** Operations that made it into the generated client. */
    readonly operationCount: number
}

export type GenerateSdkOptions = {
    /**
     * When false (default) the first collection pass throws, naming every
     * refused operation. When true the refused operations are returned in
     * `refused` and named in the generated header manifest.
     */
    readonly allowRefusals?: boolean
    /** Shown in the generated header, e.g. the `--from` path that was used. */
    readonly sourceLabel?: string
}

/** Thrown in strict mode. The message names every refused operation. */
export class SdkGenerationRefusalError extends Error {
    readonly refusals: readonly RefusedOperation[]

    constructor(refusals: readonly RefusedOperation[]) {
        super(
            `Refusing to generate an SDK for ${String(refusals.length)} operation(s):\n` +
                refusals
                    .map(
                        (refusal) =>
                            `- ${refusal.operationId} (${refusal.method} ${refusal.path}): ${refusal.reason}`
                    )
                    .join('\n')
        )
        this.name = 'SdkGenerationRefusalError'
        this.refusals = refusals
    }
}

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** Internal refusal signal; converted to a `RefusedOperation` per operation. */
class RefusalError extends Error {
    constructor(reason: string) {
        super(reason)
        this.name = 'RefusalError'
    }
}

const refuse = (reason: string): never => {
    throw new RefusalError(reason)
}

/**
 * Narrow a model field that is optional only because another operation shape
 * leaves it unset. Every emitting path knows the shape it is in, so a missing
 * name here is a generator bug: refuse loudly instead of writing `undefined`
 * into generated source.
 */
const requireName = (value: string | undefined, what: string): string =>
    value ?? refuse(`internal: generator model is missing its ${what}`)

/* ------------------------------------------------------------------ */
/* Deterministic hashing                                               */
/* ------------------------------------------------------------------ */

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalJson(item)).join(',')}]`
    }
    if (isRecord(value)) {
        const keys = Object.keys(value).sort()
        return `{${keys
            .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
            .join(',')}}`
    }
    // `JSON.stringify` is typed as returning `string`, but returns `undefined`
    // for values outside JSON (`undefined` itself, functions), so widen before
    // falling back to the JSON `null` literal.
    const text = JSON.stringify(value) as string | undefined
    return text ?? 'null'
}

function fnv1a64(text: string): string {
    let hash = 0xcbf29ce484222325n
    for (let index = 0; index < text.length; index += 1) {
        hash ^= BigInt(text.charCodeAt(index))
        hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn
    }
    return hash.toString(16).padStart(16, '0')
}

/** Stable content hash of an OpenAPI document object (key order agnostic). */
export function hashOpenApiDocument(doc: unknown): string {
    return fnv1a64(canonicalJson(doc))
}

/* ------------------------------------------------------------------ */
/* Naming                                                              */
/* ------------------------------------------------------------------ */

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/u

function pascalPart(part: string): string {
    if (part === '') return ''
    return part.charAt(0).toUpperCase() + part.slice(1)
}

/** `log-stream`/`logStream`/`__schema0` -> `LogStream`/`LogStream`/`Schema0`. */
function pascalCase(raw: string): string {
    const parts = raw.split(/[^A-Za-z0-9]+/u).filter((part) => part !== '')
    const joined = parts.map(pascalPart).join('')
    if (joined === '') return 'Schema'
    return /^[0-9]/u.test(joined) ? `T${joined}` : joined
}

function camelCase(raw: string): string {
    const parts = raw.split(/[^A-Za-z0-9]+/u).filter((part) => part !== '')
    const firstPart = parts[0]
    if (firstPart === undefined) return 'operation'
    const first = firstPart.charAt(0).toLowerCase() + firstPart.slice(1)
    return first + parts.slice(1).map(pascalPart).join('')
}

function asIdentifier(raw: string): string {
    if (IDENTIFIER.test(raw)) return raw
    const camel = camelCase(raw)
    return /^[0-9]/u.test(camel) ? `op${pascalPart(camel)}` : camel
}

function propertyName(name: string): string {
    return IDENTIFIER.test(name) ? name : JSON.stringify(name)
}

/** Claims `base`, suffixing `2`, `3`, … deterministically on collision. */
class NameRegistry {
    private readonly taken = new Set<string>()

    claim(base: string): string {
        if (!this.taken.has(base)) {
            this.taken.add(base)
            return base
        }
        for (let suffix = 2; ; suffix += 1) {
            const candidate = `${base}${String(suffix)}`
            if (!this.taken.has(candidate)) {
                this.taken.add(candidate)
                return candidate
            }
        }
    }
}

/* ------------------------------------------------------------------ */
/* Document model                                                      */
/* ------------------------------------------------------------------ */

const METHOD_ORDER = [
    'get',
    'put',
    'post',
    'delete',
    'patch',
    'options',
    'head',
    'trace',
] as const

type OperationSchemas = {
    readonly params: JsonRecord | undefined
    readonly query: JsonRecord | undefined
    readonly headers: JsonRecord | undefined
    readonly body: JsonRecord | undefined
    readonly bodyRequired: boolean
    readonly response: JsonRecord
}

type OperationModel = {
    readonly operationId: string
    readonly label: string
    readonly method: string
    readonly pathTemplate: string
    readonly namespacePath: readonly string[]
    readonly methodName: string
    readonly summary: string
    readonly streaming: boolean
    readonly hasInput: boolean
    readonly inputRequired: boolean
    readonly hasBody: boolean
    readonly requestTypeName: string | undefined
    readonly responseTypeName: string
    readonly eventTypeName: string | undefined
    readonly specLiteral: string
    readonly schemas: OperationSchemas
}

type NamespaceNode = {
    readonly segment: string
    readonly path: readonly string[]
    readonly methods: OperationModel[]
    readonly children: Map<string, NamespaceNode>
}

const REF_PREFIX = '#/components/schemas/'

/** Class members a top-level operation namespace must not shadow. */
const CLIENT_MEMBER_NAMES = new Set([
    'baseUrl',
    'runtime',
    'buildUrl',
    'buildHeaders',
    'request',
    'stream',
])

/** Structural keywords this generator refuses instead of guessing at. */
const REFUSED_KEYWORDS = [
    'not',
    'contains',
    'if',
    'then',
    'else',
    'patternProperties',
    'additionalItems',
    'dependencies',
    'dependentSchemas',
    'unevaluatedProperties',
    'unevaluatedItems',
    '$dynamicRef',
    '$recursiveRef',
] as const

type ConvertContext = {
    readonly components: ReadonlyMap<string, unknown>
    readonly refTypeNames: ReadonlyMap<string, string>
    readonly badComponents: ReadonlySet<string>
    /**
     * Component alias currently being rendered, when converting one. Used to
     * detect a self-referential map (see `convertObject`).
     */
    readonly currentTypeName?: string
}

function refNameOf(ref: string): string | undefined {
    if (!ref.startsWith(REF_PREFIX)) return undefined
    return ref
        .slice(REF_PREFIX.length)
        .replace(/~1/gu, '/')
        .replace(/~0/gu, '~')
}

function assertUsableRootSchema(schema: unknown, what: string): JsonRecord {
    if (typeof schema === 'boolean') {
        return refuse(`${what} schema is a boolean (free-form) schema`)
    }
    if (!isRecord(schema)) {
        return refuse(`${what} schema is missing or not an object`)
    }
    if (Object.keys(schema).length === 0) {
        return refuse(`${what} schema is typeless (empty schema)`)
    }
    if (
        schema.additionalProperties === true &&
        !isRecord(schema.properties) &&
        typeof schema.$ref !== 'string'
    ) {
        return refuse(
            `${what} schema is free-form (additionalProperties: true with no properties)`
        )
    }
    return schema
}

function literalOf(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'string') return JSON.stringify(value)
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value)
    }
    return refuse('unsupported enum/const value (non-scalar)')
}

function dedupeUnion(parts: readonly string[]): readonly string[] {
    return [...new Set(parts)]
}

function unionText(parts: readonly string[]): string {
    return dedupeUnion(parts).join(' | ')
}

function wrapUnion(text: string): string {
    return text.includes(' | ') && !text.startsWith('(') ? `(${text})` : text
}

const PRIMITIVE_TYPES: Readonly<Record<string, string>> = {
    string: 'string',
    boolean: 'boolean',
    integer: 'number',
    number: 'number',
    null: 'null',
}

/** Escape a literal string for embedding in a `RegExp` source. */
const escapeRegExp = (text: string): string =>
    text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

function convertObject(
    schema: JsonRecord,
    ctx: ConvertContext,
    indent: number
): string {
    const properties = isRecord(schema.properties)
        ? schema.properties
        : undefined
    const additional = schema.additionalProperties

    if (additional === true) {
        // Free-form bag on a typed object: refusing beats a wrong type.
        return refuse(
            'object schema declares additionalProperties: true (free-form extras)'
        )
    }
    if (isRecord(additional)) {
        if (properties !== undefined && Object.keys(properties).length > 0) {
            // Known fields plus tolerated extras. The extra-value precision
            // cannot survive an intersection with the known fields (an
            // `array` field beside a string extras schema has no honest
            // index signature), so extras widen to `unknown` while the
            // known fields keep their precise types: `T & Record<string,
            // unknown>` is `T` for every known field.
            const known = convertObject(
                { ...schema, additionalProperties: undefined },
                ctx,
                indent
            )
            return `${wrapUnion(known)} & Record<string, unknown>`
        }
        if (Object.keys(additional).length === 0) {
            return 'Record<string, unknown>'
        }
        const value = wrapUnion(convertSchema(additional, ctx, indent))
        const selfReferential =
            ctx.currentTypeName !== undefined &&
            new RegExp(`\\b${escapeRegExp(ctx.currentTypeName)}\\b`, 'u').test(
                value
            )
        // `Record<string, T>` is emitted for every map:
        // `@typescript-eslint/consistent-indexed-object-style` requires it.
        // The sole exception is a self-referential component alias
        // (`type Schema0Output = … | Record<string, Schema0Output>`), where TS
        // eagerly expands the mapped type and rejects the alias with TS2456
        // ("Type alias 'Schema0Output' circularly references itself"); an
        // object-literal index member defers instead.
        if (selfReferential) {
            return `{ [key: string]: ${value} }`
        }
        return `Record<string, ${value}>`
    }

    if (properties === undefined || Object.keys(properties).length === 0) {
        return 'Record<string, never>'
    }

    const requiredRaw = schema.required
    const required = new Set(
        Array.isArray(requiredRaw)
            ? requiredRaw.filter(
                  (entry): entry is string => typeof entry === 'string'
              )
            : []
    )
    const pad = '    '.repeat(indent + 1)
    const closingPad = '    '.repeat(indent)
    const lines: string[] = ['{']
    for (const name of Object.keys(properties).sort()) {
        const propSchema = properties[name]
        const optional = required.has(name) ? '' : '?'
        const converted = convertSchema(propSchema, ctx, indent + 1)
        lines.push(`${pad}${propertyName(name)}${optional}: ${converted}`)
    }
    lines.push(`${closingPad}}`)
    return lines.join('\n')
}

function convertArray(
    schema: JsonRecord,
    ctx: ConvertContext,
    indent: number
): string {
    const prefixItems = schema.prefixItems
    const items = schema.items

    if (Array.isArray(prefixItems) && prefixItems.length > 0) {
        const parts = prefixItems.map((item) =>
            convertSchema(item, ctx, indent)
        )
        if (items !== undefined && typeof items !== 'boolean') {
            parts.push(`...${wrapUnion(convertSchema(items, ctx, indent))}[]`)
        } else if (items !== undefined) {
            parts.push('...unknown[]')
        }
        return `[${parts.join(', ')}]`
    }
    if (items === undefined) {
        return refuse('array schema without an items schema')
    }
    if (typeof items === 'boolean') {
        return items ? 'unknown[]' : 'never[]'
    }
    return `${wrapUnion(convertSchema(items, ctx, indent))}[]`
}

/**
 * JSON Schema -> TypeScript type text. `indent` is the nesting level used
 * for multi-line object literals. Throws `RefusalError` for refused shapes.
 */
function convertSchema(
    schema: unknown,
    ctx: ConvertContext,
    indent: number
): string {
    if (typeof schema === 'boolean') {
        return schema ? 'unknown' : 'never'
    }
    if (!isRecord(schema)) {
        return refuse('schema is not an object')
    }

    for (const keyword of REFUSED_KEYWORDS) {
        if (keyword in schema) {
            return refuse(`unsupported schema keyword "${keyword}"`)
        }
    }

    const ref = schema.$ref
    if (typeof ref === 'string') {
        const name = refNameOf(ref)
        if (name === undefined || !ctx.components.has(name)) {
            return refuse(`unresolvable $ref "${ref}"`)
        }
        if (ctx.badComponents.has(name)) {
            return refuse(`$ref "${ref}" points at a refused component schema`)
        }
        return requireName(
            ctx.refTypeNames.get(name),
            `type name for $ref "${ref}"`
        )
    }

    if (Array.isArray(schema.enum)) {
        const values = schema.enum
        if (values.length === 0) return refuse('empty enum')
        return unionText(values.map((value) => literalOf(value)))
    }
    if ('const' in schema) {
        return literalOf(schema.const)
    }

    for (const combinator of ['oneOf', 'anyOf'] as const) {
        const members = schema[combinator]
        if (Array.isArray(members)) {
            if (members.length === 0) return refuse(`empty ${combinator}`)
            return unionText(
                members.map((member) => convertSchema(member, ctx, indent))
            )
        }
    }

    const allOf = schema.allOf
    if (Array.isArray(allOf)) {
        if (allOf.length === 0) return refuse('empty allOf')
        return allOf
            .map((member) => wrapUnion(convertSchema(member, ctx, indent)))
            .join(' & ')
    }

    const typeRaw = schema.type
    const types: readonly string[] =
        typeof typeRaw === 'string'
            ? [typeRaw]
            : Array.isArray(typeRaw)
              ? typeRaw.filter(
                    (entry): entry is string => typeof entry === 'string'
                )
              : []

    const nullable = schema.nullable === true

    if (types.length === 0) {
        // Typeless but structured: properties/items still mean something.
        if (isRecord(schema.properties) || 'additionalProperties' in schema) {
            const text = convertObject(schema, ctx, indent)
            return nullable ? `${wrapUnion(text)} | null` : text
        }
        if ('items' in schema || 'prefixItems' in schema) {
            const text = convertArray(schema, ctx, indent)
            return nullable ? `${wrapUnion(text)} | null` : text
        }
        return nullable ? 'unknown | null' : 'unknown'
    }

    if (types.length > 1) {
        const prims: string[] = []
        for (const entry of types) {
            const prim = PRIMITIVE_TYPES[entry]
            if (prim === undefined) {
                return refuse(
                    `multi-type schema includes non-primitive type "${entry}"`
                )
            }
            prims.push(prim)
        }
        return unionText(prims)
    }

    const only = requireName(types[0], 'schema type')
    const primitive = PRIMITIVE_TYPES[only]
    if (primitive !== undefined) {
        if (only === 'null') return 'null'
        return nullable ? `${primitive} | null` : primitive
    }
    if (only === 'array') {
        const text = convertArray(schema, ctx, indent)
        return nullable ? `${wrapUnion(text)} | null` : text
    }
    if (only === 'object') {
        const text = convertObject(schema, ctx, indent)
        return nullable ? `${wrapUnion(text)} | null` : text
    }
    return refuse(`unsupported schema type "${only}"`)
}

/* ------------------------------------------------------------------ */
/* Operation extraction                                                */
/* ------------------------------------------------------------------ */

function fallbackOperationId(method: string, path: string): string {
    const segments = path
        .split('/')
        .map((segment) => segment.replace(/^\{|\}$/gu, ''))
        .filter((segment) => segment !== '')
    const namespace =
        segments.length > 0
            ? camelCase(requireName(segments[0], 'path segment'))
            : 'root'
    const rest = segments.slice(1).map(pascalCase).join('')
    const operation = segments.length > 1 ? `${method}${rest}` : method
    return `${namespace}.${camelCase(operation)}`
}

type SuccessResponse = {
    readonly status: string
    readonly schema: unknown
    readonly streaming: boolean
}

function successResponse(operation: JsonRecord): SuccessResponse | undefined {
    const responses = operation.responses
    if (!isRecord(responses)) return undefined
    const codes = Object.keys(responses)
        .filter((code) => /^2\d\d$/u.test(code))
        .sort()
    for (const code of codes) {
        const response = responses[code]
        if (!isRecord(response)) continue
        const content = response.content
        if (!isRecord(content)) continue
        const stream = content['text/event-stream']
        if (isRecord(stream) && 'schema' in stream) {
            return { status: code, schema: stream.schema, streaming: true }
        }
        const json = content['application/json']
        if (isRecord(json) && 'schema' in json) {
            return { status: code, schema: json.schema, streaming: false }
        }
    }
    return undefined
}

type ParamGroups = {
    readonly params: JsonRecord | undefined
    readonly query: JsonRecord | undefined
    readonly headers: JsonRecord | undefined
    readonly anyRequired: boolean
}

function groupParameters(
    pathItem: JsonRecord,
    operation: JsonRecord,
    label: string
): ParamGroups {
    const merged = new Map<string, JsonRecord>()
    const collect = (source: JsonRecord): void => {
        const parameters = source.parameters
        if (!Array.isArray(parameters)) return
        for (const parameter of parameters) {
            if (!isRecord(parameter)) continue
            const where = typeof parameter.in === 'string' ? parameter.in : ''
            const name =
                typeof parameter.name === 'string' ? parameter.name : ''
            if (where === '' || name === '') continue
            merged.set(`${where}:${name}`, parameter)
        }
    }
    collect(pathItem)
    collect(operation)

    const groups: Record<
        string,
        { properties: JsonRecord; required: string[] }
    > = {
        path: { properties: {}, required: [] },
        query: { properties: {}, required: [] },
        header: { properties: {}, required: [] },
    }
    let anyRequired = false

    for (const parameter of merged.values()) {
        const where = parameter.in as string
        const name = parameter.name as string
        const bucket = groups[where]
        if (bucket === undefined) {
            if (where === 'cookie') {
                refuse(
                    `${label} uses a cookie parameter this client cannot send`
                )
            }
            continue
        }
        const schema = assertUsableRootSchema(
            parameter.schema,
            `${label} parameter "${name}"`
        )
        bucket.properties[name] = schema
        const required = where === 'path' || parameter.required === true
        if (required) {
            bucket.required.push(name)
            anyRequired = true
        }
    }

    const toSchema = (
        bucket: { properties: JsonRecord; required: string[] } | undefined
    ): JsonRecord | undefined => {
        if (
            bucket === undefined ||
            Object.keys(bucket.properties).length === 0
        ) {
            return undefined
        }
        return {
            type: 'object',
            properties: bucket.properties,
            required: bucket.required,
        }
    }

    return {
        params: toSchema(groups.path),
        query: toSchema(groups.query),
        headers: toSchema(groups.header),
        anyRequired,
    }
}

/* ------------------------------------------------------------------ */
/* Source emission                                                     */
/* ------------------------------------------------------------------ */

function banner(
    sourceLabel: string | undefined,
    docHash: string,
    operationCount: number,
    refused: readonly RefusedOperation[]
): string {
    const lines = [
        '/**',
        ' * GENERATED FILE - DO NOT EDIT BY HAND.',
        ' *',
        ' * Regenerate with `bun run sdk:generate` (packages/sdk/scripts/generate-sdk.ts).',
        ` * Source document: ${sourceLabel ?? 'OpenAPI document'} (fnv1a64:${docHash}).`,
        ` * Operations generated: ${String(operationCount)}.`,
    ]
    if (refused.length === 0) {
        lines.push(' * Refused operations: none.')
    } else {
        lines.push(
            ' * Refused operations (generator refused these; see report):'
        )
        for (const entry of refused) {
            lines.push(
                ` * - ${entry.operationId} (${entry.method} ${entry.path}): ${entry.reason}`
            )
        }
    }
    lines.push(' */', '')
    return lines.join('\n')
}

function generatedRuntime(typeNames: readonly string[]): string {
    return [
        "import { combineSignals } from '@deployer/orpc-utils/client/fetch-with-timeout'",
        "import { httpErrorFromResponse, normalizeError, parseErrorBody } from '../transport/errors'",
        "import { appendQuery, authHeaders, joinUrl, normalizeBaseUrl } from '../transport/http'",
        "import { openSse, streamErrorFromFrame } from '../transport/sse'",
        '',
        "import type { FetchLike, QueryValue } from '../transport/http'",
        ...(typeNames.length > 0
            ? [`import type { ${typeNames.join(', ')} } from './types'`, '']
            : []),
        '',
        '/** Default per-call deadline for unary calls; streams are not deadline-bound. */',
        'export const GENERATED_DEFAULT_TIMEOUT_MS = 30_000',
        '',
        '/**',
        ' * How the client authenticates. `apiKey` sends `Authorization: Bearer …` and,',
        ' * for `dk_…` keys only, also `x-api-key` (the shared `authHeaders` rule).',
        ' * `sessionCookie` passes a session cookie through and asks fetch to include',
        ' * browser-held cookies. Exactly one kind is required.',
        ' */',
        'export type GeneratedDeployerAuth =',
        "    | { readonly kind: 'apiKey'; readonly token: string }",
        "    | { readonly kind: 'sessionCookie'; readonly cookie?: string }",
        '',
        'export type GeneratedDeployerClientOptions = {',
        '    /** Absolute http(s) URL of the API, optionally with a path prefix. */',
        '    readonly baseUrl: string',
        '    readonly auth: GeneratedDeployerAuth',
        '    /** Custom fetch (tests, a proxy, an instrumented global fetch). */',
        '    readonly fetch?: FetchLike',
        '    /** Extra request headers. `accept`, `authorization`, `x-api-key` and `cookie` are owned by the client. */',
        '    readonly headers?: Readonly<Record<string, string>>',
        '    /** Unary-call deadline in milliseconds. `0` disables it. Default 30000. */',
        '    readonly timeoutMs?: number',
        '}',
        '',
        'export type GeneratedCallOptions = {',
        '    readonly signal?: AbortSignal | undefined',
        '    /** Per-call deadline override in milliseconds; `0` disables it for this call. */',
        '    readonly timeoutMs?: number | undefined',
        '}',
        '',
        'type GeneratedOperationSpec = {',
        '    readonly method: string',
        '    readonly pathTemplate: string',
        '    readonly procedure: string',
        '    readonly hasBody: boolean',
        '}',
        '',
        'type GeneratedInput = {',
        '    readonly params?: Readonly<Record<string, unknown>> | undefined',
        '    readonly query?: Readonly<Record<string, unknown>> | undefined',
        '    readonly headers?: Readonly<Record<string, unknown>> | undefined',
        '    readonly body?: unknown',
        '}',
        '',
        'type GeneratedRuntime = {',
        '    readonly baseUrl: string',
        '    readonly auth: GeneratedDeployerAuth',
        '    readonly token: string | undefined',
        '    readonly fetch: FetchLike',
        '    readonly headers: Readonly<Record<string, string>>',
        '    readonly timeoutMs: number',
        '}',
        '',
        '/**',
        ' * The generated client. One method per OpenAPI operation, grouped by the',
        ' * operationId namespace. This client never retries on its own: a replayed',
        ' * POST is a duplicate write. Failures surface as the shared `DeployerError`',
        ' * family, whose `retryable` flag tells the caller whether a retry is sane.',
        ' */',
        'export class GeneratedDeployerClient {',
        '    /** The normalized base URL this client talks to (no trailing slash). */',
        '    readonly baseUrl: string',
        '',
        '    private readonly runtime: GeneratedRuntime',
        '',
    ].join('\n')
}

function generatedRuntimeTail(): string {
    return [
        '',
        '    private buildUrl(spec: GeneratedOperationSpec, input: GeneratedInput | undefined): string {',
        '        const params = input?.params ?? {}',
        '        const templated = spec.pathTemplate.replace(/\\{([^}]+)\\}/gu, (_match, name: string) => {',
        '            const value = params[name]',
        '            if (value === undefined || value === null) {',
        "                throw new TypeError('GeneratedDeployerClient: missing path parameter \"' + name + '\" for ' + spec.procedure + '.')",
        '            }',
        '            return encodeURIComponent(String(value))',
        '        })',
        '        const query: Record<string, QueryValue> = {}',
        '        for (const [key, value] of Object.entries(input?.query ?? {})) {',
        '            if (value === undefined || value === null) continue',
        '            if (Array.isArray(value)) {',
        '                query[key] = value.map((item) => String(item))',
        "            } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {",
        '                query[key] = value',
        '            } else {',
        '                query[key] = String(value)',
        '            }',
        '        }',
        '        return appendQuery(joinUrl(this.runtime.baseUrl, templated), query)',
        '    }',
        '',
        '    private buildHeaders(accept: string, input: GeneratedInput | undefined, hasBody: boolean): Record<string, string> {',
        "        const reserved = new Set(['accept', 'authorization', 'x-api-key', 'cookie', 'content-type'])",
        '        const headers: Record<string, string> = { accept }',
        '        for (const [key, value] of Object.entries(this.runtime.headers)) {',
        '            if (!reserved.has(key.toLowerCase())) headers[key] = value',
        '        }',
        '        for (const [key, value] of Object.entries(input?.headers ?? {})) {',
        '            if (value === undefined || value === null) continue',
        '            if (!reserved.has(key.toLowerCase())) headers[key] = String(value)',
        '        }',
        "        if (hasBody) headers['content-type'] = 'application/json'",
        "        if (this.runtime.auth.kind === 'apiKey') {",
        '            Object.assign(headers, authHeaders(this.runtime.auth.token))',
        '        } else if (this.runtime.auth.cookie !== undefined) {',
        '            headers.cookie = this.runtime.auth.cookie',
        '        }',
        '        return headers',
        '    }',
        '',
        '    private async request<T>(spec: GeneratedOperationSpec, input: GeneratedInput | undefined, callOptions: GeneratedCallOptions | undefined): Promise<T> {',
        "        const procedure = spec.procedure.split('.')",
        '        const timeoutMs = callOptions?.timeoutMs ?? this.runtime.timeoutMs',
        '        let timedOut = false',
        '        let timer: ReturnType<typeof setTimeout> | undefined',
        '        const deadline = new AbortController()',
        '        if (timeoutMs > 0) {',
        '            timer = setTimeout(() => {',
        '                timedOut = true',
        '                deadline.abort()',
        '            }, timeoutMs)',
        '        }',
        '        const { signal, cleanup } = combineSignals(callOptions?.signal, timer === undefined ? undefined : deadline.signal)',
        '        try {',
        '            const response = await this.runtime.fetch(this.buildUrl(spec, input), {',
        '                method: spec.method,',
        "                headers: this.buildHeaders('application/json', input, spec.hasBody),",
        '                body: spec.hasBody ? JSON.stringify(input?.body ?? {}) : undefined,',
        '                signal,',
        "                redirect: 'error',",
        "                credentials: this.runtime.auth.kind === 'sessionCookie' ? 'include' : undefined,",
        '            })',
        '            if (!response.ok) {',
        "                const text = await response.text().catch(() => '')",
        '                throw httpErrorFromResponse(response.status, parseErrorBody(text), {',
        '                    token: this.runtime.token,',
        '                    timeoutMs,',
        '                    procedure,',
        '                })',
        '            }',
        '            const text = await response.text()',
        "            if (text.trim() === '') return undefined as unknown as T",
        '            return JSON.parse(text) as unknown as T',
        '        } catch (error) {',
        '            throw normalizeError(error, {',
        '                token: this.runtime.token,',
        '                timeoutMs,',
        '                timedOut,',
        '                callerSignal: callOptions?.signal,',
        '                procedure,',
        '            })',
        '        } finally {',
        '            cleanup()',
        '            if (timer !== undefined) clearTimeout(timer)',
        '        }',
        '    }',
        '',
        '    private async *stream<E>(spec: GeneratedOperationSpec, input: GeneratedInput | undefined, callOptions: GeneratedCallOptions | undefined): AsyncGenerator<E, void, undefined> {',
        "        const procedure = spec.procedure.split('.')",
        '        const frames = openSse({',
        '            url: this.buildUrl(spec, input),',
        "            headers: this.buildHeaders('text/event-stream', input, false),",
        '            signal: callOptions?.signal,',
        '            fetch: this.runtime.fetch,',
        '            token: this.runtime.token,',
        '            procedure,',
        '        })',
        '        for await (const frame of frames) {',
        "            if (frame.event === 'error') {",
        '                throw streamErrorFromFrame(frame, { token: this.runtime.token, procedure })',
        '            }',
        "            if (frame.data === '') continue",
        '            yield JSON.parse(frame.data) as unknown as E',
        '        }',
        '    }',
        '}',
        '',
        '/** Convenience factory for callers that do not want `new`. */',
        'export function createGeneratedDeployerClient(',
        '    options: GeneratedDeployerClientOptions',
        '): GeneratedDeployerClient {',
        '    return new GeneratedDeployerClient(options)',
        '}',
        '',
    ].join('\n')
}

function constructorSource(tree: NamespaceNode): string {
    const lines: string[] = [
        '    constructor(options: GeneratedDeployerClientOptions) {',
        '        const base = normalizeBaseUrl(options.baseUrl)',
        "        if (options.auth.kind === 'apiKey' && options.auth.token === '') {",
        "            throw new TypeError('GeneratedDeployerClient: auth token must not be empty.')",
        '        }',
        '        const timeoutMs = options.timeoutMs ?? GENERATED_DEFAULT_TIMEOUT_MS',
        '        if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {',
        "            throw new TypeError('GeneratedDeployerClient: timeoutMs must be a non-negative number.')",
        '        }',
        '        this.runtime = {',
        '            baseUrl: base.baseUrl,',
        '            auth: options.auth,',
        "            token: options.auth.kind === 'apiKey' ? options.auth.token : undefined,",
        '            fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),',
        '            headers: options.headers ?? {},',
        '            timeoutMs,',
        '        }',
        '        this.baseUrl = base.baseUrl',
    ]
    const emitBody = (node: NamespaceNode, indent: number): void => {
        const pad = '    '.repeat(indent)
        for (const child of [...node.children.values()].sort((a, b) =>
            a.segment.localeCompare(b.segment)
        )) {
            lines.push(`${pad}${propertyName(child.segment)}: {`)
            emitBody(child, indent + 1)
            lines.push(`${pad}},`)
        }
        for (const method of node.methods) {
            lines.push(`${pad}${emitMethod(method, indent)}`)
        }
    }
    const roots = [...tree.children.values()].sort((a, b) =>
        a.segment.localeCompare(b.segment)
    )
    for (const root of roots) {
        lines.push(`        this.${propertyName(root.segment)} = {`)
        emitBody(root, 3)
        lines.push('        }')
    }
    lines.push('    }', '')
    return lines.join('\n')
}

function emitMethod(method: OperationModel, indent: number): string {
    const pad = '    '.repeat(indent)
    const name = propertyName(method.methodName)
    const spec = method.specLiteral
    const requestTypeName = method.hasInput
        ? requireName(method.requestTypeName, 'request type name')
        : undefined
    if (method.streaming) {
        const eventTypeName = requireName(
            method.eventTypeName,
            'stream event type name'
        )
        if (requestTypeName !== undefined) {
            const optional = method.inputRequired ? '' : '?'
            return [
                `${name}: (input${optional}: ${requestTypeName}, options?: GeneratedCallOptions) =>`,
                `${pad}    this.stream<${eventTypeName}>(${spec}, input, options),`,
            ].join('\n')
        }
        return [
            `${name}: (options?: GeneratedCallOptions) =>`,
            `${pad}    this.stream<${eventTypeName}>(${spec}, undefined, options),`,
        ].join('\n')
    }
    if (requestTypeName !== undefined) {
        const optional = method.inputRequired ? '' : '?'
        return [
            `${name}: (input${optional}: ${requestTypeName}, options?: GeneratedCallOptions) =>`,
            `${pad}    this.request<${method.responseTypeName}>(${spec}, input, options),`,
        ].join('\n')
    }
    return [
        `${name}: (options?: GeneratedCallOptions) =>`,
        `${pad}    this.request<${method.responseTypeName}>(${spec}, undefined, options),`,
    ].join('\n')
}

function namespaceInterfaces(tree: NamespaceNode): string {
    const lines: string[] = []
    const emit = (node: NamespaceNode): void => {
        const interfaceName = `${node.path.map(pascalCase).join('')}Namespace`
        lines.push(`export interface ${interfaceName} {`)
        const children = [...node.children.values()].sort((a, b) =>
            a.segment.localeCompare(b.segment)
        )
        for (const child of children) {
            const childName = `${child.path.map(pascalCase).join('')}Namespace`
            lines.push(`    ${propertyName(child.segment)}: ${childName}`)
        }
        for (const method of [...node.methods].sort((a, b) =>
            a.methodName.localeCompare(b.methodName)
        )) {
            if (method.summary !== '') {
                lines.push(`    /** ${method.summary} */`)
            }
            lines.push(`    ${methodSignature(method)}`)
        }
        lines.push('}', '')
        for (const child of children) emit(child)
    }
    for (const root of [...tree.children.values()].sort((a, b) =>
        a.segment.localeCompare(b.segment)
    )) {
        emit(root)
    }
    return lines.join('\n')
}

function methodSignature(method: OperationModel): string {
    const name = propertyName(method.methodName)
    const requestTypeName = method.hasInput
        ? requireName(method.requestTypeName, 'request type name')
        : undefined
    if (method.streaming) {
        const eventTypeName = requireName(
            method.eventTypeName,
            'stream event type name'
        )
        const input =
            requestTypeName !== undefined
                ? `input${method.inputRequired ? '' : '?'}: ${requestTypeName}, `
                : ''
        return `${name}(${input}options?: GeneratedCallOptions): AsyncIterable<${eventTypeName}>`
    }
    if (requestTypeName !== undefined) {
        const optional = method.inputRequired ? '' : '?'
        return `${name}(input${optional}: ${requestTypeName}, options?: GeneratedCallOptions): Promise<${method.responseTypeName}>`
    }
    return `${name}(options?: GeneratedCallOptions): Promise<${method.responseTypeName}>`
}

function sanitizeSummary(summary: unknown): string {
    if (typeof summary !== 'string') return ''
    const cleaned = summary
        .replace(/\*\//gu, '* /')
        .replace(/\s+/gu, ' ')
        .trim()
    return cleaned.length > 120 ? `${cleaned.slice(0, 117)}...` : cleaned
}

/**
 * Generate the standalone SDK sources from a parsed OpenAPI document.
 *
 * Throws `SdkGenerationRefusalError` in strict mode (the default) when the
 * document contains a refused operation; with `allowRefusals` the refused
 * operations are returned and named in the generated header manifest.
 */
export function generateSdk(
    doc: unknown,
    options: GenerateSdkOptions = {}
): GeneratedSdk {
    if (!isRecord(doc) || !isRecord(doc.paths)) {
        throw new TypeError(
            'generateSdk: expected a parsed OpenAPI document object with a `paths` record.'
        )
    }
    const paths = doc.paths
    const componentsRaw = doc.components
    const componentSchemas: JsonRecord = isRecord(componentsRaw)
        ? ((componentsRaw.schemas as JsonRecord | undefined) ?? {})
        : {}
    const componentEntries = Object.entries(componentSchemas).sort(([a], [b]) =>
        a.localeCompare(b)
    )

    const names = new NameRegistry()
    const refTypeNames = new Map<string, string>()
    for (const [refName] of componentEntries) {
        refTypeNames.set(refName, names.claim(pascalCase(refName)))
    }

    const badComponents = new Set<string>()
    for (const [refName, schema] of componentEntries) {
        try {
            assertUsableRootSchema(schema, `component "${refName}"`)
            if (isRecord(schema) && typeof schema.$ref === 'string') {
                const target = refNameOf(schema.$ref)
                if (target === undefined || !componentSchemas[target]) {
                    refuse(`component "${refName}" has an unresolvable $ref`)
                }
            }
        } catch (error) {
            if (error instanceof RefusalError) badComponents.add(refName)
            else throw error
        }
    }

    const ctx: ConvertContext = {
        components: new Map(componentEntries),
        refTypeNames,
        badComponents,
    }

    const refused: RefusedOperation[] = []
    const operations: OperationModel[] = []
    const tree: NamespaceNode = {
        segment: '',
        path: [],
        methods: [],
        children: new Map(),
    }
    const usedMethodNames = new Map<string, number>()

    const sortedPaths = Object.keys(paths).sort()
    for (const pathTemplate of sortedPaths) {
        const pathItem = paths[pathTemplate]
        if (!isRecord(pathItem)) continue
        if (typeof pathItem.$ref === 'string') {
            refused.push({
                operationId: '(unresolved path $ref)',
                method: 'GET',
                path: pathTemplate,
                reason: `path item is a $ref ("${pathItem.$ref}") this generator does not resolve`,
            })
            continue
        }

        for (const method of METHOD_ORDER) {
            const operation = pathItem[method]
            if (!isRecord(operation)) continue
            const label =
                typeof operation.operationId === 'string'
                    ? operation.operationId
                    : fallbackOperationId(method, pathTemplate)
            try {
                operations.push(
                    buildOperation({
                        operation,
                        pathItem,
                        pathTemplate,
                        method,
                        label,
                        ctx,
                        names,
                        usedMethodNames,
                    })
                )
            } catch (error) {
                if (error instanceof RefusalError) {
                    refused.push({
                        operationId: label,
                        method: method.toUpperCase(),
                        path: pathTemplate,
                        reason: error.message,
                    })
                } else {
                    throw error
                }
            }
        }
    }

    // A refused component is reported even when no surviving operation
    // references it: silently dropping a named schema would hide breakage.
    for (const refName of [...badComponents].sort()) {
        refused.push({
            operationId: `component:${refName}`,
            method: '-',
            path: `${REF_PREFIX}${refName}`,
            reason: `component schema "${refName}" is unusable (typeless or free-form)`,
        })
    }

    refused.sort(
        (a, b) =>
            a.operationId.localeCompare(b.operationId) ||
            a.path.localeCompare(b.path)
    )

    if (refused.length > 0 && options.allowRefusals !== true) {
        throw new SdkGenerationRefusalError(refused)
    }

    for (const operation of operations) {
        insertIntoTree(tree, operation)
    }

    const docHash = hashOpenApiDocument(doc)
    const header = banner(
        options.sourceLabel,
        docHash,
        operations.length,
        refused
    )

    const typesSource = renderTypes(header, ctx, componentEntries, operations)
    const clientSource = renderClient(header, tree, operations)
    return {
        typesSource,
        clientSource,
        refused,
        operationCount: operations.length,
    }
}

function insertIntoTree(tree: NamespaceNode, operation: OperationModel): void {
    let node = tree
    for (const segment of operation.namespacePath) {
        let child = node.children.get(segment)
        if (child === undefined) {
            child = {
                segment,
                path: [...node.path, segment],
                methods: [],
                children: new Map(),
            }
            node.children.set(segment, child)
        }
        node = child
    }
    node.methods.push(operation)
}

function buildOperation(args: {
    readonly operation: JsonRecord
    readonly pathItem: JsonRecord
    readonly pathTemplate: string
    readonly method: string
    readonly label: string
    readonly ctx: ConvertContext
    readonly names: NameRegistry
    readonly usedMethodNames: Map<string, number>
}): OperationModel {
    const { operation, pathItem, pathTemplate, method, label, ctx } = args
    const methodUpper = method.toUpperCase()

    const success =
        successResponse(operation) ??
        refuse(
            `${label} (${methodUpper} ${pathTemplate}) has no usable 2xx response schema`
        )
    const streaming = success.streaming
    const successSchema = assertUsableRootSchema(
        success.schema,
        streaming
            ? `${label} (${methodUpper} ${pathTemplate}) stream event`
            : `${label} (${methodUpper} ${pathTemplate}) response`
    )
    // Convert eagerly so unsupported nested shapes refuse here, not later.
    convertSchema(successSchema, ctx, 0)

    const groups = groupParameters(pathItem, operation, label)
    for (const group of [groups.params, groups.query, groups.headers]) {
        if (group !== undefined) convertSchema(group, ctx, 0)
    }

    const requestBody = operation.requestBody
    let bodySchema: JsonRecord | undefined
    let bodyRequired = false
    if (isRecord(requestBody)) {
        const content = isRecord(requestBody.content) ? requestBody.content : {}
        const json = content['application/json']
        if (!isRecord(json) || !('schema' in json)) {
            const others = Object.keys(content).join(', ')
            refuse(
                `${label} (${methodUpper} ${pathTemplate}) has no application/json request body schema` +
                    (others === '' ? '' : ` (content types: ${others})`)
            )
        }
        bodySchema = assertUsableRootSchema(
            (json as JsonRecord).schema,
            `${label} (${methodUpper} ${pathTemplate}) request body`
        )
        convertSchema(bodySchema, ctx, 0)
        bodyRequired = requestBody.required === true
    }

    const hasBody = bodySchema !== undefined
    const hasInput =
        groups.params !== undefined ||
        groups.query !== undefined ||
        groups.headers !== undefined ||
        hasBody
    const inputRequired =
        groups.anyRequired ||
        bodyRequired ||
        (bodySchema !== undefined &&
            Array.isArray(bodySchema.required) &&
            (bodySchema.required as unknown[]).length > 0)

    const flat = label.split('.').map(pascalCase).join('')
    const requestTypeName = hasInput
        ? args.names.claim(`${flat}Request`)
        : undefined
    const eventTypeName = streaming
        ? args.names.claim(`${flat}Event`)
        : undefined
    const responseTypeName =
        eventTypeName ?? args.names.claim(`${flat}Response`)

    const parts = label.split('.')
    const rawMethod = parts.at(-1) ?? method
    const namespacePath = (
        parts.length > 1
            ? parts.slice(0, -1)
            : [camelCase(requireName(parts[0], 'label segment'))]
    ).map(asIdentifier)
    if (
        namespacePath[0] !== undefined &&
        CLIENT_MEMBER_NAMES.has(namespacePath[0])
    ) {
        refuse(
            `${label} (${methodUpper} ${pathTemplate}) namespace "${namespacePath[0]}" collides with a generated client member`
        )
    }
    let methodName = asIdentifier(rawMethod)
    const methodKey = `${namespacePath.join('.')}.${methodName}`
    const seen = (args.usedMethodNames.get(methodKey) ?? 0) + 1
    args.usedMethodNames.set(methodKey, seen)
    if (seen > 1) methodName = `${methodName}${String(seen)}`

    const specLiteral = `{ method: '${methodUpper}', pathTemplate: ${JSON.stringify(pathTemplate)}, procedure: ${JSON.stringify(label)}, hasBody: ${String(hasBody)} }`

    const model: OperationModel = {
        operationId: label,
        label,
        method: methodUpper,
        pathTemplate,
        namespacePath,
        methodName,
        summary: sanitizeSummary(operation.summary),
        streaming,
        hasInput,
        inputRequired: hasInput && inputRequired,
        hasBody,
        requestTypeName,
        responseTypeName,
        eventTypeName,
        specLiteral,
        schemas: {
            params: groups.params,
            query: groups.query,
            headers: groups.headers,
            body: bodySchema,
            bodyRequired,
            response: successSchema,
        },
    }
    return model
}

function requestTypeText(model: OperationModel, ctx: ConvertContext): string {
    const schemas = model.schemas
    const lines: string[] = ['{']
    const group = (
        name: string,
        schema: JsonRecord | undefined,
        required: boolean
    ): void => {
        if (schema === undefined) return
        const optional = required ? '' : '?'
        lines.push(`    ${name}${optional}: ${convertSchema(schema, ctx, 1)}`)
    }
    const paramsRequired =
        schemas.params !== undefined &&
        Array.isArray(schemas.params.required) &&
        (schemas.params.required as unknown[]).length > 0
    const queryRequired =
        schemas.query !== undefined &&
        Array.isArray(schemas.query.required) &&
        (schemas.query.required as unknown[]).length > 0
    const headersRequired =
        schemas.headers !== undefined &&
        Array.isArray(schemas.headers.required) &&
        (schemas.headers.required as unknown[]).length > 0
    group('params', schemas.params, paramsRequired)
    group('query', schemas.query, queryRequired)
    group('headers', schemas.headers, headersRequired)
    group('body', schemas.body, schemas.bodyRequired)
    lines.push('}')
    return lines.join('\n')
}

/** True when `text` is exactly one object-literal type (safe as an interface). */
function isSingleObjectLiteral(text: string): boolean {
    if (!text.startsWith('{')) return false
    let depth = 0
    let quote: string | undefined
    for (let index = 0; index < text.length; index += 1) {
        const ch = text.charAt(index)
        if (quote !== undefined) {
            if (ch === '\\') index += 1
            else if (ch === quote) quote = undefined
            continue
        }
        if (ch === '"' || ch === "'") {
            quote = ch
        } else if (ch === '{') {
            depth += 1
        } else if (ch === '}') {
            depth -= 1
            if (depth === 0) return index === text.length - 1
        }
    }
    return false
}

function renderTypes(
    header: string,
    ctx: ConvertContext,
    componentEntries: readonly (readonly [string, unknown])[],
    operations: readonly OperationModel[]
): string {
    const lines: string[] = [header]
    for (const [refName, schema] of componentEntries) {
        if (ctx.badComponents.has(refName)) continue
        const typeName = requireName(
            ctx.refTypeNames.get(refName),
            `type name for "${refName}"`
        )
        const record = schema as JsonRecord
        const converted = convertSchema(
            record,
            { ...ctx, currentTypeName: typeName },
            0
        )
        if (isSingleObjectLiteral(converted)) {
            lines.push(`export interface ${typeName} ${converted}`, '')
        } else {
            lines.push(`export type ${typeName} = ${converted}`, '')
        }
    }

    const sorted = [...operations].sort((a, b) =>
        a.operationId.localeCompare(b.operationId)
    )
    for (const model of sorted) {
        if (model.requestTypeName !== undefined) {
            lines.push(
                `export interface ${model.requestTypeName} ${requestTypeText(model, ctx)}`,
                ''
            )
        }
        const response = convertSchema(model.schemas.response, ctx, 0)
        if (model.streaming) {
            lines.push(
                `export type ${requireName(model.eventTypeName, 'stream event type name')} = ${response}`,
                ''
            )
        } else {
            lines.push(
                `export type ${model.responseTypeName} = ${response}`,
                ''
            )
        }
    }
    return `${lines.join('\n').trimEnd()}\n`
}

function renderClient(
    header: string,
    tree: NamespaceNode,
    operations: readonly OperationModel[]
): string {
    const requestImports = operations
        .map((model) => model.requestTypeName)
        .filter((name): name is string => name !== undefined)
    const responseImports = operations.map(
        (model) => model.eventTypeName ?? model.responseTypeName
    )
    const typeNames = [
        ...new Set([...requestImports, ...responseImports]),
    ].sort()
    const runtime = generatedRuntime(typeNames)

    const fieldLines: string[] = []
    for (const root of [...tree.children.values()].sort((a, b) =>
        a.segment.localeCompare(b.segment)
    )) {
        const interfaceName = `${root.path.map(pascalCase).join('')}Namespace`
        fieldLines.push(
            `    readonly ${propertyName(root.segment)}: ${interfaceName}`
        )
    }

    const examples = exampleBlock(operations)
    const source = [
        header,
        runtime,
        ...fieldLines,
        '',
        constructorSource(tree),
        generatedRuntimeTail(),
        namespaceInterfaces(tree),
        examples,
    ]
    return `${source.join('\n').trimEnd()}\n`
}

function exampleBlock(operations: readonly OperationModel[]): string {
    const sorted = [...operations].sort((a, b) =>
        a.operationId.localeCompare(b.operationId)
    )
    const first = sorted.find((model) => !model.streaming && model.hasInput)
    const second = sorted.find((model) => !model.streaming && model !== first)
    const lines = [
        '/**',
        ' * Examples (illustrative; adapt the operation name to this client):',
        ' *',
        ' * ```ts',
        " * import { GeneratedDeployerClient } from './client'",
        ' *',
        ' * // API-key auth: Bearer plus x-api-key for dk_ keys.',
        ' * const byKey = new GeneratedDeployerClient({',
        " *   baseUrl: 'https://deployer.example.com',",
        " *   auth: { kind: 'apiKey', token: 'dk_live_example' },",
        ' * })',
    ]
    if (first !== undefined) {
        lines.push(
            ` * const first = await byKey.${first.namespacePath.join('.')}.${first.methodName}({})`
        )
    }
    lines.push(
        ' *',
        ' * // Session-cookie auth: the cookie passes through, and browser',
        ' * // cookies are included by fetch.',
        ' * const bySession = new GeneratedDeployerClient({',
        " *   baseUrl: 'https://deployer.example.com',",
        " *   auth: { kind: 'sessionCookie', cookie: 'better-auth.session_token=…' },",
        ' * })'
    )
    if (second !== undefined) {
        lines.push(
            ` * const second = await bySession.${second.namespacePath.join('.')}.${second.methodName}({})`
        )
    }
    lines.push(' * ```', ' */')
    return lines.join('\n')
}
