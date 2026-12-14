/**
 * External secret references in environment values: `secret://<provider>/<key>[#<label>]`.
 *
 * A value is a reference ONLY when it parses as one; every other string is a literal and is passed
 * through untouched. Resolution is provider-agnostic: the runtime owns the provider list, so a new
 * backend (GCP Secret Manager, Vault, AWS) is added there without touching this module.
 *
 * The `#` label is provider-defined: GCP reads it as a secret version, Vault as a KV field with an
 * optional `@<version>` suffix, AWS as a JSON field, and `env`/`file` ignore it. Keeping one
 * grammar here means a provider can add its own selector without a parser fork.
 *
 * Like the rest of this package it is framework-free — a provider returns a value or a Promise of
 * one, never an Effect. A missing secret is an issue, never an empty string: an empty env value is
 * a deployment that starts with no token, and the operator would never see why.
 */

import { trimTrailingSlash } from '@deployer/shared-utils/strings'

export const SECRET_REF_PREFIX = 'secret://'

export type MaybePromise<T> = T | Promise<T>

/** A parsed `secret://<provider>/<key>[#<label>]`. The provider-defined label is optional. */
export type SecretRef = {
    readonly provider: string
    readonly key: string
    readonly version: string | null
}

/**
 * One secret backend. `resolve` is the only method the runtime needs; `exists` lets a save-time
 * check refuse a missing key before a plan is accepted.
 */
export interface SecretProvider {
    readonly id: string
    exists?(ref: SecretRef): MaybePromise<boolean>
    /** The secret value, or `null` when this provider has no such key. May reject on a backend error. */
    resolve(ref: SecretRef): MaybePromise<string | null>
}

export type SecretRefIssueReason = 'unknown-provider' | 'missing' | 'error'

/** A value that could not be resolved. It names the env key, the provider and the secret key — never a value. */
export type SecretRefIssue = {
    readonly key: string
    readonly ref: SecretRef
    readonly reason: SecretRefIssueReason
    readonly message: string
}

export type SecretRefResolution = {
    /** Every value, with resolvable references replaced. An unresolved key is absent, not empty. */
    readonly values: Record<string, string>
    readonly issues: readonly SecretRefIssue[]
}

// provider: a stable id (`env`, `file`, `gcp`…). key: a path-safe name, so a nested key such as
// `prod/db` is legal and a provider decides what it means. label: whatever follows `#`; `@` is
// legal there so Vault can spell `#<field>@<version>` without a second parser.
// No whitespace or control character is legal in any part: a value with those is a literal.
const SECRET_REF_PATTERN =
    /^secret:\/\/([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9._/-]+)(?:#([A-Za-z0-9._@-]+))?$/

/** `secret://env/API_TOKEN` → `{ provider: 'env', key: 'API_TOKEN', version: null }`; anything else → `null`. */
export function parseSecretRef(value: unknown): SecretRef | null {
    if (typeof value !== 'string') return null
    const match = SECRET_REF_PATTERN.exec(value)
    if (match === null) return null
    // `$` also matches before a final newline; a reference is the WHOLE value or it is a literal.
    if (match[0] !== value) return null
    const provider = match[1]
    const key = match[2]
    if (provider === undefined || key === undefined || key.length === 0) {
        return null
    }
    return { provider, key, version: match[3] ?? null }
}

export type EnvSecretProviderOptions = {
    readonly id?: string
    /** The map to read; defaults to `process.env` at call time. */
    readonly source?: Record<string, string | undefined>
}

/**
 * `secret://env/KEY` → `process.env.KEY`. A process environment has no versions, so `#<version>` is
 * accepted and ignored.
 */
export function envSecretProvider(
    options: EnvSecretProviderOptions = {}
): SecretProvider {
    const id = options.id ?? 'env'
    const source = options.source ?? process.env
    const read = (ref: SecretRef): string | null =>
        Object.prototype.hasOwnProperty.call(source, ref.key)
            ? (source[ref.key] ?? null)
            : null
    return {
        id,
        exists: (ref) => read(ref) !== null,
        resolve: read,
    }
}

export type FileSecretProviderOptions = {
    readonly id?: string
    /** The directory every key is read from. A key can never escape it. */
    readonly root: string
    /** Override the read (tests, or a runtime with its own file access). */
    readonly readFile?: (absolutePath: string) => Promise<string>
}

/**
 * `secret://file/<key>` → `<root>/<key>`. Nested keys (`prod/db`) are legal; an absolute key or a
 * `..` segment is refused, so a reference cannot read above the root. A trailing newline (docker
 * secret files end with one) is stripped. The version is ignored: the file at the key IS the value.
 */
export function fileSecretProvider(
    options: FileSecretProviderOptions
): SecretProvider {
    const id = options.id ?? 'file'
    const root = trimTrailingSlash(options.root.trim())
    if (root.length === 0) {
        throw new TypeError('fileSecretProvider: root is required')
    }
    const readFile = options.readFile ?? defaultReadFile

    const resolve = async (ref: SecretRef): Promise<string | null> => {
        const file = secretFilePath(root, ref.key)
        if (file === null) return null
        try {
            return stripTrailingNewline(await readFile(file))
        } catch (error) {
            if (isMissingFile(error)) return null
            throw error
        }
    }

    return {
        id,
        exists: async (ref) => (await resolve(ref)) !== null,
        resolve,
    }
}

function secretFilePath(root: string, key: string): string | null {
    if (key.includes('\0') || key.startsWith('/')) return null
    const safe: string[] = []
    for (const segment of key.split('/')) {
        if (segment === '' || segment === '.') continue
        if (segment === '..') return null
        safe.push(segment)
    }
    return safe.length === 0 ? null : `${root}/${safe.join('/')}`
}

async function defaultReadFile(absolutePath: string): Promise<string> {
    // Imported lazily so this package keeps no Node import at module load (it is also bundled for
    // the dashboard). The file provider is the one backend that needs it.
    const { readFile } = await import('node:fs/promises')
    return readFile(absolutePath, 'utf8')
}

function stripTrailingNewline(value: string): string {
    if (value.endsWith('\r\n')) return value.slice(0, -2)
    return value.endsWith('\n') ? value.slice(0, -1) : value
}

function isMissingFile(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { readonly code?: unknown }).code === 'ENOENT'
    )
}

/**
 * Replace every value that parses as a reference; leave every other value alone.
 *
 * A reference with no registered provider, no secret, or a provider error becomes an issue naming
 * the env key and the provider/key. The key is omitted from `values` in that case (never `''`), so
 * the caller must refuse the deployment rather than start a workload with a blank secret.
 */
export async function resolveSecretRefs(
    values: Readonly<Record<string, string>>,
    providers: readonly SecretProvider[]
): Promise<SecretRefResolution> {
    const byId = new Map(providers.map((provider) => [provider.id, provider]))
    const resolvedValues: Record<string, string> = {}
    const issues: SecretRefIssue[] = []

    for (const [key, value] of Object.entries(values)) {
        const ref = parseSecretRef(value)
        if (ref === null) {
            resolvedValues[key] = value
            continue
        }

        const provider = byId.get(ref.provider)
        if (provider === undefined) {
            issues.push({
                key,
                ref,
                reason: 'unknown-provider',
                message: `no provider '${ref.provider}' is registered`,
            })
            continue
        }

        try {
            const secret = await provider.resolve(ref)
            if (secret === null) {
                issues.push({
                    key,
                    ref,
                    reason: 'missing',
                    message: `provider '${ref.provider}' has no secret '${ref.key}'${versionSuffix(ref)}`,
                })
                continue
            }
            resolvedValues[key] = secret
        } catch (error) {
            issues.push({
                key,
                ref,
                reason: 'error',
                message: `provider '${ref.provider}' could not resolve '${ref.key}': ${errorText(error)}`,
            })
        }
    }

    return { values: resolvedValues, issues }
}

function versionSuffix(ref: SecretRef): string {
    return ref.version === null ? '' : ` at version '${ref.version}'`
}

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}
