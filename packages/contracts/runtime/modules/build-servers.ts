import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * FEAT-044 — a remote Docker build server.
 *
 * ── WHAT THIS IS ────────────────────────────────────────────────────────────
 * One operator-registered Docker daemon, reached over TLS, that builds the
 * image for `dockerfile`, `static` and generated-Dockerfile builds. The image is
 * pushed to the configured registry from the remote daemon, and the runtime
 * deploys the digest reference exactly as it does for a local build.
 *
 * ── WHY A SINGLETON ─────────────────────────────────────────────────────────
 * A platform has one build target at a time; the concurrency setting and the
 * fallback policy describe that target. Adding a second selectable server later
 * is a list in the same `app_config` key, not a schema migration.
 *
 * ── SECRETS ─────────────────────────────────────────────────────────────────
 * The CA certificate, client certificate and client key are write-only. Reads
 * report `has*` booleans only, and the runtime stores the material sealed with
 * the platform codec. An update that omits a secret keeps the stored value;
 * `null` clears it. That is why the update schema has three-state secret fields.
 *
 * Every exported symbol is prefixed `buildServer…` so the package barrel can
 * `export *` without collisions.
 */

export const buildServerFallbackPolicySchema = z.enum(['fail', 'local'])
export type BuildServerFallbackPolicy = z.output<
    typeof buildServerFallbackPolicySchema
>

/** The PEM blocks Docker accepts. Bounded so a bad paste cannot fill the KV row. */
const MAX_TLS_MATERIAL_CHARS = 64 * 1024

export const buildServerTlsMaterialSchema = z
    .string()
    .max(MAX_TLS_MATERIAL_CHARS, 'TLS material is larger than 64 KiB')
    .nullable()

export type BuildServerAddress = {
    /** The canonical origin, e.g. `https://build.example.com:2376`. */
    readonly origin: string
    /** The host dockerode dials (IPv6 brackets removed). */
    readonly host: string
    readonly port: number
    readonly protocol: 'http' | 'https'
}

/**
 * Parse and validate a daemon URL.
 *
 * The URL is an ORIGIN, not an endpoint: dockerode adds `/info`, `/build` and
 * the rest, so a path (`/v1.44`), query or credential has no place here. A port
 * is required because Docker's defaults are different for TLS (2376) and
 * plaintext (2375) and guessing one would silently reach the wrong port.
 *
 * `allowInsecure` is the explicit opt-in for `http://`: the default refuses it
 * because an unauthenticated build daemon can run arbitrary images.
 */
export function parseBuildServerUrl(
    value: string,
    allowInsecure: boolean
): { address: BuildServerAddress | null; problem: string | null } {
    const raw = value.trim()
    if (raw === '') {
        return {
            address: null,
            problem:
                'Enter the Docker daemon URL, for example https://build.example.com:2376',
        }
    }
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        return {
            address: null,
            problem:
                'Enter a full URL, for example https://build.example.com:2376',
        }
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return {
            address: null,
            problem:
                'The Docker daemon URL must use https:// (or http:// with the insecure opt-in)',
        }
    }
    const secure = url.protocol === 'https:'
    if (!secure && !allowInsecure) {
        return {
            address: null,
            problem:
                'A remote build server must use https://. Allow insecure HTTP only for a trusted private network.',
        }
    }
    if (url.username !== '' || url.password !== '') {
        return {
            address: null,
            problem:
                'Do not put credentials in the URL; configure the client certificate and key instead',
        }
    }
    if (url.pathname !== '' && url.pathname !== '/') {
        return {
            address: null,
            problem: 'Use the daemon origin only, without a path',
        }
    }
    if (url.search !== '' || url.hash !== '') {
        return {
            address: null,
            problem: 'Use the daemon origin only, without a query or fragment',
        }
    }
    if (url.port === '') {
        return {
            address: null,
            problem:
                'Include the daemon port, for example https://build.example.com:2376',
        }
    }
    const port = Number(url.port)
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        return {
            address: null,
            problem: 'The daemon port must be a whole number from 1 to 65535',
        }
    }
    const host =
        url.hostname.startsWith('[') && url.hostname.endsWith(']')
            ? url.hostname.slice(1, -1)
            : url.hostname
    if (host === '') {
        return { address: null, problem: 'The URL must name a host' }
    }
    return {
        address: {
            origin: url.origin,
            host,
            port,
            protocol: secure ? 'https' : 'http',
        },
        problem: null,
    }
}

/** The canonical URL when valid; null when the input is not a valid daemon URL. */
export function normalizeBuildServerUrl(
    value: string,
    allowInsecure: boolean
): string | null {
    return parseBuildServerUrl(value, allowInsecure).address?.origin ?? null
}

export const buildServerConfigObjectSchema = z.object({
    /**
     * Off by default: a new install builds locally until an operator registers a
     * daemon and turns it on.
     */
    enabled: z.boolean().default(false),
    /** Required display name, used in the console and build logs. */
    name: z.string().trim().min(1, 'Name is required').max(120),
    /** `https://host:port`; `http://` only with `allowInsecure`. */
    url: z.string().trim().min(1, 'URL is required').max(2_048),
    /** Explicit opt-in for a plaintext daemon on a trusted private network. */
    allowInsecure: z.boolean().default(false),
    /** How many builds may run at once on this daemon. */
    concurrency: z.number().int().min(1).max(10).default(1),
    /** `fail` refuses; `local` runs on the deploy node only when explicitly chosen. */
    fallbackPolicy: buildServerFallbackPolicySchema.default('fail'),
    /** An optional human label for the machine, never used as an identifier. */
    label: z.string().trim().max(120).nullable().default(null),
    /** PEM CA bundle used to verify the daemon certificate. */
    caCertificate: buildServerTlsMaterialSchema.default(null),
    /** PEM client certificate presented to the daemon. */
    clientCertificate: buildServerTlsMaterialSchema.default(null),
    /** PEM private key for the client certificate. */
    clientKey: buildServerTlsMaterialSchema.default(null),
})
export type BuildServerConfig = z.output<typeof buildServerConfigObjectSchema>

/**
 * The write body for the whole document. Non-secret fields are a replace (the
 * console sends them all); a secret omitted keeps the stored one and `null`
 * clears it.
 */
export const buildServerUpdateSchema = z.object({
    enabled: z.boolean().default(false),
    name: z.string().trim().min(1, 'Name is required').max(120),
    url: z.string().trim().min(1, 'URL is required').max(2_048),
    allowInsecure: z.boolean().default(false),
    concurrency: z.number().int().min(1).max(10).default(1),
    fallbackPolicy: buildServerFallbackPolicySchema.default('fail'),
    label: z.string().trim().max(120).nullable().default(null),
    caCertificate: buildServerTlsMaterialSchema.optional(),
    clientCertificate: buildServerTlsMaterialSchema.optional(),
    clientKey: buildServerTlsMaterialSchema.optional(),
})
export type BuildServerUpdate = z.input<typeof buildServerUpdateSchema>

const withUrlRules = <
    T extends z.ZodType<{ url: string; allowInsecure: boolean }>,
>(
    schema: T
) =>
    schema.superRefine((value, ctx) => {
        const problem = parseBuildServerUrl(
            value.url,
            value.allowInsecure
        ).problem
        if (problem !== null) {
            ctx.addIssue({
                code: 'custom',
                path: ['url'],
                message: problem,
            })
        }
    })

/** The validated stored configuration: a client certificate and key travel as a pair. */
export const buildServerConfigSchema = withUrlRules(
    buildServerConfigObjectSchema
).superRefine((config, ctx) => {
    const hasCertificate = (config.clientCertificate ?? '').trim() !== ''
    const hasKey = (config.clientKey ?? '').trim() !== ''
    if (hasCertificate !== hasKey) {
        ctx.addIssue({
            code: 'custom',
            path: [hasCertificate ? 'clientKey' : 'clientCertificate'],
            message:
                'A client certificate and its private key must be configured together',
        })
    }
})

export const buildServerUpdateBodySchema = withUrlRules(buildServerUpdateSchema)

/**
 * The redacted read model. `has*` says whether material is stored, never what it
 * is; the console uses it to keep "leave empty to keep the saved value" honest.
 */
export const buildServerConfigViewSchema = z.object({
    configured: z.boolean(),
    enabled: z.boolean(),
    name: z.string(),
    url: z.string(),
    allowInsecure: z.boolean(),
    concurrency: z.number().int(),
    fallbackPolicy: buildServerFallbackPolicySchema,
    label: z.string().nullable(),
    hasCaCertificate: z.boolean(),
    hasClientCertificate: z.boolean(),
    hasClientKey: z.boolean(),
    /** Why a stored row could not be read; null when the row is absent or valid. */
    configError: z.string().nullable(),
    updatedAt: z.string().nullable(),
})
export type BuildServerConfigView = z.output<typeof buildServerConfigViewSchema>

export const buildServerProbeSchema = z.object({
    reachable: z.boolean(),
    /** `GET /info`'s `ServerVersion`. */
    serverVersion: z.string().nullable(),
    /** `OperatingSystem`, when the daemon reports it. */
    os: z.string().nullable(),
    /** `Architecture`, when the daemon reports it. */
    arch: z.string().nullable(),
    /** `Containers` from `/info`; null when the daemon did not report a count. */
    containers: z.number().int().nonnegative().nullable(),
    /** `Images` from `/info`; null when the daemon did not report a count. */
    images: z.number().int().nonnegative().nullable(),
    /** The failure sentence, or null when the probe answered. */
    error: z.string().nullable(),
})
export type BuildServerProbe = z.output<typeof buildServerProbeSchema>

export const buildServerTestResultSchema = buildServerProbeSchema.extend({
    /** The origin that was dialled, never a certificate or key. */
    url: z.string(),
    testedAt: z.string(),
})
export type BuildServerTestResult = z.output<typeof buildServerTestResultSchema>

export const buildServerCapacitySchema = z.object({
    /** Configured maximum concurrent builds. */
    concurrency: z.number().int().nonnegative(),
    /** Builds holding a slot right now on this runtime process. */
    inUse: z.number().int().nonnegative(),
    /** `concurrency - inUse`, floored at zero. */
    available: z.number().int().nonnegative(),
})
export type BuildServerCapacity = z.output<typeof buildServerCapacitySchema>

export const buildServerStatusSchema = z.object({
    configured: z.boolean(),
    enabled: z.boolean(),
    name: z.string().nullable(),
    label: z.string().nullable(),
    url: z.string().nullable(),
    allowInsecure: z.boolean(),
    reachable: z.boolean(),
    serverVersion: z.string().nullable(),
    os: z.string().nullable(),
    arch: z.string().nullable(),
    containers: z.number().int().nonnegative().nullable(),
    images: z.number().int().nonnegative().nullable(),
    capacity: buildServerCapacitySchema,
    fallbackPolicy: buildServerFallbackPolicySchema,
    /**
     * False means a remote build would be REFUSED: the built image must be
     * pullable by the deploy node, so a registry is not optional.
     */
    registryConfigured: z.boolean(),
    /** The configured registry prefix, when there is one. */
    registryPrefix: z.string().nullable(),
    /** The current probe failure, or why the stored document is unreadable. */
    lastError: z.string().nullable(),
    checkedAt: z.string().nullable(),
})
export type BuildServerStatus = z.output<typeof buildServerStatusSchema>

const configOps = standard.zod(
    buildServerConfigObjectSchema,
    'buildServerConfig'
)
const statusOps = standard.zod(buildServerStatusSchema, 'buildServerStatus')
const testOps = standard.zod(buildServerTestResultSchema, 'buildServerTest')

export const buildServerGetContract = configOps
    .read()
    .path('/')
    .input(z.object({}))
    .output(buildServerConfigViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildServerUpdateContract = configOps
    .create()
    .method('PUT')
    .path('/')
    .input((b) => b.body(buildServerUpdateBodySchema))
    .output(buildServerConfigViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Test the SAVED configuration, so the probe cannot be pointed anywhere by a body. */
export const buildServerTestContract = testOps
    .create()
    .path('/test')
    .input(z.object({}))
    .output(buildServerTestResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildServerStatusContract = statusOps
    .read()
    .path('/status')
    .input(z.object({}))
    .output(buildServerStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const buildServerContract = oc
    .meta(openapi({ tags: ['Build Servers'], prefix: '/build-servers' }))
    .router({
        get: buildServerGetContract,
        update: buildServerUpdateContract,
        test: buildServerTestContract,
        status: buildServerStatusContract,
    })

export type BuildServerContract = typeof buildServerContract
