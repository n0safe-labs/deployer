import { createHash } from 'node:crypto'

import type { RegistryTagPolicyRow } from '@deployer/schema/global/fleet/registry-mutations'

/** Same ceiling as the existing fleet registry controller. */
export const REGISTRY_MUTATION_OPERATOR_ROLES = [
    'superAdmin',
    'admin',
    'operator',
] as const

/** Bounded bytes we will read for a manifest document (OCI manifests are small). */
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024
export const MAX_TAGS_PER_PAGE = 100
export const MAX_TAG_SCAN = 500
export const MAX_LIST_MANIFESTS = 100
export const MAX_TAG_POLICIES = 200
export const MAX_DETAIL_LENGTH = 2048

/** All OCI/Docker manifest media types accepted on HEAD/GET. */
export const MANIFEST_ACCEPT = [
    'application/vnd.oci.image.index.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json',
    'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.v2+json',
    'application/vnd.oci.artifact.manifest.v1+json',
].join(', ')

export type RuleResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly reason: string }

const ok = <T>(value: T): RuleResult<T> => ({ ok: true, value })
const fail = <T>(reason: string): RuleResult<T> => ({ ok: false, reason })

const DIGEST = /^[a-z0-9]+:[0-9a-f]{32,200}$/
const TAG = /^[a-z0-9_][a-z0-9._-]{0,127}$/
const REPOSITORY_SEGMENT = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/
const GLOB = /^[a-z0-9_.*?/-]+$/

export function isDigestReference(reference: string): boolean {
    return DIGEST.test(reference.trim())
}

export function validateDigest(input: string): RuleResult<string> {
    const value = input.trim().toLowerCase()
    if (!DIGEST.test(value)) {
        return fail(
            'A manifest digest has the form "sha256:<64 hex characters>".'
        )
    }
    return ok(value)
}

export function validateTag(input: string): RuleResult<string> {
    const value = input.trim()
    if (!TAG.test(value)) {
        return fail(
            'A tag is lowercase, 1–128 characters, and starts with a letter, digit or underscore.'
        )
    }
    return ok(value)
}

export function validateReference(input: string): RuleResult<string> {
    const value = input.trim()
    if (value === '' || value.length > 256 || /\s/.test(value)) {
        return fail('A reference is a tag or digest without spaces.')
    }
    return isDigestReference(value) ? validateDigest(value) : validateTag(value)
}

/** Normalize a lowercase repository name the way the registry API expects. */
export function validateRepository(
    host: string,
    input: string
): RuleResult<string> {
    const normalizedHost = host.trim().toLowerCase()
    let value = input
        .trim()
        .replace(/^https?:\/\//, '')
        .replace(/^\/+|\/+$/g, '')
    const hostPrefixes =
        normalizedHost === 'docker.io'
            ? ['docker.io/', 'registry-1.docker.io/', 'index.docker.io/']
            : [`${normalizedHost}/`]
    for (const prefix of hostPrefixes) {
        if (value.startsWith(prefix)) {
            value = value.slice(prefix.length)
            break
        }
    }
    if (value.length === 0 || value.length > 1000) {
        return fail(
            'A repository name is required and at most 1000 characters.'
        )
    }
    if (
        /\s/.test(value) ||
        /[A-Z]/.test(value) ||
        value.includes(':') ||
        value.includes('@')
    ) {
        return fail(
            'A repository name is lowercase and carries no spaces, tag or digest. Enter the tag separately.'
        )
    }
    const segments = value.split('/')
    if (segments.some((segment) => !REPOSITORY_SEGMENT.test(segment))) {
        return fail(
            'A repository name has lowercase segments separated by "/" without empty, "." or ".." segments.'
        )
    }
    if (normalizedHost === 'docker.io' && !value.includes('/')) {
        value = `library/${value}`
    }
    return ok(value)
}

export function validateRepositoryPattern(input: string): RuleResult<string> {
    const value = input.trim()
    if (
        value.length === 0 ||
        value.length > 1000 ||
        !GLOB.test(value) ||
        value.includes('..')
    ) {
        return fail(
            'A repository pattern is lowercase and uses only repository characters plus "*" and "?".'
        )
    }
    return ok(value)
}

export function validateProtectedTagPattern(input: string): RuleResult<string> {
    const value = input.trim()
    if (value.length === 0 || value.length > 256 || !GLOB.test(value)) {
        return fail(
            'A protected tag pattern is lowercase and uses only tag characters plus "*" and "?".'
        )
    }
    return ok(value)
}

export function validateProtectedTags(
    inputs: readonly string[]
): RuleResult<string[]> {
    if (inputs.length === 0 || inputs.length > MAX_TAG_POLICIES) {
        return fail(
            `A policy protects between 1 and ${String(MAX_TAG_POLICIES)} tag patterns.`
        )
    }
    const out: string[] = []
    for (const input of inputs) {
        const validated = validateProtectedTagPattern(input)
        if (!validated.ok) return validated
        if (!out.includes(validated.value)) out.push(validated.value)
    }
    return ok(out)
}

/** Linear two-pointer glob matcher: `*` and `?`, bounded input lengths. */
export function globMatches(pattern: string, value: string): boolean {
    if (pattern.length > 1000 || value.length > 1000) return false
    let patternIndex = 0
    let valueIndex = 0
    let starIndex = -1
    let starValueIndex = 0
    while (valueIndex < value.length) {
        const patternChar = pattern[patternIndex]
        const valueChar = value[valueIndex]
        if (patternChar === '?' || patternChar === valueChar) {
            patternIndex += 1
            valueIndex += 1
        } else if (patternChar === '*') {
            starIndex = patternIndex
            starValueIndex = valueIndex
            patternIndex += 1
        } else if (starIndex !== -1) {
            patternIndex = starIndex + 1
            starValueIndex += 1
            valueIndex = starValueIndex
        } else {
            return false
        }
    }
    while (pattern[patternIndex] === '*') patternIndex += 1
    return patternIndex === pattern.length
}

export type PolicyRefusal = {
    readonly policy: RegistryTagPolicyRow
    readonly tag: string
    readonly operation: 'delete' | 'overwrite'
}

/**
 * Protected-tag policy evaluation. Runs BEFORE any upstream mutation call.
 * A matching policy names the repository pattern and protected tag glob.
 */
export function findPolicyRefusal(input: {
    readonly policies: readonly RegistryTagPolicyRow[]
    readonly registryId: string
    readonly repository: string
    readonly tags: readonly string[]
    readonly operation: 'delete' | 'overwrite'
}): PolicyRefusal | null {
    for (const policy of input.policies) {
        if (!policy.enabled) continue
        if (policy.registryId !== input.registryId) continue
        if (!globMatches(policy.repositoryPattern, input.repository)) continue
        const allowed =
            input.operation === 'delete'
                ? policy.preventDelete
                : policy.preventOverwrite
        if (!allowed) continue
        for (const tag of input.tags) {
            if (
                policy.protectedTags.some((pattern) =>
                    globMatches(pattern, tag)
                )
            ) {
                return { policy, tag, operation: input.operation }
            }
        }
    }
    return null
}

/** Redact credentials/tokens from any persisted or returned free text. */
export function redactRegistrySecrets(
    input: string,
    secrets: readonly string[] = [],
    maxLength: number = MAX_DETAIL_LENGTH
): string {
    let value = input
    for (const secret of secrets) {
        if (secret.length < 3) continue
        value = value.split(secret).join('[redacted]')
    }
    value = value
        .replace(
            /(authorization\s*[:=]\s*)(?:basic|bearer)\s+[A-Za-z0-9._~+/=-]+/gi,
            '$1[redacted]'
        )
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
        .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/gi, 'Basic [redacted]')
        .replace(
            /((?:password|passwd|token|access_token|refresh_token|secret|authorization)\s*["']?\s*[:=]\s*["']?)([^"',\s;}]+)/gi,
            '$1[redacted]'
        )
        .replace(
            /([?&](?:password|token|access_token|refresh_token|secret)=)[^&\s]+/gi,
            '$1[redacted]'
        )
    return value.slice(0, maxLength)
}

function stableStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        const encoded: unknown = JSON.stringify(value)
        return typeof encoded === 'string' ? encoded : 'null'
    }
    if (Array.isArray(value)) {
        return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
    }
    const record = value as Record<string, unknown>
    return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
        .join(',')}}`
}

/** Stable request fingerprint for idempotency conflict detection. */
export function hashRegistryMutationRequest(
    input: Record<string, unknown>
): string {
    return createHash('sha256').update(stableStringify(input)).digest('hex')
}

export type ManifestReferenceSet = {
    readonly blobs: string[]
    readonly childManifests: string[]
    readonly schemaMediaType: string | null
}

function digestOfEntry(entry: unknown): string | null {
    if (typeof entry !== 'object' || entry === null) return null
    const digest = (entry as { digest?: unknown }).digest
    if (typeof digest !== 'string') return null
    const normalized = digest.trim().toLowerCase()
    return DIGEST.test(normalized) ? normalized : null
}

/** Extract config/layer blob digests and index child manifest digests, bounded. */
export function extractManifestReferences(document: Record<string, unknown>):
    | {
          readonly ok: true
          readonly value: ManifestReferenceSet
      }
    | { readonly ok: false; readonly reason: string } {
    const blobs: string[] = []
    const childManifests: string[] = []
    const config = document.config
    if (typeof config === 'object' && config !== null) {
        const digest = digestOfEntry(config)
        if (digest !== null) blobs.push(digest)
    }
    const layers = document.layers
    if (Array.isArray(layers)) {
        if (layers.length > 1000) {
            return {
                ok: false,
                reason: 'Manifest lists more than 1000 layers.',
            }
        }
        for (const layer of layers) {
            const digest = digestOfEntry(layer)
            if (digest !== null && !blobs.includes(digest)) blobs.push(digest)
        }
    }
    const manifests = document.manifests
    if (Array.isArray(manifests)) {
        if (manifests.length > 500) {
            return {
                ok: false,
                reason: 'OCI index lists more than 500 child manifests.',
            }
        }
        for (const entry of manifests) {
            const digest = digestOfEntry(entry)
            if (digest !== null && !childManifests.includes(digest)) {
                childManifests.push(digest)
            }
        }
    }
    const schemaMediaType =
        typeof document.mediaType === 'string' &&
        document.mediaType.trim().length > 0
            ? document.mediaType.trim()
            : null
    return { ok: true, value: { blobs, childManifests, schemaMediaType } }
}

export function isIndexManifest(
    document: Record<string, unknown>,
    mediaType: string | null
): boolean {
    if (Array.isArray(document.manifests)) return true
    const type = (mediaType ?? '').toLowerCase()
    return type.includes('image.index') || type.includes('manifest.list')
}
