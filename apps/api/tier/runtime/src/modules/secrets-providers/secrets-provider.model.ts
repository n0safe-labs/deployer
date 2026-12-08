import z from 'zod/v4'

import {
    decryptSecret,
    encryptSecret,
    isSealedValue,
} from '@deployer/nest-schema/codecs/codec-registry'
import {
    infisicalSecretsProviderConfigSchema,
    parseSecretsProviderUrl,
    secretsProviderCaProblem,
    secretsProviderKindLabel,
    secretsProviderRotateSchema,
    secretsProviderUpdateSchema,
    vaultSecretsProviderConfigSchema,
    type InfisicalSecretsProviderConfig,
    type InfisicalSecretsProviderView,
    type SecretsProviderConfig,
    type SecretsProviderKind,
    type SecretsProviderRotate,
    type SecretsProviderUpdate,
    type SecretsProviderView,
    type VaultSecretsProviderConfig,
    type VaultSecretsProviderView,
} from '@deployer/runtime-contracts/modules/secrets-providers'

/**
 * FEAT-143 — the stored provider document and its redacted view.
 *
 * The document lives in `app_config` as JSON, one row per kind, so no migration
 * is needed. Credentials are sealed with the platform's existing column codec
 * before they reach the row; the read model never opens them, it only reports
 * whether one is stored.
 */

export const SECRETS_PROVIDER_CONFIG_DESCRIPTION =
    'External secrets provider (FEAT-143)'

export function secretsProviderConfigKey(kind: SecretsProviderKind): string {
    return `secrets.provider.${kind}`
}

const sealedValueSchema = z.string().nullable()

const storedVaultSchema = z.object({
    type: z.literal('vault'),
    v: z.literal(1),
    enabled: z.boolean(),
    name: z.string().min(1).max(120),
    address: z.string().min(1).max(2_048),
    namespace: z.string().nullable(),
    mount: z.string().min(1).max(120),
    authMethod: z.enum(['token', 'approle']),
    token: sealedValueSchema,
    roleId: z.string().nullable(),
    roleSecretId: sealedValueSchema,
    caCertificate: z.string().nullable(),
})
export type StoredVaultSecretsProvider = z.output<typeof storedVaultSchema>

const storedInfisicalSchema = z.object({
    type: z.literal('infisical'),
    v: z.literal(1),
    enabled: z.boolean(),
    name: z.string().min(1).max(120),
    siteUrl: z.string().min(1).max(2_048),
    projectId: z.string().min(1).max(200),
    environment: z.string().min(1).max(200),
    authMethod: z.enum(['universal-auth', 'service-token']),
    clientId: z.string().nullable(),
    clientSecret: sealedValueSchema,
    serviceToken: sealedValueSchema,
    caCertificate: z.string().nullable(),
})
export type StoredInfisicalSecretsProvider = z.output<
    typeof storedInfisicalSchema
>

export const storedSecretsProviderSchema = z.discriminatedUnion('type', [
    storedVaultSchema,
    storedInfisicalSchema,
])
export type StoredSecretsProvider = z.output<typeof storedSecretsProviderSchema>

export type StoredSecretsProviderRead =
    | { readonly state: 'absent' }
    | {
          readonly state: 'invalid'
          readonly reason: string
          readonly updatedAt: string | null
      }
    | {
          readonly state: 'ready'
          readonly stored: StoredSecretsProvider
          readonly updatedAt: string | null
          readonly updatedBy: string | null
      }

export type SecretsProviderConfigRead =
    | { readonly state: 'absent' }
    | {
          readonly state: 'invalid'
          readonly reason: string
          readonly updatedAt: string | null
      }
    | {
          readonly state: 'ready'
          readonly config: SecretsProviderConfig
          readonly stored: StoredSecretsProvider
          readonly updatedAt: string | null
          readonly updatedBy: string | null
      }

function sealValue(value: string | null): string | null {
    if (value === null) return null
    if (value.trim() === '') return null
    return isSealedValue(value) ? value : encryptSecret(value)
}

function openValue(value: string | null): string | null {
    if (value === null || value.trim() === '') return null
    return decryptSecret(value)
}

/** Seal the credentials of a validated document; never log the result or input. */
export function sealSecretsProvider(
    config: SecretsProviderConfig
): StoredSecretsProvider {
    if (config.type === 'vault') {
        return {
            type: 'vault',
            v: 1,
            enabled: config.enabled,
            name: config.name,
            address: config.address,
            namespace: config.namespace,
            mount: config.mount,
            authMethod: config.authMethod,
            token: sealValue(config.token),
            roleId: config.roleId,
            roleSecretId: sealValue(config.roleSecretId),
            caCertificate: config.caCertificate,
        }
    }
    return {
        type: 'infisical',
        v: 1,
        enabled: config.enabled,
        name: config.name,
        siteUrl: config.siteUrl,
        projectId: config.projectId,
        environment: config.environment,
        authMethod: config.authMethod,
        clientId: config.clientId,
        clientSecret: sealValue(config.clientSecret),
        serviceToken: sealValue(config.serviceToken),
        caCertificate: config.caCertificate,
    }
}

/** Open and validate the stored document. Throws when the envelope cannot be opened. */
export function openSecretsProvider(
    stored: StoredSecretsProvider
): SecretsProviderConfig {
    if (stored.type === 'vault') {
        return vaultSecretsProviderConfigSchema.parse({
            ...stored,
            token: openValue(stored.token),
            roleSecretId: openValue(stored.roleSecretId),
        })
    }
    return infisicalSecretsProviderConfigSchema.parse({
        ...stored,
        clientSecret: openValue(stored.clientSecret),
        serviceToken: openValue(stored.serviceToken),
    })
}

export function parseStoredSecretsProvider(
    value: string
): StoredSecretsProvider | null {
    try {
        const parsed: unknown = JSON.parse(value)
        const result = storedSecretsProviderSchema.safeParse(parsed)
        return result.success ? result.data : null
    } catch {
        return null
    }
}

const EMPTY_VAULT_VIEW: VaultSecretsProviderView = {
    type: 'vault',
    configured: false,
    enabled: false,
    name: '',
    address: '',
    namespace: null,
    mount: 'secret',
    authMethod: 'token',
    roleId: null,
    hasToken: false,
    hasRoleSecretId: false,
    hasCaCertificate: false,
    insecure: false,
    configError: null,
    updatedAt: null,
    updatedBy: null,
}

const EMPTY_INFISICAL_VIEW: InfisicalSecretsProviderView = {
    type: 'infisical',
    configured: false,
    enabled: false,
    name: '',
    siteUrl: '',
    projectId: '',
    environment: '',
    authMethod: 'universal-auth',
    clientId: null,
    hasClientSecret: false,
    hasServiceToken: false,
    hasCaCertificate: false,
    insecure: false,
    configError: null,
    updatedAt: null,
    updatedBy: null,
}

function updatedAtOf(value: Date | string | null): string | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.getTime()) ? String(value) : date.toISOString()
}

function invalidView(
    kind: SecretsProviderKind,
    read: Extract<StoredSecretsProviderRead, { state: 'invalid' }>
): SecretsProviderView {
    return {
        ...(kind === 'vault' ? EMPTY_VAULT_VIEW : EMPTY_INFISICAL_VIEW),
        configured: true,
        configError: read.reason,
        updatedAt: updatedAtOf(read.updatedAt),
    }
}

/**
 * The console read model. It reads the SEALED document, so this path does not
 * decrypt a token; it reports only that one is present.
 */
export function secretsProviderView(
    kind: SecretsProviderKind,
    read: StoredSecretsProviderRead
): SecretsProviderView {
    if (read.state === 'absent') {
        return kind === 'vault' ? EMPTY_VAULT_VIEW : EMPTY_INFISICAL_VIEW
    }
    if (read.state === 'invalid') return invalidView(kind, read)
    const stored = read.stored
    if (stored.type !== kind) {
        return invalidView(kind, {
            state: 'invalid',
            reason: `The stored document is a ${secretsProviderKindLabel[stored.type]} configuration, not ${secretsProviderKindLabel[kind]}`,
            updatedAt: read.updatedAt,
        })
    }
    const stamp = updatedAtOf(read.updatedAt)
    if (stored.type === 'vault') {
        return {
            type: 'vault',
            configured: true,
            enabled: stored.enabled,
            name: stored.name,
            address: stored.address,
            namespace: stored.namespace,
            mount: stored.mount,
            authMethod: stored.authMethod,
            roleId: stored.roleId,
            hasToken: stored.token !== null,
            hasRoleSecretId: stored.roleSecretId !== null,
            hasCaCertificate: stored.caCertificate !== null,
            insecure: stored.address.startsWith('http://'),
            configError:
                parseSecretsProviderUrl(stored.address, 'vault').problem ??
                secretsProviderCaProblem(stored.caCertificate),
            updatedAt: stamp,
            updatedBy: read.updatedBy,
        }
    }
    return {
        type: 'infisical',
        configured: true,
        enabled: stored.enabled,
        name: stored.name,
        siteUrl: stored.siteUrl,
        projectId: stored.projectId,
        environment: stored.environment,
        authMethod: stored.authMethod,
        clientId: stored.clientId,
        hasClientSecret: stored.clientSecret !== null,
        hasServiceToken: stored.serviceToken !== null,
        hasCaCertificate: stored.caCertificate !== null,
        insecure: stored.siteUrl.startsWith('http://'),
        configError:
            parseSecretsProviderUrl(stored.siteUrl, 'infisical').problem ??
            secretsProviderCaProblem(stored.caCertificate),
        updatedAt: stamp,
        updatedBy: read.updatedBy,
    }
}

const triState = <T>(
    next: T | null | undefined,
    previous: T | null
): T | null => (next === undefined ? previous : (next ?? null))

const textOrNull = (value: string | null | undefined): string | null => {
    const trimmed = value?.trim() ?? ''
    return trimmed === '' ? null : trimmed
}

/**
 * Merge an update over the decrypted document.
 *
 * Non-secret fields are a replace (the console sends the whole form); credentials
 * are a three-state patch: omitted keeps, `null` clears, a string replaces. The
 * final full-schema parse enforces the credential set for the chosen auth method
 * across the merged result, not just the body.
 */
export function mergeSecretsProviderUpdate(
    current: SecretsProviderConfig | null,
    update: SecretsProviderUpdate
): SecretsProviderConfig {
    const body = secretsProviderUpdateSchema.parse(update)
    if (body.type === 'vault') {
        const base =
            current?.type === 'vault'
                ? current
                : ({
                      type: 'vault',
                      enabled: true,
                      name: body.name,
                      address: body.address,
                      namespace: null,
                      mount: body.mount,
                      authMethod: body.authMethod,
                      token: null,
                      roleId: null,
                      roleSecretId: null,
                      caCertificate: null,
                  } satisfies VaultSecretsProviderConfig)
        return vaultSecretsProviderConfigSchema.parse({
            type: 'vault',
            enabled: body.enabled,
            name: body.name,
            address: body.address,
            namespace: textOrNull(body.namespace),
            mount: body.mount,
            authMethod: body.authMethod,
            token: triState(body.token, base.token),
            roleId: textOrNull(body.roleId),
            roleSecretId: triState(body.roleSecretId, base.roleSecretId),
            caCertificate: triState(body.caCertificate, base.caCertificate),
        })
    }
    const base =
        current?.type === 'infisical'
            ? current
            : ({
                  type: 'infisical',
                  enabled: true,
                  name: body.name,
                  siteUrl: body.siteUrl,
                  projectId: body.projectId,
                  environment: body.environment,
                  authMethod: body.authMethod,
                  clientId: null,
                  clientSecret: null,
                  serviceToken: null,
                  caCertificate: null,
              } satisfies InfisicalSecretsProviderConfig)
    return infisicalSecretsProviderConfigSchema.parse({
        type: 'infisical',
        enabled: body.enabled,
        name: body.name,
        siteUrl: body.siteUrl,
        projectId: body.projectId,
        environment: body.environment,
        authMethod: body.authMethod,
        clientId: textOrNull(body.clientId),
        clientSecret: triState(body.clientSecret, base.clientSecret),
        serviceToken: triState(body.serviceToken, base.serviceToken),
        caCertificate: triState(body.caCertificate, base.caCertificate),
    })
}

/**
 * Replace credential material only. The auth method and every non-secret field
 * stay exactly as saved; a rotation with nothing to rotate is refused rather
 * than writing an unchanged document.
 */
export function rotateSecretsProvider(
    current: SecretsProviderConfig,
    rotate: SecretsProviderRotate
): SecretsProviderConfig {
    const body = secretsProviderRotateSchema.parse(rotate)
    if (body.type !== current.type) {
        throw new Error(
            `The ${secretsProviderKindLabel[body.type]} rotation does not match the saved ${secretsProviderKindLabel[current.type]} provider`
        )
    }
    if (body.type === 'vault' && current.type === 'vault') {
        if (body.token === undefined && body.roleSecretId === undefined) {
            throw new Error(
                'Provide a Vault token or AppRole secret id to rotate'
            )
        }
        return vaultSecretsProviderConfigSchema.parse({
            ...current,
            token: triState(body.token, current.token),
            roleSecretId: triState(body.roleSecretId, current.roleSecretId),
        })
    }
    if (body.type === 'infisical' && current.type === 'infisical') {
        if (
            body.clientSecret === undefined &&
            body.serviceToken === undefined
        ) {
            throw new Error(
                'Provide an Infisical client secret or service token to rotate'
            )
        }
        return infisicalSecretsProviderConfigSchema.parse({
            ...current,
            clientSecret: triState(body.clientSecret, current.clientSecret),
            serviceToken: triState(body.serviceToken, current.serviceToken),
        })
    }
    throw new Error('The rotation does not match the saved provider')
}

/** A single sentence for the operator; Zod's issue list is too detailed for a toast. */
export function secretsProviderProblem(error: unknown): string {
    if (error instanceof z.ZodError) {
        return error.issues
            .map((issue) =>
                issue.path.length > 0
                    ? `${issue.path.join('.')}: ${issue.message}`
                    : issue.message
            )
            .join('; ')
    }
    if (error instanceof Error) return error.message
    return String(error)
}

/** Re-exported so the service can validate a body after the path kind is known. */
export { secretsProviderUpdateSchema }
