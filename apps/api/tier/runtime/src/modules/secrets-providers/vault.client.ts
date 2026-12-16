import {
    vaultKvV2DataPath,
    vaultKvV2Field,
    vaultKvV2PathSegments,
    vaultKvV2Values,
} from '@deployer/capabilities'
import type {
    VaultExternalSecretReference,
    VaultSecretsProviderConfig,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { ProviderValueCache, type ProviderCacheOptions } from './provider-cache'
import {
    nodeProviderHttpTransport,
    type ProviderHttpTransport,
} from './provider-http'

/**
 * FEAT-143 — the Vault KV v2 client.
 *
 * ── AUTH ────────────────────────────────────────────────────────────────────
 * A token is used as-is. AppRole logs in with `POST /v1/auth/approle/login`
 * and caches the returned client token until just before its lease ends, so a
 * deployment loop does not log in per reference. The cache is per client and
 * holds no secret value.
 *
 * ── READ ────────────────────────────────────────────────────────────────────
 * `GET /v1/<mount>/data/<path>` with `X-Vault-Token` and, when configured,
 * `X-Vault-Namespace`. The field is `data.data.<field>`. A 404 is "no such
 * secret"; every other failure is a sentence naming the path and field, never
 * the value or the token.
 *
 * ── TEST ────────────────────────────────────────────────────────────────────
 * The saved credentials are used to authenticate, then `lookup-self` proves the
 * token. `/v1/sys/health` is read for the version only; a standby answer is not
 * a failure.
 */

const TOKEN_SKEW_MS = 30_000
const DEFAULT_LEASE_MS = 5 * 60_000

export type VaultWriteResult = {
    readonly mount: string
    readonly path: string
    readonly version: number | null
}

export type VaultVersionMetadata = {
    readonly currentVersion: number | null
    readonly versions: readonly number[]
}

export type VaultClient = {
    readonly writeSecret: (
        path: string,
        data: Readonly<Record<string, string>>,
        options?: { readonly cas?: number; readonly signal?: AbortSignal }
    ) => Promise<VaultWriteResult>
    readonly versionMetadata: (
        path: string,
        signal?: AbortSignal
    ) => Promise<VaultVersionMetadata>
    readonly resolve: (
        reference: VaultExternalSecretReference,
        signal?: AbortSignal
    ) => Promise<string | null>
    readonly keys: (path: string, signal?: AbortSignal) => Promise<string[]>
    readonly test: (signal?: AbortSignal) => Promise<{ version: string | null }>
}

function describe(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

function originOf(address: string): string {
    try {
        return new URL(address).origin
    } catch {
        return 'the configured Vault address'
    }
}

function readJson(text: string): Record<string, unknown> | null {
    try {
        const body: unknown = JSON.parse(text)
        return typeof body === 'object' && body !== null
            ? (body as Record<string, unknown>)
            : null
    } catch {
        return null
    }
}

export function createVaultClient(
    config: VaultSecretsProviderConfig,
    transport: ProviderHttpTransport = nodeProviderHttpTransport,
    options: ProviderCacheOptions = {}
): VaultClient {
    const now = options.now ?? Date.now
    const valueCache = new ProviderValueCache<string>(options)
    const base = config.address.replace(/\/+$/, '')
    const origin = originOf(base)
    const namespace =
        config.namespace === null || config.namespace.trim() === ''
            ? null
            : config.namespace
    const baseHeaders: Record<string, string> =
        namespace === null ? {} : { 'x-vault-namespace': namespace }

    const request = async (
        path: string,
        init: {
            method: 'GET' | 'POST'
            token?: string
            body?: string
            signal?: AbortSignal
        }
    ) => {
        try {
            return await transport({
                url: `${base}${path}`,
                method: init.method,
                headers: {
                    ...baseHeaders,
                    ...(init.token === undefined
                        ? {}
                        : { 'x-vault-token': init.token }),
                    ...(init.body === undefined
                        ? {}
                        : { 'content-type': 'application/json' }),
                },
                ...(init.body === undefined ? {} : { body: init.body }),
                ...(init.signal === undefined ? {} : { signal: init.signal }),
                caCertificate: config.caCertificate,
            })
        } catch (error) {
            throw new Error(
                `vault: could not reach ${origin} (${describe(error)})`,
                { cause: error }
            )
        }
    }

    const login = async (
        signal?: AbortSignal
    ): Promise<{
        token: string
        expiresAt: number
    }> => {
        if (config.roleId === null || config.roleSecretId === null) {
            throw new Error(
                'vault: AppRole authentication is configured without a role id and secret id'
            )
        }
        const response = await request('/v1/auth/approle/login', {
            method: 'POST',
            body: JSON.stringify({
                role_id: config.roleId,
                secret_id: config.roleSecretId,
            }),
            ...(signal === undefined ? {} : { signal }),
        })
        if (!response.ok) {
            throw new Error(
                `vault: AppRole login was refused (HTTP ${String(response.status)})`
            )
        }
        const body = readJson(await response.text())
        const auth = body?.auth
        if (typeof auth !== 'object' || auth === null) {
            throw new Error('vault: AppRole login returned no auth block')
        }
        const token = (auth as { readonly client_token?: unknown }).client_token
        if (typeof token !== 'string' || token.length === 0) {
            throw new Error('vault: AppRole login returned no client token')
        }
        const lease = (auth as { readonly lease_duration?: unknown })
            .lease_duration
        const leaseMs =
            typeof lease === 'number' && Number.isFinite(lease) && lease > 0
                ? lease * 1_000
                : DEFAULT_LEASE_MS
        return {
            token,
            expiresAt: now() + Math.max(leaseMs - TOKEN_SKEW_MS, 1_000),
        }
    }

    let cached: { token: string; expiresAt: number } | null =
        config.authMethod === 'token' && config.token !== null
            ? { token: config.token, expiresAt: Number.POSITIVE_INFINITY }
            : null

    const token = async (signal?: AbortSignal): Promise<string> => {
        if (cached !== null && now() < cached.expiresAt) {
            return cached.token
        }
        cached = await login(signal)
        return cached.token
    }

    const metadataPath = (segments: readonly string[]): string =>
        `/v1/${encodeURIComponent(config.mount)}/metadata/${segments
            .map(encodeURIComponent)
            .join('/')}`

    const readRecord = async (
        path: string,
        signal?: AbortSignal
    ): Promise<Record<string, unknown> | null> => {
        const segments = vaultKvV2PathSegments(path)
        if (segments === null) return null
        const response = await request(
            vaultKvV2DataPath(config.mount, segments),
            {
                method: 'GET',
                token: await token(signal),
                ...(signal === undefined ? {} : { signal }),
            }
        )
        if (response.status === 404) return null
        if (!response.ok) {
            throw new Error(
                `vault: secret '${path}' could not be read (HTTP ${String(response.status)})`
            )
        }
        return vaultKvV2Values('vault', path, readJson(await response.text()))
    }

    return {
        async writeSecret(path, data, options) {
            const segments = vaultKvV2PathSegments(path)
            if (segments === null) {
                throw new Error(
                    `vault: secret path '${path}' is not a valid KV v2 path`
                )
            }
            const body: Record<string, unknown> = { data }
            if (options?.cas !== undefined) {
                body.options = { cas: options.cas }
            }
            const response = await request(
                vaultKvV2DataPath(config.mount, segments),
                {
                    method: 'POST',
                    token: await token(options?.signal),
                    body: JSON.stringify(body),
                    ...(options?.signal === undefined
                        ? {}
                        : { signal: options.signal }),
                }
            )
            if (!response.ok) {
                throw new Error(
                    `vault: the write API refused secret '${path}' (HTTP ${String(response.status)}); rotate it manually in Vault at ${origin}`
                )
            }
            const parsed = readJson(await response.text())
            const dataBlock = parsed?.data
            const versionValue =
                typeof dataBlock === 'object' && dataBlock !== null
                    ? (dataBlock as Record<string, unknown>).version
                    : undefined
            const version =
                typeof versionValue === 'number' &&
                Number.isInteger(versionValue)
                    ? versionValue
                    : null
            valueCache.clear()
            return { mount: config.mount, path, version }
        },

        async versionMetadata(path, signal) {
            const segments = vaultKvV2PathSegments(path)
            if (segments === null) {
                throw new Error(
                    `vault: secret path '${path}' is not a valid KV v2 path`
                )
            }
            const response = await request(metadataPath(segments), {
                method: 'GET',
                token: await token(signal),
                ...(signal === undefined ? {} : { signal }),
            })
            if (!response.ok) {
                throw new Error(
                    `vault: version metadata for secret '${path}' could not be read (HTTP ${String(response.status)})`
                )
            }
            const parsed = readJson(await response.text())
            const block = parsed?.data
            const record =
                typeof block === 'object' && block !== null
                    ? (block as Record<string, unknown>)
                    : null
            const current =
                record !== null &&
                typeof record.current_version === 'number' &&
                Number.isInteger(record.current_version)
                    ? record.current_version
                    : null
            const rawVersions = record?.versions
            const versions =
                typeof rawVersions === 'object' && rawVersions !== null
                    ? Object.keys(rawVersions as Record<string, unknown>)
                          .map((value) => Number.parseInt(value, 10))
                          .filter(
                              (value) => Number.isInteger(value) && value > 0
                          )
                          .sort((left, right) => left - right)
                    : []
            return { currentVersion: current, versions }
        },

        async resolve(reference, signal) {
            if (reference.mount !== config.mount) {
                throw new Error(
                    `vault: this provider is configured for mount '${config.mount}', not '${reference.mount}'`
                )
            }
            const cacheKey = `${reference.path}\u0000${reference.key}`
            const cachedValue = valueCache.get(cacheKey)
            if (cachedValue !== null) return cachedValue

            const record = await readRecord(reference.path, signal)
            if (record === null) return null
            const value = vaultKvV2Field(
                'vault',
                reference.path,
                { field: reference.key, version: null },
                record
            )
            valueCache.set(cacheKey, value)
            return value
        },

        async keys(path, signal) {
            const values = await readRecord(path, signal)
            if (values === null) {
                throw new Error(`vault: secret '${path}' does not exist`)
            }
            return Object.keys(values).sort()
        },

        async test(signal) {
            const authToken = await token(signal)
            // The two checks are independent; running them together keeps one
            // probe inside one request budget. `token` is resolved first so two
            // parallel calls cannot both start an AppRole login.
            const [lookup, health] = await Promise.all([
                request('/v1/auth/token/lookup-self', {
                    method: 'GET',
                    token: authToken,
                    ...(signal === undefined ? {} : { signal }),
                }),
                request('/v1/sys/health', {
                    method: 'GET',
                    ...(signal === undefined ? {} : { signal }),
                }),
            ])
            if (!lookup.ok) {
                throw new Error(
                    `vault: the saved token was refused (HTTP ${String(lookup.status)})`
                )
            }
            const body = health.ok ? readJson(await health.text()) : null
            const version = body?.version
            return {
                version:
                    typeof version === 'string' && version.length > 0
                        ? version
                        : null,
            }
        },
    }
}
