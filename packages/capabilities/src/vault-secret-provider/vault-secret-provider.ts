/**
 * `secret://vault/<path>[#<field>[@<version>]]` → a HashiCorp Vault KV v2 secret.
 *
 * The reference uses the shared grammar from `parseSecretRef`; the label after `#` is interpreted
 * here as a FIELD, not as a version, because a KV v2 secret is a JSON object of fields:
 *
 *     secret://vault/prod/db                  → field `value` at the latest version
 *     secret://vault/prod/db#password         → field `password` at the latest version
 *     secret://vault/prod/db#password@3       → field `password` at KV version 3
 *
 * `#<field>@<version>` is the documented version form (the other providers keep the label they
 * already understand; see `secret-ref.ts`). A trailing `@` or a non-integer version is refused.
 *
 * KV v2 is the only engine this provider speaks. A read is:
 *
 *     GET <VAULT_ADDR>/v1/<mount>/data/<path>[?version=N]
 *     X-Vault-Token: <VAULT_TOKEN>
 *
 * The mount defaults to `secret` and is configurable (the runtime reads `DEPLOYER_VAULT_MOUNT`).
 * The response field is `data.data.<field>`; a 404 means "no such secret/version" and resolves to
 * `null`, while every other non-2xx, a missing field, an invalid JSON body and a network failure
 * reject with a message naming the provider, path, field and version — never the value or token.
 */

import { trimTrailingSlash } from '@deployer/shared-utils/strings'

import type { SecretProvider, SecretRef } from '../secret-ref/secret-ref'

/** The address of the Vault server, including scheme (`https://vault.example.com`). */
export const VAULT_ADDR_ENV = 'VAULT_ADDR'
/** A Vault token with read access to the KV v2 data path. */
export const VAULT_TOKEN_ENV = 'VAULT_TOKEN'
/** The KV v2 mount name when the caller does not pass one. */
export const DEFAULT_VAULT_MOUNT = 'secret'
/** The field read when the reference has no `#<field>` label. */
export const DEFAULT_VAULT_FIELD = 'value'

/** The only parts of `Response` this provider reads; keeps the package free of a DOM lib. */
export type VaultFetchResponse = {
    readonly ok: boolean
    readonly status: number
    text(): Promise<string>
}

export type VaultFetch = (
    url: string,
    init: { readonly headers: Record<string, string> }
) => Promise<VaultFetchResponse>

export type VaultSecretProviderOptions = {
    /** The provider id a reference uses; `secret://vault/...` by default. */
    readonly id?: string
    /** Vault base URL. Required; the runtime passes `VAULT_ADDR`. */
    readonly address: string
    /** Vault token. Required; the runtime passes `VAULT_TOKEN`. */
    readonly token: string
    /** KV v2 mount name; `secret` by default. */
    readonly mount?: string
    /** The HTTP client; defaults to the global `fetch`. Injected in tests. */
    readonly fetch?: VaultFetch
}

export function vaultSecretProvider(
    options: VaultSecretProviderOptions
): SecretProvider {
    const id = options.id ?? 'vault'
    const address = trimTrailingSlash(options.address.trim())
    if (address.length === 0) {
        throw new TypeError(
            `vaultSecretProvider: address is required (${VAULT_ADDR_ENV})`
        )
    }
    if (!isHttpUrl(address)) {
        throw new TypeError(
            `vaultSecretProvider: ${VAULT_ADDR_ENV} must be an http(s) URL`
        )
    }
    const token = options.token.trim()
    if (token.length === 0) {
        throw new TypeError(
            `vaultSecretProvider: token is required (${VAULT_TOKEN_ENV})`
        )
    }
    const mount = (options.mount ?? DEFAULT_VAULT_MOUNT).trim()
    if (!MOUNT_NAME.test(mount)) {
        throw new TypeError(
            `vaultSecretProvider: mount '${mount}' is not a single path segment`
        )
    }
    const http = options.fetch ?? defaultFetch
    const origin = urlOrigin(address)

    const dataUrl = (target: VaultTarget): string =>
        vaultKvV2DataUrl(address, mount, target.path, target.selector.version)

    const request = async (url: string): Promise<VaultFetchResponse> => {
        try {
            return await http(url, { headers: { 'X-Vault-Token': token } })
        } catch (error) {
            throw Object.assign(
                new Error(
                    `${id}: could not reach Vault at ${origin} (${errorText(error)})`
                ),
                { cause: error }
            )
        }
    }

    const target = (ref: SecretRef): VaultTarget | null => {
        const path = vaultKvV2PathSegments(ref.key)
        if (path === null) return null
        return { path, selector: vaultSelector(id, ref) }
    }

    return {
        id,
        exists: async (ref) => {
            const found = target(ref)
            if (found === null) return false
            const response = await request(dataUrl(found))
            if (response.status === 404) return false
            if (!response.ok) {
                throw await accessError(id, ref.key, found.selector, response)
            }
            return true
        },
        resolve: async (ref) => {
            const found = target(ref)
            if (found === null) return null
            const response = await request(dataUrl(found))
            if (response.status === 404) return null
            if (!response.ok) {
                throw await accessError(id, ref.key, found.selector, response)
            }

            const body = await readJson(response)
            return readVaultKvV2Field(id, ref.key, found.selector, body)
        },
    }
}

type VaultTarget = {
    readonly path: readonly string[]
    readonly selector: VaultKvV2Selector
}

export type VaultKvV2Selector = {
    readonly field: string
    readonly version: string | null
}

const MOUNT_NAME = /^[A-Za-z0-9._-]+$/
const VERSION = /^[1-9][0-9]*$/

/**
 * Split the shared `#` label into the Vault field and optional version. `#<field>` uses the latest
 * version; `#<field>@<version>` pins one. A path Vault cannot name returns `null` from the caller.
 */
function vaultSelector(id: string, ref: SecretRef): VaultKvV2Selector {
    const label = ref.version
    if (label === null) return { field: DEFAULT_VAULT_FIELD, version: null }

    const at = label.lastIndexOf('@')
    if (at === -1) return { field: label, version: null }

    const field = label.slice(0, at)
    const version = label.slice(at + 1)
    if (field.length === 0 || !VERSION.test(version)) {
        throw new Error(
            `${id}: secret '${ref.key}' has an invalid version selector '${label}'; ` +
                'use #<field>@<version> with a positive integer version'
        )
    }
    return { field, version }
}

/** A Vault path is nested by `/`; empty, `.` and `..` segments are refused. */
export function vaultKvV2PathSegments(key: string): string[] | null {
    const segments: string[] = []
    for (const segment of key.split('/')) {
        if (segment === '' || segment === '.' || segment === '..') return null
        segments.push(segment)
    }
    return segments.length === 0 ? null : segments
}

/** The KV v2 data PATH for an already-validated secret path. */
export function vaultKvV2DataPath(
    mount: string,
    segments: readonly string[]
): string {
    return `/v1/${encodeURIComponent(mount)}/data/${segments
        .map(encodeURIComponent)
        .join('/')}`
}

/** The KV v2 data URL for an already-validated path, optionally pinned to a version. */
export function vaultKvV2DataUrl(
    address: string,
    mount: string,
    segments: readonly string[],
    version: string | null = null
): string {
    const url = `${trimTrailingSlash(address)}${vaultKvV2DataPath(mount, segments)}`
    return version === null ? url : `${url}?version=${version}`
}

async function defaultFetch(
    url: string,
    init: { readonly headers: Record<string, string> }
): Promise<VaultFetchResponse> {
    return globalThis.fetch(url, { method: 'GET', headers: init.headers })
}

async function readJson(
    response: VaultFetchResponse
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

/**
 * The KV v2 field map (`data.data`) from a Vault response, or a sentence naming
 * the path when the body has no KV v2 data. Shared by the env-secret provider
 * and the runtime's saved-provider client so the envelope is parsed once.
 */
export function vaultKvV2Values(
    id: string,
    path: string,
    body: Record<string, unknown> | null,
    selector?: VaultKvV2Selector
): Record<string, unknown> {
    const data = body?.data
    const values =
        typeof data === 'object' && data !== null
            ? (data as { readonly data?: unknown }).data
            : undefined
    if (typeof values !== 'object' || values === null) {
        throw new Error(
            `${id}: secret '${path}'${selector === undefined ? '' : atVersion(selector)} has no KV v2 data`
        )
    }
    return values as Record<string, unknown>
}

/** One field from a KV v2 field map, stringified; a non-scalar is refused. */
export function vaultKvV2Field(
    id: string,
    path: string,
    selector: VaultKvV2Selector,
    values: Record<string, unknown>
): string {
    if (!Object.prototype.hasOwnProperty.call(values, selector.field)) {
        throw new Error(
            `${id}: secret '${path}'${atVersion(selector)} has no field ` +
                `'${selector.field}'`
        )
    }

    const value = values[selector.field]
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    throw new Error(
        `${id}: secret '${path}'${atVersion(selector)} field ` +
            `'${selector.field}' is not a string`
    )
}

/** A field read from a Vault response body. */
export function readVaultKvV2Field(
    id: string,
    path: string,
    selector: VaultKvV2Selector,
    body: Record<string, unknown> | null
): string {
    return vaultKvV2Field(
        id,
        path,
        selector,
        vaultKvV2Values(id, path, body, selector)
    )
}

function atVersion(selector: VaultKvV2Selector): string {
    return selector.version === null ? '' : ` at version '${selector.version}'`
}

async function accessError(
    id: string,
    path: string,
    selector: VaultKvV2Selector,
    response: VaultFetchResponse
): Promise<Error> {
    // Vault's error envelope is `{ errors: [string] }`; it names the failure, never a field value.
    const detail = await vaultErrorDetail(response)
    return new Error(
        `${id}: secret '${path}'${atVersion(selector)} could not be read ` +
            `(HTTP ${String(response.status)})${detail.length > 0 ? `: ${detail}` : ''}`
    )
}

async function vaultErrorDetail(response: VaultFetchResponse): Promise<string> {
    try {
        const body = JSON.parse(await response.text()) as {
            readonly errors?: unknown
        }
        if (!Array.isArray(body.errors)) return ''
        return body.errors
            .filter((entry): entry is string => typeof entry === 'string')
            .join('; ')
            .slice(0, 200)
    } catch {
        // An unexpected body is not echoed: it is not worth risking a value in the message.
        return ''
    }
}

function isHttpUrl(value: string): boolean {
    return /^https?:\/\//i.test(value)
}

function urlOrigin(value: string): string {
    try {
        return new URL(value).origin
    } catch {
        return 'the configured Vault address'
    }
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
