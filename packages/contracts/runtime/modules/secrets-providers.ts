import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { trimTrailingSlash } from '@deployer/shared-utils/strings'

/**
 * FEAT-143 — external secrets providers.
 *
 * ── ONE PROVIDER PER KIND ───────────────────────────────────────────────────
 * A reference names the provider KIND, not an instance: `vault://…` and
 * `infisical://…` (see `parseExternalSecretReference`). The platform therefore
 * stores one Vault configuration and one Infisical configuration. "Create" is
 * the first save, "update" replaces the document, and "delete" removes it; the
 * API is still list/get/put/delete so a screen never guesses which route exists.
 *
 * ── SECRETS ARE WRITE-ONLY ─────────────────────────────────────────────────
 * A Vault token, an AppRole secret id, an Infisical client secret and a
 * service token are sealed with the platform codec at rest. The read models
 * carry `has*` booleans only. An update omits a secret to keep the saved one,
 * sends `null` to clear it, or a string to replace it; `rotate` is the narrow
 * write that only replaces credential material.
 *
 * ── REFERENCES ARE URL-SHAPED ──────────────────────────────────────────────
 * `vault://<mount>/<path>#<field>` names the KV v2 mount (it must match the
 * saved configuration), the secret path and the field. `infisical://<path>/<key>`
 * names the secret path and key; the project and environment come from the
 * provider configuration. A missing key or a failed provider fails the deploy
 * with a sentence naming the environment variable and the reference — it never
 * becomes an empty value.
 *
 * Every exported symbol is prefixed `secretsProvider…` so the package barrel can
 * `export *` without collisions.
 */

export const secretsProviderKindSchema = z.enum(['vault', 'infisical'])
export type SecretsProviderKind = z.output<typeof secretsProviderKindSchema>

export const secretsProviderKindLabel: Readonly<
    Record<SecretsProviderKind, string>
> = {
    vault: 'HashiCorp Vault',
    infisical: 'Infisical',
}

const MAX_SECRET_CHARS = 16 * 1024
/** A PEM bundle. Bounded so a bad paste cannot fill the KV row. */
const MAX_CA_CHARS = 64 * 1024
const MAX_NAME_CHARS = 120
const MAX_URL_CHARS = 2_048

const providerNameSchema = z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(MAX_NAME_CHARS)

const providerUrlSchema = z
    .string()
    .trim()
    .min(1, 'URL is required')
    .max(MAX_URL_CHARS)

const optionalSecretSchema = z
    .string()
    .max(MAX_SECRET_CHARS, 'Credential is larger than 16 KiB')
    .nullable()

const caSchema = z
    .string()
    .max(MAX_CA_CHARS, 'Certificate bundle is larger than 64 KiB')
    .nullable()

/**
 * A provider URL is an origin plus an optional path prefix, never a query, a
 * fragment or embedded credentials. HTTP is accepted because a Vault or
 * Infisical instance on a private network is a real deployment; the console
 * warns when the transport is plaintext.
 */
export function parseSecretsProviderUrl(
    value: string,
    kind: SecretsProviderKind
): { url: string | null; problem: string | null } {
    const label = kind === 'vault' ? 'Vault address' : 'Infisical site URL'
    const raw = value.trim()
    if (raw === '') {
        return { url: null, problem: `Enter the ${label}` }
    }
    let url: URL
    try {
        url = new URL(raw)
    } catch {
        return {
            url: null,
            problem: `Enter a full URL for the ${label}, for example https://${kind === 'vault' ? 'vault.example.com:8200' : 'app.infisical.com'}`,
        }
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return {
            url: null,
            problem: `${label} must use https:// (or http:// on a trusted private network)`,
        }
    }
    if (url.username !== '' || url.password !== '') {
        return {
            url: null,
            problem: `Do not put credentials in the ${label}; configure the provider credentials instead`,
        }
    }
    if (url.hostname === '') {
        return { url: null, problem: `The ${label} must name a host` }
    }
    if (url.search !== '' || url.hash !== '') {
        return {
            url: null,
            problem: `The ${label} must not include a query or fragment`,
        }
    }
    const pathname = trimTrailingSlash(url.pathname)
    return { url: `${url.origin}${pathname}`, problem: null }
}

/** A CA is optional; when present it must look like one or more PEM certificates. */
const PEM_BEGIN = '-----BEGIN CERTIFICATE-----'
const PEM_END = '-----END CERTIFICATE-----'

function trimLeadingSlashes(value: string): string {
    let start = 0
    while (start < value.length && value[start] === '/') start += 1
    return value.slice(start)
}

function trimTrailingSlashes(value: string): string {
    let end = value.length
    while (end > 0 && value[end - 1] === '/') end -= 1
    return value.slice(0, end)
}

function isCertificateBase64(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index)
        const ok =
            (code >= 65 && code <= 90) ||
            (code >= 97 && code <= 122) ||
            (code >= 48 && code <= 57) ||
            code === 43 ||
            code === 47 ||
            code === 61
        if (!ok) return false
    }
    return true
}

export function secretsProviderCaProblem(
    value: string | null | undefined
): string | null {
    if (value === null || value === undefined || value.trim() === '') {
        return null
    }
    const pem = value.trim()
    const blocks: string[] = []
    let outside = ''
    let cursor = 0
    while (cursor < pem.length) {
        const start = pem.indexOf(PEM_BEGIN, cursor)
        if (start === -1) {
            outside += pem.slice(cursor)
            break
        }
        const end = pem.indexOf(PEM_END, start + PEM_BEGIN.length)
        if (end === -1) {
            return 'Enter a PEM certificate bundle (-----BEGIN CERTIFICATE----- … -----END CERTIFICATE-----)'
        }
        outside += pem.slice(cursor, start)
        const blockEnd = end + PEM_END.length
        blocks.push(pem.slice(start, blockEnd))
        cursor = blockEnd
    }
    if (blocks.length === 0) {
        return 'Enter a PEM certificate bundle (-----BEGIN CERTIFICATE----- … -----END CERTIFICATE-----)'
    }
    if (outside.trim() !== '') {
        return 'The CA bundle contains text outside the PEM certificate blocks'
    }
    for (const block of blocks) {
        const inner = block.slice(
            PEM_BEGIN.length,
            block.length - PEM_END.length
        )
        let body = ''
        for (const char of inner) {
            if (!/\s/.test(char)) body += char
        }
        if (body === '' || !isCertificateBase64(body)) {
            return 'The CA bundle contains an invalid base64 certificate body'
        }
    }
    return null
}

const withUrlRules = <
    T extends z.ZodType<
        {
            type: SecretsProviderKind
            caCertificate?: string | null
        } & Record<string, unknown>
    >,
>(
    schema: T
) =>
    schema.superRefine((value, ctx) => {
        const urlKey = value.type === 'vault' ? 'address' : 'siteUrl'
        const address = value[urlKey]
        if (typeof address === 'string') {
            const problem = parseSecretsProviderUrl(address, value.type).problem
            if (problem !== null) {
                ctx.addIssue({
                    code: 'custom',
                    path: [urlKey],
                    message: problem,
                })
            }
        }
        const caProblem = secretsProviderCaProblem(
            typeof value.caCertificate === 'string' ? value.caCertificate : null
        )
        if (caProblem !== null) {
            ctx.addIssue({
                code: 'custom',
                path: ['caCertificate'],
                message: caProblem,
            })
        }
    })

// ─── Vault ──────────────────────────────────────────────────────────────────

export const vaultAuthMethodSchema = z.enum(['token', 'approle'])
export type VaultAuthMethod = z.output<typeof vaultAuthMethodSchema>

const vaultMountSchema = z
    .string()
    .trim()
    .min(1, 'KV mount is required')
    .max(120)
    .regex(
        /^[A-Za-z0-9._-]+$/,
        'The KV mount is a single path segment (letters, digits, dot, underscore, dash)'
    )

const vaultNamespaceSchema = z.string().trim().max(256).nullable().default(null)

/** The complete stored configuration. Credentials are already sealed when stored. */
export const vaultSecretsProviderConfigSchema = withUrlRules(
    z.object({
        type: z.literal('vault'),
        enabled: z.boolean().default(true),
        name: providerNameSchema,
        address: providerUrlSchema,
        namespace: vaultNamespaceSchema,
        mount: vaultMountSchema.default('secret'),
        authMethod: vaultAuthMethodSchema.default('token'),
        token: optionalSecretSchema.default(null),
        roleId: z.string().trim().max(512).nullable().default(null),
        roleSecretId: optionalSecretSchema.default(null),
        caCertificate: caSchema.default(null),
    })
).superRefine((config, ctx) => {
    if (config.authMethod === 'token') {
        if (config.token === null || config.token.trim() === '') {
            ctx.addIssue({
                code: 'custom',
                path: ['token'],
                message: 'A Vault token is required for token authentication',
            })
        }
        return
    }
    if (config.roleId === null || config.roleId.trim() === '') {
        ctx.addIssue({
            code: 'custom',
            path: ['roleId'],
            message:
                'An AppRole role id is required for AppRole authentication',
        })
    }
    if (config.roleSecretId === null || config.roleSecretId.trim() === '') {
        ctx.addIssue({
            code: 'custom',
            path: ['roleSecretId'],
            message:
                'An AppRole secret id is required for AppRole authentication',
        })
    }
})
export type VaultSecretsProviderConfig = z.output<
    typeof vaultSecretsProviderConfigSchema
>

/**
 * The write body. Non-secret fields are a replace; a credential omitted keeps the
 * saved one, `null` clears it, a string replaces it.
 */
export const vaultSecretsProviderUpdateSchema = withUrlRules(
    z.object({
        type: z.literal('vault'),
        enabled: z.boolean().default(true),
        name: providerNameSchema,
        address: providerUrlSchema,
        namespace: vaultNamespaceSchema,
        mount: vaultMountSchema.default('secret'),
        authMethod: vaultAuthMethodSchema.default('token'),
        token: optionalSecretSchema.optional(),
        roleId: z.string().trim().max(512).nullable().default(null),
        roleSecretId: optionalSecretSchema.optional(),
        caCertificate: caSchema.optional(),
    })
).superRefine((config, ctx) => {
    if (
        config.authMethod === 'approle' &&
        (config.roleId === null || config.roleId.trim() === '')
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['roleId'],
            message:
                'An AppRole role id is required for AppRole authentication',
        })
    }
})
export type VaultSecretsProviderUpdate = z.input<
    typeof vaultSecretsProviderUpdateSchema
>

export const vaultSecretsProviderRotateSchema = z.object({
    type: z.literal('vault'),
    token: optionalSecretSchema.optional(),
    roleSecretId: optionalSecretSchema.optional(),
})
export type VaultSecretsProviderRotate = z.input<
    typeof vaultSecretsProviderRotateSchema
>

// ─── Infisical ──────────────────────────────────────────────────────────────

export const infisicalAuthMethodSchema = z.enum([
    'universal-auth',
    'service-token',
])
export type InfisicalAuthMethod = z.output<typeof infisicalAuthMethodSchema>

const infisicalIdentifierSchema = z
    .string()
    .trim()
    .min(1, 'Required')
    .max(200)
    .regex(
        /^[A-Za-z0-9._-]+$/,
        'Use letters, digits, dot, underscore and dash only'
    )

export const infisicalSecretsProviderConfigSchema = withUrlRules(
    z.object({
        type: z.literal('infisical'),
        enabled: z.boolean().default(true),
        name: providerNameSchema,
        siteUrl: providerUrlSchema,
        projectId: infisicalIdentifierSchema,
        environment: infisicalIdentifierSchema,
        authMethod: infisicalAuthMethodSchema.default('universal-auth'),
        clientId: z.string().trim().max(512).nullable().default(null),
        clientSecret: optionalSecretSchema.default(null),
        serviceToken: optionalSecretSchema.default(null),
        caCertificate: caSchema.default(null),
    })
).superRefine((config, ctx) => {
    if (config.authMethod === 'service-token') {
        if (config.serviceToken === null || config.serviceToken.trim() === '') {
            ctx.addIssue({
                code: 'custom',
                path: ['serviceToken'],
                message:
                    'A service token is required for service-token authentication',
            })
        }
        return
    }
    if (config.clientId === null || config.clientId.trim() === '') {
        ctx.addIssue({
            code: 'custom',
            path: ['clientId'],
            message:
                'A universal-auth client id is required for universal-auth authentication',
        })
    }
    if (config.clientSecret === null || config.clientSecret.trim() === '') {
        ctx.addIssue({
            code: 'custom',
            path: ['clientSecret'],
            message:
                'A universal-auth client secret is required for universal-auth authentication',
        })
    }
})
export type InfisicalSecretsProviderConfig = z.output<
    typeof infisicalSecretsProviderConfigSchema
>

export const infisicalSecretsProviderUpdateSchema = withUrlRules(
    z.object({
        type: z.literal('infisical'),
        enabled: z.boolean().default(true),
        name: providerNameSchema,
        siteUrl: providerUrlSchema,
        projectId: infisicalIdentifierSchema,
        environment: infisicalIdentifierSchema,
        authMethod: infisicalAuthMethodSchema.default('universal-auth'),
        clientId: z.string().trim().max(512).nullable().default(null),
        clientSecret: optionalSecretSchema.optional(),
        serviceToken: optionalSecretSchema.optional(),
        caCertificate: caSchema.optional(),
    })
).superRefine((config, ctx) => {
    if (
        config.authMethod === 'universal-auth' &&
        (config.clientId === null || config.clientId.trim() === '')
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['clientId'],
            message:
                'A universal-auth client id is required for universal-auth authentication',
        })
    }
})
export type InfisicalSecretsProviderUpdate = z.input<
    typeof infisicalSecretsProviderUpdateSchema
>

export const infisicalSecretsProviderRotateSchema = z.object({
    type: z.literal('infisical'),
    clientSecret: optionalSecretSchema.optional(),
    serviceToken: optionalSecretSchema.optional(),
})
export type InfisicalSecretsProviderRotate = z.input<
    typeof infisicalSecretsProviderRotateSchema
>

// ─── Write unions ───────────────────────────────────────────────────────────

export const secretsProviderUpdateSchema = z.discriminatedUnion('type', [
    vaultSecretsProviderUpdateSchema,
    infisicalSecretsProviderUpdateSchema,
])
export type SecretsProviderUpdate = z.input<typeof secretsProviderUpdateSchema>

export const secretsProviderRotateSchema = z.discriminatedUnion('type', [
    vaultSecretsProviderRotateSchema,
    infisicalSecretsProviderRotateSchema,
])
export type SecretsProviderRotate = z.input<typeof secretsProviderRotateSchema>

export const secretsProviderConfigSchema = z.discriminatedUnion('type', [
    vaultSecretsProviderConfigSchema,
    infisicalSecretsProviderConfigSchema,
])
export type SecretsProviderConfig = z.output<typeof secretsProviderConfigSchema>

// ─── Read models ────────────────────────────────────────────────────────────

export const vaultSecretsProviderViewSchema = z.object({
    type: z.literal('vault'),
    configured: z.boolean(),
    enabled: z.boolean(),
    name: z.string(),
    address: z.string(),
    namespace: z.string().nullable(),
    mount: z.string(),
    authMethod: vaultAuthMethodSchema,
    roleId: z.string().nullable(),
    hasToken: z.boolean(),
    hasRoleSecretId: z.boolean(),
    hasCaCertificate: z.boolean(),
    /** True when the stored URL is plain `http://`; the console warns, it is never implied. */
    insecure: z.boolean(),
    configError: z.string().nullable(),
    updatedAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
})
export type VaultSecretsProviderView = z.output<
    typeof vaultSecretsProviderViewSchema
>

export const infisicalSecretsProviderViewSchema = z.object({
    type: z.literal('infisical'),
    configured: z.boolean(),
    enabled: z.boolean(),
    name: z.string(),
    siteUrl: z.string(),
    projectId: z.string(),
    environment: z.string(),
    authMethod: infisicalAuthMethodSchema,
    clientId: z.string().nullable(),
    hasClientSecret: z.boolean(),
    hasServiceToken: z.boolean(),
    hasCaCertificate: z.boolean(),
    insecure: z.boolean(),
    configError: z.string().nullable(),
    updatedAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
})
export type InfisicalSecretsProviderView = z.output<
    typeof infisicalSecretsProviderViewSchema
>

export const secretsProviderViewSchema = z.discriminatedUnion('type', [
    vaultSecretsProviderViewSchema,
    infisicalSecretsProviderViewSchema,
])
export type SecretsProviderView = z.output<typeof secretsProviderViewSchema>

export const secretsProviderListSchema = z.object({
    providers: z.array(secretsProviderViewSchema),
})
export type SecretsProviderList = z.output<typeof secretsProviderListSchema>

/** One live answer for one saved provider. Never carries a credential. */
export const secretsProviderHealthSchema = z.object({
    provider: secretsProviderKindSchema,
    configured: z.boolean(),
    enabled: z.boolean(),
    ok: z.boolean(),
    message: z.string(),
    version: z.string().nullable(),
    latencyMs: z.number().int().nonnegative().nullable(),
    checkedAt: z.string().nullable(),
})
export type SecretsProviderHealth = z.output<typeof secretsProviderHealthSchema>

/** Metadata only: the key NAMES at a path, never a value. */
export const secretsProviderKeyPreviewSchema = z.object({
    provider: secretsProviderKindSchema,
    path: z.string(),
    keys: z.array(z.string()),
    fetchedAt: z.string(),
})
export type SecretsProviderKeyPreview = z.output<
    typeof secretsProviderKeyPreviewSchema
>

export const secretsProviderKeyPreviewBodySchema = z.object({
    path: z.string().trim().max(1_024).default('/'),
})
export type SecretsProviderKeyPreviewBody = z.input<
    typeof secretsProviderKeyPreviewBodySchema
>

export const secretsProviderDeletedSchema = z.object({
    provider: secretsProviderKindSchema,
    deleted: z.literal(true),
})
export type SecretsProviderDeleted = z.output<
    typeof secretsProviderDeletedSchema
>

// ─── Reference grammar ──────────────────────────────────────────────────────

const REFERENCE_KEY = /^[A-Za-z0-9._-]+$/
const WHITESPACE = /\s/

export type VaultExternalSecretReference = {
    readonly provider: 'vault'
    readonly mount: string
    readonly path: string
    readonly key: string
}

export type InfisicalExternalSecretReference = {
    readonly provider: 'infisical'
    readonly path: string
    readonly key: string
}

export type ExternalSecretReference =
    VaultExternalSecretReference | InfisicalExternalSecretReference

/** `vault://secret/prod/db#password` → mount `secret`, path `prod/db`, key `password`. */
export function parseVaultExternalSecretReference(
    value: string
): VaultExternalSecretReference | null {
    if (!value.startsWith('vault://') || WHITESPACE.test(value)) return null
    const rest = value.slice('vault://'.length)
    const hash = rest.indexOf('#')
    if (hash <= 0 || hash !== rest.lastIndexOf('#')) return null
    const location = rest.slice(0, hash)
    const key = rest.slice(hash + 1)
    if (!REFERENCE_KEY.test(key)) return null

    const slash = location.indexOf('/')
    if (slash <= 0 || slash === location.length - 1) return null
    const mount = location.slice(0, slash)
    if (!/^[A-Za-z0-9._-]+$/.test(mount)) return null
    const path = location.slice(slash + 1)
    const segments = path.split('/')
    if (
        segments.length === 0 ||
        segments.some(
            (segment) => segment === '' || segment === '.' || segment === '..'
        )
    ) {
        return null
    }
    return { provider: 'vault', mount, path, key }
}

/**
 * `infisical://prod/db/DB_PASSWORD` → path `/prod/db`, key `DB_PASSWORD`.
 * `infisical://DB_PASSWORD` → path `/`, key `DB_PASSWORD`.
 */
export function parseInfisicalExternalSecretReference(
    value: string
): InfisicalExternalSecretReference | null {
    if (!value.startsWith('infisical://') || WHITESPACE.test(value)) {
        return null
    }
    const rest = trimLeadingSlashes(value.slice('infisical://'.length))
    const segments = rest.split('/')
    const key = segments.pop()
    if (key === undefined || !REFERENCE_KEY.test(key)) return null
    if (
        segments.some(
            (segment) => segment === '' || segment === '.' || segment === '..'
        )
    ) {
        return null
    }
    return {
        provider: 'infisical',
        path: segments.length === 0 ? '/' : `/${segments.join('/')}`,
        key,
    }
}

/** Parse either supported reference; a non-reference is a literal and returns `null`. */
export function parseExternalSecretReference(
    value: unknown
): ExternalSecretReference | null {
    if (typeof value !== 'string') return null
    if (value.startsWith('vault://')) {
        return parseVaultExternalSecretReference(value)
    }
    if (value.startsWith('infisical://')) {
        return parseInfisicalExternalSecretReference(value)
    }
    return null
}

export function vaultExternalSecretReference(input: {
    mount: string
    path: string
    key: string
}): string {
    return `vault://${input.mount}/${trimLeadingSlashes(input.path)}#${input.key}`
}

export function infisicalExternalSecretReference(input: {
    path: string
    key: string
}): string {
    const path = trimTrailingSlashes(trimLeadingSlashes(input.path))
    return path === ''
        ? `infisical://${input.key}`
        : `infisical://${path}/${input.key}`
}

/** A sentence for a broken reference; used by the console's picker. */
export function externalSecretReferenceProblem(value: string): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return 'Enter a reference'
    if (
        !trimmed.startsWith('vault://') &&
        !trimmed.startsWith('infisical://')
    ) {
        return 'A reference starts with vault:// or infisical://'
    }
    return parseExternalSecretReference(trimmed) === null
        ? trimmed.startsWith('vault://')
            ? 'Use vault://<mount>/<path>#<field>'
            : 'Use infisical://<path>/<key>'
        : null
}

// ─── Contracts ──────────────────────────────────────────────────────────────

const viewOps = standard.zod(
    z.object({ type: secretsProviderKindSchema }),
    'secretsProvider'
)
const listOps = standard.zod(secretsProviderListSchema, 'secretsProviderList')
const healthOps = standard.zod(
    secretsProviderHealthSchema,
    'secretsProviderHealth'
)
const previewOps = standard.zod(
    secretsProviderKeyPreviewSchema,
    'secretsProviderKeyPreview'
)
const deletedOps = standard.zod(
    secretsProviderDeletedSchema,
    'secretsProviderDeleted'
)

const providerPath = z.object({ provider: secretsProviderKindSchema })

export const secretsProviderListContract = listOps
    .list()
    .path('/')
    .input(z.object({}))
    .output(secretsProviderListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const secretsProviderGetContract = viewOps
    .read()
    .path('/{provider}')
    .input((b) => b.params(providerPath))
    .output(secretsProviderViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Create on first save, replace afterwards. The path kind and body kind must agree. */
export const secretsProviderUpsertContract = viewOps
    .create()
    .method('PUT')
    .path('/{provider}')
    .input((b) => b.params(providerPath).body(secretsProviderUpdateSchema))
    .output(secretsProviderViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Refused while a service or environment variable references the provider. */
export const secretsProviderDeleteContract = deletedOps
    .delete()
    .path('/{provider}')
    .input((b) => b.params(providerPath))
    .output(secretsProviderDeletedSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** A live test of the SAVED configuration; the request never supplies a URL or token. */
export const secretsProviderTestContract = healthOps
    .create()
    .path('/{provider}/test')
    .input((b) => b.params(providerPath).body(z.object({}).optional()))
    .output(secretsProviderHealthSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const secretsProviderStatusContract = healthOps
    .read()
    .path('/{provider}/status')
    .input((b) => b.params(providerPath).body(z.object({}).optional()))
    .output(secretsProviderHealthSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Key names only; the provider's values are never returned, logged or cached. */
export const secretsProviderKeysContract = previewOps
    .create()
    .path('/{provider}/keys')
    .input((b) =>
        b.params(providerPath).body(secretsProviderKeyPreviewBodySchema)
    )
    .output(secretsProviderKeyPreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Replace credential material without re-sending the whole configuration. */
export const secretsProviderRotateContract = viewOps
    .create()
    .path('/{provider}/rotate')
    .input((b) => b.params(providerPath).body(secretsProviderRotateSchema))
    .output(secretsProviderViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const secretsProviderContract = oc
    .meta(
        openapi({ tags: ['Secrets Providers'], prefix: '/secrets-providers' })
    )
    .router({
        list: secretsProviderListContract,
        get: secretsProviderGetContract,
        upsert: secretsProviderUpsertContract,
        delete: secretsProviderDeleteContract,
        test: secretsProviderTestContract,
        status: secretsProviderStatusContract,
        keys: secretsProviderKeysContract,
        rotate: secretsProviderRotateContract,
    })

export type SecretsProviderContract = typeof secretsProviderContract

// ─── Platform named secrets (G09) ───────────────────────────────────────────

export const platformSecretKindSchema = z.enum(['string', 'secret', 'file'])
export type PlatformSecretKind = z.output<typeof platformSecretKindSchema>

export const PLATFORM_SECRET_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/
export const PLATFORM_SECRET_MAX_VALUE_BYTES: Readonly<
    Record<PlatformSecretKind, number>
> = {
    string: 64 * 1024,
    secret: 64 * 1024,
    file: 1024 * 1024,
}

export const platformSecretKeySchema = z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(
        PLATFORM_SECRET_KEY_PATTERN,
        'Use a key starting with a letter or digit: letters, digits, dot, underscore, dash or slash'
    )

export const platformSecretValueSchema = z
    .string()
    .max(1024 * 1024, 'A secret value is larger than 1 MiB')

export const platformSecretSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    key: z.string(),
    kind: platformSecretKindSchema,
    description: z.string().nullable(),
    currentVersion: z.number().int().positive(),
    metadata: z.record(z.string(), z.unknown()),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    rowVersion: z.number().int().positive(),
})
export type PlatformSecretView = z.output<typeof platformSecretSchema>

export const platformSecretVersionSchema = z.object({
    id: z.uuid(),
    secretId: z.uuid(),
    version: z.number().int().positive(),
    kind: platformSecretKindSchema,
    sizeBytes: z.number().int().nonnegative(),
    origin: z.enum(['create', 'update', 'rotate']),
    metadata: z.record(z.string(), z.unknown()),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
})
export type PlatformSecretVersionView = z.output<
    typeof platformSecretVersionSchema
>

export const platformSecretCreateSchema = z.object({
    key: platformSecretKeySchema,
    kind: platformSecretKindSchema,
    value: platformSecretValueSchema,
    description: z.string().trim().max(500).nullable().optional(),
    projectId: z.uuid().nullable().optional(),
    environmentId: z.uuid().nullable().optional(),
})
export type PlatformSecretCreate = z.output<typeof platformSecretCreateSchema>

export const platformSecretUpdateSchema = z.object({
    value: platformSecretValueSchema.optional(),
    description: z.string().trim().max(500).nullable().optional(),
})
export type PlatformSecretUpdate = z.output<typeof platformSecretUpdateSchema>

export const platformSecretRotateSchema = z.object({
    value: platformSecretValueSchema,
})
export type PlatformSecretRotate = z.output<typeof platformSecretRotateSchema>

export const platformSecretRevealSchema = z.object({
    id: z.uuid(),
    key: z.string(),
    kind: platformSecretKindSchema,
    version: z.number().int().positive(),
    value: z.string(),
    revealedAt: z.string(),
})
export type PlatformSecretReveal = z.output<typeof platformSecretRevealSchema>

export const platformSecretDeleteResultSchema = z.object({
    deleted: z.literal(true),
})

export const platformSecretListQuerySchema = z.object({
    projectId: z.uuid().optional(),
    environmentId: z.uuid().optional(),
    kind: platformSecretKindSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
})
export type PlatformSecretListQuery = z.output<
    typeof platformSecretListQuerySchema
>

export const platformSecretListSchema = z.object({
    secrets: z.array(platformSecretSchema),
    total: z.number().int().nonnegative(),
})
export type PlatformSecretList = z.output<typeof platformSecretListSchema>

export const platformSecretHistorySchema = z.object({
    secretId: z.uuid(),
    versions: z.array(platformSecretVersionSchema),
})
export type PlatformSecretHistory = z.output<typeof platformSecretHistorySchema>

export const platformSecretAuditEventSchema = z.object({
    id: z.uuid(),
    secretId: z.uuid().nullable(),
    action: z.enum(['created', 'updated', 'rotated', 'revealed', 'deleted']),
    version: z.number().int().nullable(),
    actorId: z.string().nullable(),
    createdAt: z.string(),
})
export type PlatformSecretAuditEvent = z.output<
    typeof platformSecretAuditEventSchema
>

const platformSecretOps = standard.zod(platformSecretSchema, 'platformSecret')
const platformSecretListOps = standard.zod(
    platformSecretListSchema,
    'platformSecretList'
)
const platformSecretRevealOps = standard.zod(
    platformSecretRevealSchema,
    'platformSecretReveal'
)
const platformSecretHistoryOps = standard.zod(
    platformSecretHistorySchema,
    'platformSecretHistory'
)
const platformSecretDeleteOps = standard.zod(
    platformSecretDeleteResultSchema,
    'platformSecretDelete'
)
const platformSecretIdPath = z.object({ secretId: z.uuid() })

export const platformSecretListContract = platformSecretListOps
    .list()
    .path('/')
    .input((b) => b.query(platformSecretListQuerySchema))
    .output(platformSecretListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretCreateContract = platformSecretOps
    .create()
    .path('/')
    .input((b) => b.body(platformSecretCreateSchema))
    .output(platformSecretSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretGetContract = platformSecretOps
    .read({ idFieldName: 'secretId' })
    .path('/{secretId}')
    .input((b) => b.params(platformSecretIdPath))
    .output(platformSecretSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretUpdateContract = platformSecretOps
    .update({ idFieldName: 'secretId' })
    .path('/{secretId}')
    .input((b) =>
        b.params(platformSecretIdPath).body(platformSecretUpdateSchema)
    )
    .output(platformSecretSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretRotateContract = platformSecretOps
    .create()
    .path('/{secretId}/rotate')
    .input((b) =>
        b.params(platformSecretIdPath).body(platformSecretRotateSchema)
    )
    .output(platformSecretSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretRevealContract = platformSecretRevealOps
    .create()
    .path('/{secretId}/reveal')
    .input((b) => b.params(platformSecretIdPath).body(z.object({}).optional()))
    .output(platformSecretRevealSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretHistoryContract = platformSecretHistoryOps
    .read()
    .path('/{secretId}/versions')
    .input((b) => b.params(platformSecretIdPath))
    .output(platformSecretHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretDeleteContract = platformSecretDeleteOps
    .delete()
    .path('/{secretId}')
    .input((b) => b.params(platformSecretIdPath))
    .output(platformSecretDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformSecretsContract = oc
    .meta(openapi({ tags: ['Platform Secrets'], prefix: '/platform-secrets' }))
    .router({
        list: platformSecretListContract,
        create: platformSecretCreateContract,
        get: platformSecretGetContract,
        update: platformSecretUpdateContract,
        rotate: platformSecretRotateContract,
        reveal: platformSecretRevealContract,
        history: platformSecretHistoryContract,
        delete: platformSecretDeleteContract,
    })

export type PlatformSecretsContract = typeof platformSecretsContract
