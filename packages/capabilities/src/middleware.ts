import z from 'zod/v4'

import type { CapabilityFacts } from './ids'

/**
 * The middleware kind registry (`22-network-middleware.md` §3, verified against
 * `traefik:v3.6` in `22a-middleware-kind-catalog.md`).
 *
 * Every kind owns its schema, its cross-field rules, the Traefik key it renders to, and its
 * capability requirements. A chain stores only `{ kind, name, config }`; the renderer here is
 * the only place that knows what the config means, so the form, the validator and the published
 * document cannot disagree.
 */

export type MiddlewareKindId =
    | 'headers'
    | 'rateLimit'
    | 'inFlightReq'
    | 'retry'
    | 'stripPrefix'
    | 'redirectScheme'
    | 'compress'
    | 'ipAllowList'
    | 'basicAuth'
    | 'digestAuth'
    | 'cors'
    | 'grpcWeb'
    | 'forwardAuth'
    | 'redirectRegex'
    | 'replacePathRegex'
    | 'addPrefix'
    | 'buffering'

export type MiddlewareIssue = {
    readonly path: string
    readonly message: string
}

export type MiddlewareKind = {
    readonly id: MiddlewareKindId
    /** The key inside `http.middlewares.<name>` in the Traefik dynamic document. */
    readonly traefikKey: string
    readonly label: string
    readonly phase: 'request' | 'response' | 'auth' | 'routing'
    /** True when the config carries a credential (never echoed by a read model). */
    readonly secret?: boolean
    readonly schema: z.ZodType
    readonly requirements?: {
        readonly tls?: boolean
        readonly traefikMin?: string
    }
    /** Cross-field rules that a schema cannot state. */
    readonly validate?: (
        config: Record<string, unknown>
    ) => readonly MiddlewareIssue[]
    /** The exact object under `http.middlewares.<name>`. */
    readonly render: (
        config: Record<string, unknown>
    ) => Record<string, unknown>
}

const duration = /^\d+(ms|s|m|h)$/
const cidr =
    /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:3[0-2]|[12]?\d))?$/

const headerMap = z.record(z.string(), z.string())
const durationString = z
    .string()
    .regex(duration, 'Use a duration like 500ms, 2s or 1m.')

const RESERVED_REQUEST_HEADERS = new Set([
    'host',
    'connection',
    'transfer-encoding',
    'content-length',
])

/** A target a forward-auth hop may reach: https, and not a loopback/link-local literal. */
function isPublicHttps(address: string): boolean {
    let url: URL
    try {
        url = new URL(address)
    } catch {
        return false
    }
    if (url.protocol !== 'https:') return false
    const host = url.hostname
    if (host === 'localhost' || host.endsWith('.localhost')) return false
    if (host.startsWith('127.') || host === '::1') return false
    if (host.startsWith('10.')) return false
    if (host.startsWith('192.168.')) return false
    if (host.startsWith('169.254.')) return false
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false
    return true
}

/**
 * Go's RE2 and the JS engine disagree on a few constructs (`(?<name>…)` is fine in
 * both, lookbehind is not), so a regex is checked by compiling it here and the
 * refusal says which pattern failed rather than surfacing a Traefik config error.
 */
function regexIssue(source: unknown, path: string): MiddlewareIssue | null {
    if (typeof source !== 'string' || source.length === 0) {
        return { path, message: 'A regular expression is required.' }
    }
    try {
        new RegExp(source)
    } catch {
        return {
            path,
            message: `'${source}' is not a valid regular expression.`,
        }
    }
    return null
}

/** Replacement text for a rewrite: a path or an https URL, never a scheme downgrade. */
function replacementIssue(
    replacement: unknown,
    path: string
): MiddlewareIssue | null {
    if (typeof replacement !== 'string' || replacement.length === 0) {
        return { path, message: 'A replacement is required.' }
    }
    if (/^http:\/\//i.test(replacement)) {
        return {
            path,
            message:
                'The replacement must not downgrade to http; the edge terminates https.',
        }
    }
    return null
}

export const MIDDLEWARE_KINDS: Readonly<
    Record<MiddlewareKindId, MiddlewareKind>
> = {
    headers: {
        id: 'headers',
        traefikKey: 'headers',
        label: 'Headers',
        phase: 'request',
        schema: z.object({
            customRequestHeaders: headerMap.optional(),
            customResponseHeaders: headerMap.optional(),
        }),
        validate: (config) => {
            const request = config.customRequestHeaders
            if (request === null || typeof request !== 'object') return []
            return Object.keys(request as Record<string, unknown>)
                .filter(
                    (name) =>
                        RESERVED_REQUEST_HEADERS.has(name.toLowerCase()) ||
                        name.toLowerCase().startsWith('x-forwarded-')
                )
                .map((name) => ({
                    path: `customRequestHeaders.${name}`,
                    message: `'${name}' is owned by the edge and cannot be set by a service.`,
                }))
        },
        render: (config) => ({
            headers: {
                ...(config.customRequestHeaders
                    ? { customRequestHeaders: config.customRequestHeaders }
                    : {}),
                ...(config.customResponseHeaders
                    ? {
                          customResponseHeaders: config.customResponseHeaders,
                      }
                    : {}),
            },
        }),
    },

    rateLimit: {
        id: 'rateLimit',
        traefikKey: 'rateLimit',
        label: 'Rate limit',
        phase: 'request',
        schema: z.object({
            average: z.number().int().positive(),
            burst: z.number().int().nonnegative().optional(),
            period: durationString.optional(),
        }),
        render: (config) => ({
            rateLimit: {
                average: config.average,
                ...(config.burst === undefined ? {} : { burst: config.burst }),
                ...(config.period === undefined
                    ? {}
                    : { period: config.period }),
            },
        }),
    },

    inFlightReq: {
        id: 'inFlightReq',
        traefikKey: 'inFlightReq',
        label: 'Concurrent requests',
        phase: 'request',
        schema: z.object({ amount: z.number().int().positive() }),
        render: (config) => ({ inFlightReq: { amount: config.amount } }),
    },

    retry: {
        id: 'retry',
        traefikKey: 'retry',
        label: 'Retry',
        phase: 'request',
        schema: z.object({
            attempts: z.number().int().min(1),
            initialInterval: durationString.optional(),
        }),
        render: (config) => ({
            retry: {
                attempts: config.attempts,
                ...(config.initialInterval === undefined
                    ? {}
                    : { initialInterval: config.initialInterval }),
            },
        }),
    },

    stripPrefix: {
        id: 'stripPrefix',
        traefikKey: 'stripPrefix',
        label: 'Strip path prefix',
        phase: 'routing',
        schema: z.object({
            prefixes: z.array(z.string().min(1)).min(1),
            forceSlash: z.boolean().optional(),
        }),
        render: (config) => ({
            stripPrefix: {
                prefixes: config.prefixes,
                ...(config.forceSlash === undefined
                    ? {}
                    : { forceSlash: config.forceSlash }),
            },
        }),
    },

    redirectRegex: {
        id: 'redirectRegex',
        traefikKey: 'redirectRegex',
        label: 'Redirect by pattern',
        phase: 'routing',
        schema: z.object({
            regex: z.string().min(1),
            replacement: z.string().min(1),
            permanent: z.boolean().optional(),
        }),
        validate: (config) =>
            [
                regexIssue(config.regex, 'regex'),
                replacementIssue(config.replacement, 'replacement'),
            ].filter((issue): issue is MiddlewareIssue => issue !== null),
        render: (config) => ({
            redirectRegex: {
                regex: config.regex,
                replacement: config.replacement,
                ...(config.permanent === undefined
                    ? {}
                    : { permanent: config.permanent }),
            },
        }),
    },

    replacePathRegex: {
        id: 'replacePathRegex',
        traefikKey: 'replacePathRegex',
        label: 'Rewrite path by pattern',
        phase: 'routing',
        schema: z.object({
            regex: z.string().min(1),
            replacement: z.string().min(1),
        }),
        validate: (config) =>
            [
                regexIssue(config.regex, 'regex'),
                replacementIssue(config.replacement, 'replacement'),
            ].filter((issue): issue is MiddlewareIssue => issue !== null),
        render: (config) => ({
            replacePathRegex: {
                regex: config.regex,
                replacement: config.replacement,
            },
        }),
    },

    addPrefix: {
        id: 'addPrefix',
        traefikKey: 'addPrefix',
        label: 'Add path prefix',
        phase: 'routing',
        schema: z.object({ prefix: z.string().min(1) }),
        validate: (config) => {
            const prefix = config.prefix
            if (typeof prefix !== 'string') return []
            const issues: MiddlewareIssue[] = []
            if (!prefix.startsWith('/')) {
                issues.push({
                    path: 'prefix',
                    message: "A prefix must start with '/'.",
                })
            }
            if (prefix.length > 1 && prefix.endsWith('/')) {
                issues.push({
                    path: 'prefix',
                    message:
                        'A trailing slash produces a double slash; drop it.',
                })
            }
            if (prefix.includes('//') || prefix.includes('..')) {
                issues.push({
                    path: 'prefix',
                    message: "The prefix must not contain '//' or '..'.",
                })
            }
            return issues
        },
        render: (config) => ({ addPrefix: { prefix: config.prefix } }),
    },

    buffering: {
        id: 'buffering',
        traefikKey: 'buffering',
        label: 'Buffer request and response',
        phase: 'request',
        schema: z.object({
            maxRequestBodyBytes: z.number().int().nonnegative().optional(),
            memRequestBodyBytes: z.number().int().nonnegative().optional(),
            maxResponseBodyBytes: z.number().int().nonnegative().optional(),
            memResponseBodyBytes: z.number().int().nonnegative().optional(),
            retryExpression: z.string().min(1).optional(),
        }),
        validate: (config) => {
            const pairs: [string, string][] = [
                ['memRequestBodyBytes', 'maxRequestBodyBytes'],
                ['memResponseBodyBytes', 'maxResponseBodyBytes'],
            ]
            return pairs.flatMap(([memory, maximum]) => {
                const mem = config[memory]
                const max = config[maximum]
                // 0 means "no limit" in Traefik, so only compare real caps.
                if (
                    typeof mem !== 'number' ||
                    typeof max !== 'number' ||
                    max === 0 ||
                    mem <= max
                ) {
                    return []
                }
                return [
                    {
                        path: memory,
                        message: `The in-memory allowance (${String(mem)}) must not exceed the limit (${String(max)}).`,
                    },
                ]
            })
        },
        render: (config) => ({
            buffering: {
                ...Object.fromEntries(
                    Object.entries(config).filter(
                        ([, value]) => value !== undefined
                    )
                ),
            },
        }),
    },

    redirectScheme: {
        id: 'redirectScheme',
        traefikKey: 'redirectScheme',
        label: 'Redirect scheme',
        phase: 'routing',
        schema: z.object({
            scheme: z.enum(['http', 'https']),
            permanent: z.boolean().optional(),
            port: z.string().optional(),
        }),
        validate: (config) =>
            config.scheme === 'http'
                ? [
                      {
                          path: 'scheme',
                          message:
                              'Redirecting to http downgrades TLS; the edge already terminates https.',
                      },
                  ]
                : [],
        render: (config) => ({
            redirectScheme: {
                scheme: config.scheme,
                ...(config.permanent === undefined
                    ? {}
                    : { permanent: config.permanent }),
                ...(config.port === undefined ? {} : { port: config.port }),
            },
        }),
    },

    compress: {
        id: 'compress',
        traefikKey: 'compress',
        label: 'Compress responses',
        phase: 'response',
        schema: z.object({
            excludedContentTypes: z.array(z.string().min(1)).optional(),
            minResponseBodyBytes: z.number().int().nonnegative().optional(),
        }),
        render: (config) => ({
            compress: {
                ...(config.excludedContentTypes === undefined
                    ? {}
                    : { excludedContentTypes: config.excludedContentTypes }),
                ...(config.minResponseBodyBytes === undefined
                    ? {}
                    : { minResponseBodyBytes: config.minResponseBodyBytes }),
            },
        }),
    },

    ipAllowList: {
        id: 'ipAllowList',
        traefikKey: 'ipAllowList',
        label: 'IP allow list',
        phase: 'auth',
        // The real gate is client-IP trust (the tunnel/forwarded headers), not TLS (U7).
        schema: z.object({
            sourceRange: z
                .array(z.string().regex(cidr, 'Use an IPv4 address or CIDR.'))
                .min(1),
        }),
        render: (config) => ({
            ipAllowList: { sourceRange: config.sourceRange },
        }),
    },

    basicAuth: {
        id: 'basicAuth',
        traefikKey: 'basicAuth',
        label: 'Basic auth',
        phase: 'auth',
        secret: true,
        schema: z.object({
            users: z
                .array(z.string().regex(/^[^:]+:.+$/, 'Use user:hash.'))
                .min(1),
        }),
        render: (config) => ({ basicAuth: { users: config.users } }),
    },

    forwardAuth: {
        id: 'forwardAuth',
        traefikKey: 'forwardAuth',
        label: 'Forward auth',
        phase: 'auth',
        schema: z.object({
            address: z.string().min(1),
            trustForwardHeader: z.literal(true),
            authResponseHeaders: z.array(z.string().min(1)).optional(),
        }),
        validate: (config) =>
            typeof config.address === 'string' && !isPublicHttps(config.address)
                ? [
                      {
                          path: 'address',
                          message:
                              'The auth target must be a public https URL (no loopback or private address).',
                      },
                  ]
                : [],
        render: (config) => ({
            forwardAuth: {
                address: config.address,
                // Always emitted: omitting it makes Traefik trust spoofed headers.
                trustForwardHeader: true,
                ...(config.authResponseHeaders === undefined
                    ? {}
                    : { authResponseHeaders: config.authResponseHeaders }),
            },
        }),
    },

    digestAuth: {
        id: 'digestAuth',
        traefikKey: 'digestAuth',
        label: 'Digest auth',
        phase: 'auth',
        secret: true,
        schema: z.object({
            users: z
                .array(z.string().regex(/^[^:]+:.+$/, 'Use user:hash.'))
                .min(1),
        }),
        render: (config: Record<string, unknown>) => ({
            digestAuth: { users: config.users },
        }),
    },

    cors: {
        id: 'cors',
        traefikKey: 'headers',
        label: 'CORS',
        phase: 'response',
        schema: z.object({
            allowedOrigins: z.array(z.string().min(1)).optional(),
            allowedMethods: z.array(z.string().min(1)).optional(),
            allowedHeaders: z.array(z.string().min(1)).optional(),
            exposedHeaders: z.array(z.string().min(1)).optional(),
            maxAge: z.number().int().nonnegative().optional(),
            allowCredentials: z.boolean().optional(),
            addVaryHeader: z.boolean().optional(),
        }),
        validate: (config: Record<string, unknown>) => {
            const origins = config.allowedOrigins
            if (
                config.allowCredentials === true &&
                Array.isArray(origins) &&
                origins.includes('*')
            ) {
                return [
                    {
                        path: 'allowedOrigins',
                        message:
                            "'*' cannot be combined with credentials; list the origins.",
                    },
                ]
            }
            return []
        },
        // Traefik renders CORS under the headers middleware, not a key of its own.
        render: (config: Record<string, unknown>) => ({
            headers: {
                accessControlAllowOriginList: config.allowedOrigins,
                ...(config.allowedMethods
                    ? { accessControlAllowMethods: config.allowedMethods }
                    : {}),
                ...(config.allowedHeaders
                    ? { accessControlAllowHeaders: config.allowedHeaders }
                    : {}),
                ...(config.exposedHeaders
                    ? { accessControlExposeHeaders: config.exposedHeaders }
                    : {}),
                ...(config.maxAge === undefined
                    ? {}
                    : { accessControlMaxAge: config.maxAge }),
                ...(config.allowCredentials === undefined
                    ? {}
                    : {
                          accessControlAllowCredentials:
                              config.allowCredentials,
                      }),
                ...(config.addVaryHeader === undefined
                    ? {}
                    : { addVaryHeader: config.addVaryHeader }),
            },
        }),
    },

    grpcWeb: {
        id: 'grpcWeb',
        traefikKey: 'grpcWeb',
        label: 'gRPC-Web',
        phase: 'request',
        schema: z.object({
            allowOrigins: z.array(z.string().min(1)).optional(),
        }),
        render: (config: Record<string, unknown>) => ({
            grpcWeb: {
                ...(config.allowOrigins === undefined
                    ? {}
                    : { allowOrigins: config.allowOrigins }),
            },
        }),
    },
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A scoped delta over a definition's config.
 *
 * Objects merge key by key (so a group can tighten one header without restating the
 * others), arrays and scalars replace, and `null` removes a key. Shallow spread was
 * wrong on the first point: overriding one header silently dropped every other one.
 */
export function mergeMiddlewareConfig(
    base: Record<string, unknown>,
    delta: Record<string, unknown>
): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...base }
    for (const [key, value] of Object.entries(delta)) {
        if (value === null) {
            Reflect.deleteProperty(merged, key)
            continue
        }
        const current = merged[key]
        merged[key] =
            isPlainObject(current) && isPlainObject(value)
                ? mergeMiddlewareConfig(current, value)
                : value
    }
    return merged
}

/** One kind as a console/API consumer needs it: labels, rules and the config contract. */
export type MiddlewareKindInfo = {
    readonly id: MiddlewareKindId
    readonly traefikKey: string
    readonly label: string
    readonly phase: MiddlewareKind['phase']
    readonly secret: boolean
    /** JSON Schema (2020-12) for the instance `config`, so a form is generated, not hand-written. */
    readonly configSchema: Record<string, unknown>
    readonly requirements?: MiddlewareKind['requirements']
}

/**
 * The catalogue the settings/ingress surface reads. Every kind carries its own schema, so
 * "which fields does this middleware take" is answered by the same object that validates it.
 */
export function listMiddlewareKinds(): readonly MiddlewareKindInfo[] {
    return Object.values(MIDDLEWARE_KINDS).map((definition) => ({
        id: definition.id,
        traefikKey: definition.traefikKey,
        label: definition.label,
        phase: definition.phase,
        secret: definition.secret === true,
        configSchema: z.toJSONSchema(definition.schema),
        ...(definition.requirements === undefined
            ? {}
            : { requirements: definition.requirements }),
    }))
}

/** Every issue with `config` for `kind`; an empty list means it may render. */
export function validateMiddleware(
    kind: MiddlewareKindId,
    config: unknown,
    facts?: Pick<CapabilityFacts, 'tls' | 'traefikVersion'>
): readonly MiddlewareIssue[] {
    const definition = MIDDLEWARE_KINDS[kind]
    const parsed = definition.schema.safeParse(config)
    if (!parsed.success) {
        return parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
        }))
    }
    const issues = [
        ...(definition.validate?.(parsed.data as Record<string, unknown>) ??
            []),
    ]
    if (definition.requirements?.tls === true && facts?.tls === false) {
        issues.push({
            path: '',
            message: `${definition.label} needs TLS on the edge.`,
        })
    }
    return issues
}

/** The Traefik object for a valid definition, or null when it does not validate. */
export function renderMiddleware(
    kind: MiddlewareKindId,
    config: unknown
): Record<string, unknown> | null {
    const issues = validateMiddleware(kind, config)
    if (issues.length > 0) return null
    const definition = MIDDLEWARE_KINDS[kind]
    const parsed = definition.schema.parse(config) as Record<string, unknown>
    return definition.render(parsed)
}
