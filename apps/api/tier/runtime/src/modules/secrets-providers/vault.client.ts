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

export type VaultClient = {
    readonly resolve: (
        reference: VaultExternalSecretReference
    ) => Promise<string | null>
    readonly keys: (path: string) => Promise<string[]>
    readonly test: () => Promise<{ version: string | null }>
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

function pathOf(value: string): string[] | null {
    const segments: string[] = []
    for (const segment of value.split('/')) {
        if (segment === '' || segment === '.' || segment === '..') return null
        segments.push(segment)
    }
    return segments.length === 0 ? null : segments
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
                caCertificate: config.caCertificate,
            })
        } catch (error) {
            throw new Error(
                `vault: could not reach ${origin} (${describe(error)})`,
                { cause: error }
            )
        }
    }

    const login = async (): Promise<{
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

    const token = async (): Promise<string> => {
        if (cached !== null && now() < cached.expiresAt) {
            return cached.token
        }
        cached = await login()
        return cached.token
    }

    const readRecord = async (
        path: string
    ): Promise<Record<string, unknown> | null> => {
        const segments = pathOf(path)
        if (segments === null) return null
        const encoded = segments.map(encodeURIComponent).join('/')
        const response = await request(
            `/v1/${encodeURIComponent(config.mount)}/data/${encoded}`,
            { method: 'GET', token: await token() }
        )
        if (response.status === 404) return null
        if (!response.ok) {
            throw new Error(
                `vault: secret '${path}' could not be read (HTTP ${String(response.status)})`
            )
        }
        const body = readJson(await response.text())
        const data = body?.data
        const values =
            typeof data === 'object' && data !== null
                ? (data as { readonly data?: unknown }).data
                : undefined
        if (typeof values !== 'object' || values === null) {
            throw new Error(`vault: secret '${path}' has no KV v2 data`)
        }
        return values as Record<string, unknown>
    }

    return {
        async resolve(reference) {
            if (reference.mount !== config.mount) {
                throw new Error(
                    `vault: this provider is configured for mount '${config.mount}', not '${reference.mount}'`
                )
            }
            const cacheKey = `${reference.path}\u0000${reference.key}`
            const cachedValue = valueCache.get(cacheKey)
            if (cachedValue !== null) return cachedValue

            const record = await readRecord(reference.path)
            if (record === null) return null
            if (!Object.prototype.hasOwnProperty.call(record, reference.key)) {
                throw new Error(
                    `vault: secret '${reference.path}' has no field '${reference.key}'`
                )
            }
            const value = record[reference.key]
            if (typeof value === 'string') {
                valueCache.set(cacheKey, value)
                return value
            }
            if (typeof value === 'number' || typeof value === 'boolean') {
                const text = String(value)
                valueCache.set(cacheKey, text)
                return text
            }
            throw new Error(
                `vault: secret '${reference.path}' field '${reference.key}' is not a string`
            )
        },

        async keys(path) {
            const values = await readRecord(path)
            if (values === null) {
                throw new Error(`vault: secret '${path}' does not exist`)
            }
            return Object.keys(values).sort()
        },

        async test() {
            await token()
            const response = await request('/v1/auth/token/lookup-self', {
                method: 'GET',
                token: await token(),
            })
            if (!response.ok) {
                throw new Error(
                    `vault: the saved token was refused (HTTP ${String(response.status)})`
                )
            }
            const health = await request('/v1/sys/health', { method: 'GET' })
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
