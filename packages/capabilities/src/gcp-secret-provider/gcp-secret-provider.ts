/**
 * `secret://gcp/<secret>[#<version>]` → a GCP Secret Manager secret.
 *
 * The reference grammar is the one `parseSecretRef` already accepts (`provider/key#version`), so no
 * parser change is needed and the existing `env`/`file` forms stay untouched. The key is the GCP
 * secret id (letters, digits, `-`, `_`); a `/` would be a nested key and is refused, because GCP
 * secret names never contain one. The version defaults to `latest`.
 *
 * Access is the REST API only — no SDK, no service-account file, no shell-out:
 *
 *     GET https://secretmanager.googleapis.com/v1/projects/<project>/secrets/<secret>/versions/<version>:access
 *
 * The base64 `payload.data` is decoded as UTF-8. The bearer token comes from an injected
 * `getAccessToken`; the default reads `GOOGLE_OAUTH_ACCESS_TOKEN` and refuses with a message naming
 * that variable when it is absent. Tokens are cached only in this closure and only until the JWT
 * `exp` claim (with a 30s skew), so a rotated token is picked up on the next expiry.
 *
 * Errors name the provider, secret and version — never the secret value or the token.
 */

import { trimTrailingSlash } from '@deployer/shared-utils/strings'

import type { SecretProvider, SecretRef } from '../secret-ref/secret-ref'

/** The environment variable the default token source reads. */
export const GCP_ACCESS_TOKEN_ENV = 'GOOGLE_OAUTH_ACCESS_TOKEN'

const DEFAULT_ENDPOINT = 'https://secretmanager.googleapis.com'

/** The only parts of `Response` this provider reads; keeps the package free of a DOM lib. */
export type GcpFetchResponse = {
    readonly ok: boolean
    readonly status: number
    text(): Promise<string>
}

export type GcpFetch = (
    url: string,
    init: { readonly headers: Record<string, string> }
) => Promise<GcpFetchResponse>

export type GcpSecretProviderOptions = {
    /** The provider id a reference uses; `secret://gcp/...` by default. */
    readonly id?: string
    /** The GCP project id that owns the secrets. Required. */
    readonly project: string
    /**
     * Bearer token source. Defaults to `GOOGLE_OAUTH_ACCESS_TOKEN`; there is deliberately no
     * service-account fallback. Rejects when the token is absent.
     */
    readonly getAccessToken?: () => Promise<string>
    /** The HTTP client; defaults to the global `fetch`. Injected in tests. */
    readonly fetch?: GcpFetch
    /** API origin; overridable for tests, never for production routing. */
    readonly endpoint?: string
}

/**
 * A token source over an environment map. Reading happens at call time, so a rotated token in
 * `process.env` is honoured without rebuilding the provider.
 */
export function gcpAccessTokenFromEnv(
    source: Record<string, string | undefined> = process.env
): () => Promise<string> {
    return () => {
        const token = source[GCP_ACCESS_TOKEN_ENV]?.trim()
        if (token === undefined || token.length === 0) {
            return Promise.reject(
                new Error(
                    `gcp secret provider: no access token; set ${GCP_ACCESS_TOKEN_ENV} ` +
                        '(service-account files are not read)'
                )
            )
        }
        return Promise.resolve(token)
    }
}

export function gcpSecretProvider(
    options: GcpSecretProviderOptions
): SecretProvider {
    const id = options.id ?? 'gcp'
    const project = options.project.trim()
    if (project.length === 0) {
        throw new TypeError('gcpSecretProvider: project is required')
    }
    const endpoint = trimTrailingSlash(options.endpoint ?? DEFAULT_ENDPOINT)
    const getAccessToken = options.getAccessToken ?? gcpAccessTokenFromEnv()
    const http = options.fetch ?? defaultFetch

    let cachedToken: {
        readonly token: string
        readonly expiresAt: number
    } | null = null
    const accessToken = async (): Promise<string> => {
        const now = Date.now()
        if (cachedToken !== null && now < cachedToken.expiresAt) {
            return cachedToken.token
        }
        const token = (await getAccessToken()).trim()
        if (token.length === 0) {
            throw new Error(
                `gcp secret provider: ${GCP_ACCESS_TOKEN_ENV} is empty`
            )
        }
        const expiry = jwtExpiryMs(token)
        cachedToken =
            expiry === null
                ? null
                : { token, expiresAt: expiry - TOKEN_SKEW_MS }
        return token
    }

    const versionUrl = (secret: string, version: string): string =>
        `${endpoint}/v1/projects/${encodeURIComponent(project)}` +
        `/secrets/${encodeURIComponent(secret)}/versions/${encodeURIComponent(version)}`

    const resolve = async (ref: SecretRef): Promise<string | null> => {
        const secret = gcpSecretName(ref.key)
        if (secret === null) return null
        const version = ref.version ?? 'latest'
        const response = await http(`${versionUrl(secret, version)}:access`, {
            headers: { authorization: `Bearer ${await accessToken()}` },
        })
        if (response.status === 404) return null
        if (!response.ok) throw await accessError(id, secret, version, response)

        const body = await readJson(response)
        const data = readPayloadData(body)
        if (data === null) {
            throw new Error(
                `${id}: secret '${secret}' version '${version}' has no payload data`
            )
        }
        return decodeBase64Utf8(data)
    }

    return {
        id,
        exists: async (ref) => {
            const secret = gcpSecretName(ref.key)
            if (secret === null) return false
            const version = ref.version ?? 'latest'
            const response = await http(versionUrl(secret, version), {
                headers: { authorization: `Bearer ${await accessToken()}` },
            })
            if (response.status === 404) return false
            if (!response.ok) {
                throw await accessError(id, secret, version, response)
            }
            return true
        },
        resolve,
    }
}

const TOKEN_SKEW_MS = 30_000

const SECRET_NAME = /^[A-Za-z0-9_-]+$/

function gcpSecretName(key: string): string | null {
    return SECRET_NAME.test(key) ? key : null
}

async function defaultFetch(
    url: string,
    init: { readonly headers: Record<string, string> }
): Promise<GcpFetchResponse> {
    return globalThis.fetch(url, { method: 'GET', headers: init.headers })
}

function jwtExpiryMs(token: string): number | null {
    const parts = token.split('.')
    if (parts.length !== 3 || parts[1] === undefined) return null
    try {
        const payload = JSON.parse(
            new TextDecoder().decode(base64UrlToBytes(parts[1]))
        ) as { readonly exp?: unknown }
        return typeof payload.exp === 'number' && Number.isFinite(payload.exp)
            ? payload.exp * 1000
            : null
    } catch {
        return null
    }
}

function base64UrlToBytes(segment: string): Uint8Array {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    return base64ToBytes(padded)
}

function base64ToBytes(data: string): Uint8Array {
    const binary = atob(data)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    return bytes
}

function decodeBase64Utf8(data: string): string {
    return new TextDecoder().decode(base64ToBytes(data))
}

async function readJson(
    response: GcpFetchResponse
): Promise<Record<string, unknown> | null> {
    try {
        const body = JSON.parse(await response.text()) as unknown
        return typeof body === 'object' && body !== null
            ? (body as Record<string, unknown>)
            : null
    } catch {
        return null
    }
}

function readPayloadData(body: Record<string, unknown> | null): string | null {
    const payload = body?.payload
    if (typeof payload !== 'object' || payload === null) return null
    const data = (payload as { readonly data?: unknown }).data
    return typeof data === 'string' && data.length > 0 ? data : null
}

async function accessError(
    id: string,
    secret: string,
    version: string,
    response: GcpFetchResponse
): Promise<Error> {
    // The body is the API's error envelope; it names the failure, never a secret value.
    const detail = (await response.text().catch(() => '')).trim().slice(0, 200)
    return new Error(
        `${id}: secret '${secret}' version '${version}' could not be accessed ` +
            `(HTTP ${String(response.status)})${detail.length > 0 ? `: ${detail}` : ''}`
    )
}
