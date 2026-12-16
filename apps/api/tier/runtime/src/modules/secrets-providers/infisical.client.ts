import type {
    InfisicalExternalSecretReference,
    InfisicalSecretsProviderConfig,
} from '@deployer/runtime-contracts/modules/secrets-providers'

import { ProviderValueCache, type ProviderCacheOptions } from './provider-cache'
import {
    nodeProviderHttpTransport,
    type ProviderHttpTransport,
} from './provider-http'

/**
 * FEAT-143 — the Infisical client.
 *
 * Universal auth exchanges the client id/secret at
 * `POST /api/v1/auth/universal-auth/login` for a bearer token, cached until just
 * before `expiresIn`. A service token is used directly. Secrets are read from
 * the v3 raw-secret API with the project and environment from the saved
 * configuration and the path/key from the reference.
 *
 * The client returns values only to its caller. Errors name the key and HTTP
 * status and never echo a response body, because a provider body is not a safe
 * place to quote into a log.
 */

const TOKEN_SKEW_MS = 30_000
const DEFAULT_TOKEN_MS = 10 * 60_000

export type InfisicalWriteResult = {
    readonly path: string
    readonly key: string
    readonly id: string | null
    readonly version: string | null
}

export type InfisicalClient = {
    readonly writeSecret: (
        reference: InfisicalExternalSecretReference,
        value: string,
        signal?: AbortSignal
    ) => Promise<InfisicalWriteResult>
    readonly resolve: (
        reference: InfisicalExternalSecretReference,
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
        return 'the configured Infisical site URL'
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

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function stringField(
    source: Record<string, unknown> | null,
    key: string
): string | null {
    const value = source?.[key]
    return typeof value === 'string' && value.length > 0 ? value : null
}

export function createInfisicalClient(
    config: InfisicalSecretsProviderConfig,
    transport: ProviderHttpTransport = nodeProviderHttpTransport,
    options: ProviderCacheOptions = {}
): InfisicalClient {
    const now = options.now ?? Date.now
    const valueCache = new ProviderValueCache<string>(options)
    const base = config.siteUrl.replace(/\/+$/, '')
    const origin = originOf(base)

    const request = async (
        path: string,
        init: {
            method: 'GET' | 'POST' | 'PATCH'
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
                    accept: 'application/json',
                    ...(init.token === undefined
                        ? {}
                        : { authorization: `Bearer ${init.token}` }),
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
                `infisical: could not reach ${origin} (${describe(error)})`,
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
        if (config.clientId === null || config.clientSecret === null) {
            throw new Error(
                'infisical: universal auth is configured without a client id and secret'
            )
        }
        const response = await request('/api/v1/auth/universal-auth/login', {
            method: 'POST',
            body: JSON.stringify({
                clientId: config.clientId,
                clientSecret: config.clientSecret,
            }),
            ...(signal === undefined ? {} : { signal }),
        })
        if (!response.ok) {
            throw new Error(
                `infisical: universal-auth login was refused (HTTP ${String(response.status)})`
            )
        }
        const body = readJson(await response.text())
        const token = stringField(body, 'accessToken')
        if (token === null) {
            throw new Error(
                'infisical: universal-auth login returned no access token'
            )
        }
        const expiresIn = body?.expiresIn
        const lifetimeMs =
            typeof expiresIn === 'number' &&
            Number.isFinite(expiresIn) &&
            expiresIn > 0
                ? expiresIn * 1_000
                : DEFAULT_TOKEN_MS
        return {
            token,
            expiresAt: now() + Math.max(lifetimeMs - TOKEN_SKEW_MS, 1_000),
        }
    }

    let cached: { token: string; expiresAt: number } | null =
        config.authMethod === 'service-token' && config.serviceToken !== null
            ? {
                  token: config.serviceToken,
                  expiresAt: Number.POSITIVE_INFINITY,
              }
            : null

    const token = async (signal?: AbortSignal): Promise<string> => {
        if (cached !== null && now() < cached.expiresAt) {
            return cached.token
        }
        cached = await login(signal)
        return cached.token
    }

    const query = (path: string): string => {
        const params = new URLSearchParams({
            workspaceId: config.projectId,
            environment: config.environment,
            secretPath: path.startsWith('/') ? path : `/${path}`,
        })
        return params.toString()
    }

    const secretValueOf = (
        body: Record<string, unknown> | null,
        key: string
    ): string | null => {
        const secret = asRecord(body?.secret)
        const direct = stringField(secret, 'secretValue')
        if (direct !== null) return direct
        const fallback = stringField(body, 'secretValue')
        if (fallback !== null) return fallback
        const list = body?.secrets
        if (Array.isArray(list)) {
            for (const entry of list) {
                const record = asRecord(entry)
                if (stringField(record, 'secretKey') === key) {
                    return stringField(record, 'secretValue')
                }
            }
        }
        return null
    }

    return {
        async writeSecret(reference, value, signal) {
            const body = JSON.stringify({
                workspaceId: config.projectId,
                environment: config.environment,
                secretPath: reference.path.startsWith('/')
                    ? reference.path
                    : `/${reference.path}`,
                secretValue: value,
            })
            const authToken = await token(signal)
            const rawPath = `/api/v3/secrets/raw/${encodeURIComponent(reference.key)}?${query(reference.path)}`
            const patch = await request(rawPath, {
                method: 'PATCH',
                token: authToken,
                body,
                ...(signal === undefined ? {} : { signal }),
            })
            let response = patch
            if (patch.status === 404) {
                // The reference does not exist yet: create it through the raw API.
                response = await request(
                    `/api/v3/secrets/raw/${encodeURIComponent(reference.key)}`,
                    {
                        method: 'POST',
                        token: authToken,
                        body,
                        ...(signal === undefined ? {} : { signal }),
                    }
                )
            }
            if (!response.ok) {
                throw new Error(
                    `infisical: the write API refused key '${reference.key}' at '${reference.path}' (HTTP ${String(response.status)}); rotate it manually in Infisical at ${origin}`
                )
            }
            const parsed = readJson(await response.text())
            const secret = asRecord(parsed?.secret)
            const idValue = secret?.id ?? parsed?.id
            const versionValue = secret?.version ?? parsed?.version
            const id =
                typeof idValue === 'string' && idValue.length > 0
                    ? idValue
                    : null
            const version =
                typeof versionValue === 'number' ||
                (typeof versionValue === 'string' && versionValue.length > 0)
                    ? String(versionValue)
                    : null
            valueCache.clear()
            return { path: reference.path, key: reference.key, id, version }
        },

        async resolve(reference, signal) {
            const cacheKey = `${reference.path}\u0000${reference.key}`
            const cachedValue = valueCache.get(cacheKey)
            if (cachedValue !== null) return cachedValue

            const response = await request(
                `/api/v3/secrets/raw/${encodeURIComponent(reference.key)}?${query(reference.path)}`,
                {
                    method: 'GET',
                    token: await token(signal),
                    ...(signal === undefined ? {} : { signal }),
                }
            )
            if (response.status === 404) return null
            if (!response.ok) {
                throw new Error(
                    `infisical: key '${reference.key}' at '${reference.path}' could not be read (HTTP ${String(response.status)})`
                )
            }
            const value = secretValueOf(
                readJson(await response.text()),
                reference.key
            )
            if (value === null) {
                throw new Error(
                    `infisical: key '${reference.key}' at '${reference.path}' has no value`
                )
            }
            valueCache.set(cacheKey, value)
            return value
        },

        async keys(path, signal) {
            const response = await request(
                `/api/v3/secrets/raw?${query(path)}`,
                {
                    method: 'GET',
                    token: await token(signal),
                    ...(signal === undefined ? {} : { signal }),
                }
            )
            if (!response.ok) {
                throw new Error(
                    `infisical: keys at '${path}' could not be listed (HTTP ${String(response.status)})`
                )
            }
            const body = readJson(await response.text())
            const list = body?.secrets
            if (!Array.isArray(list)) return []
            const names = new Set<string>()
            for (const entry of list) {
                const name = stringField(asRecord(entry), 'secretKey')
                if (name !== null) names.add(name)
            }
            return [...names].sort()
        },

        async test(signal) {
            const authToken = await token(signal)
            const response = await request(
                `/api/v3/secrets/raw?${query('/')}`,
                {
                    method: 'GET',
                    token: authToken,
                    ...(signal === undefined ? {} : { signal }),
                }
            )
            if (response.status === 401) {
                throw new Error(
                    'infisical: the saved credentials were refused (HTTP 401)'
                )
            }
            if (response.status === 403) {
                throw new Error(
                    'infisical: the credentials were accepted but cannot list secrets at /'
                )
            }
            if (!response.ok) {
                throw new Error(
                    `infisical: the connection test failed (HTTP ${String(response.status)})`
                )
            }
            return { version: null }
        },
    }
}
