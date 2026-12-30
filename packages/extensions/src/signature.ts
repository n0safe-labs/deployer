import { createHash, createPublicKey, verify } from 'node:crypto'

import { checkCompatible } from './compat'
import { ExtensionRefused, type ExtensionRefusedReason } from './errors'
import { EXTENSION_PROTOCOL, FIRST_PARTY_PUBLISHER } from './kinds'
import { extensionManifestSchema, type ExtensionManifest } from './manifest'

export const MAX_BUNDLE_BYTES = 32 * 1024 * 1024
const SHA256_HEX = /^[a-f0-9]{64}$/
const ED25519_SIGNATURE_HEX = /^[0-9a-fA-F]{128}$/

export type Signature = {
    readonly alg: 'ed25519'
    /** Key id resolved against the platform's configured trust roots. */
    readonly keyId: string
    /** Hex Ed25519 signature over the raw 32 digest bytes. */
    readonly value: string
}

export type BundleReference = {
    readonly digest: string
    readonly bytes: number
}

export type SignedManifest = {
    readonly manifest: ExtensionManifest
    /** sha256 of `canonicalJson(manifest)`, hex. */
    readonly digest: string
    readonly signature: Signature
    readonly bundle?: BundleReference
}

type SignatureInput = {
    readonly alg: string
    readonly keyId: string
    readonly value: string
}

export type SignedManifestInput = {
    readonly manifest: unknown
    readonly digest: string
    readonly signature: SignatureInput
    readonly bundle?: BundleReference
}

export type TrustStore = {
    /** Map of trusted keyId to PEM-encoded Ed25519 public key. */
    readonly keys: Readonly<Record<string, string>>
    /** Platform release version (`DEPLOYER_VERSION`) used for the engines.platform gate. */
    readonly platformVersion: string
}

export type VerifySignedManifestResult =
    | {
          readonly ok: true
          readonly manifest: ExtensionManifest
          readonly digest: string
          readonly keyId: string
      }
    | { readonly ok: false; readonly error: ExtensionRefused }

/**
 * Canonical JSON: recursively sorted object keys, array order preserved, object properties with
 * `undefined` omitted, no whitespace. Non-finite numbers and non-JSON values throw. This single
 * function is the digest/integrity spec; signatures cover the raw sha256 digest bytes.
 */
export function canonicalJson(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new TypeError(
                'canonicalJson: non-finite numbers are not allowed'
            )
        }
        return JSON.stringify(value)
    }
    if (typeof value === 'string') return JSON.stringify(value)
    if (Array.isArray(value)) {
        return `[${(value as readonly unknown[])
            .map((item) => canonicalJson(item === undefined ? null : item))
            .join(',')}]`
    }
    if (typeof value === 'object') {
        const record = value as Record<string, unknown>
        const parts: string[] = []
        for (const key of Object.keys(record).sort()) {
            const item = record[key]
            if (item === undefined) continue
            parts.push(`${JSON.stringify(key)}:${canonicalJson(item)}`)
        }
        return `{${parts.join(',')}}`
    }
    throw new TypeError(
        `canonicalJson: unsupported value of type ${typeof value}`
    )
}

export function sha256Hex(input: string | Uint8Array): string {
    return createHash('sha256').update(input).digest('hex')
}

export function manifestDigest(manifest: unknown): string {
    return sha256Hex(canonicalJson(manifest))
}

function refused(
    reason: ExtensionRefusedReason,
    detail: string,
    extensionId?: string
): VerifySignedManifestResult {
    return {
        ok: false,
        error: new ExtensionRefused(
            extensionId === undefined
                ? { reason, detail }
                : { reason, detail, extensionId }
        ),
    }
}

function rawExtensionId(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null) return undefined
    const id = (value as { id?: unknown }).id
    return typeof id === 'string' ? id : undefined
}

function formatZodIssues(
    issues: readonly {
        readonly path: readonly PropertyKey[]
        readonly message: string
    }[]
): string {
    return issues
        .map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`)
        .join('; ')
}

/**
 * Verify a signed manifest in the doc 23 §5.3 order:
 * schema -> platform/protocol compatibility -> digest -> trusted signer -> Ed25519 signature ->
 * publisher namespace -> first-party in-process rule -> worker bundle shape.
 */
export function verifySignedManifest(
    input: SignedManifestInput,
    trust: TrustStore
): VerifySignedManifestResult {
    const parsed = extensionManifestSchema.safeParse(input.manifest)
    if (!parsed.success) {
        return refused(
            'schema',
            formatZodIssues(parsed.error.issues),
            rawExtensionId(input.manifest)
        )
    }
    const manifest = parsed.data
    const extensionId = manifest.id

    const compatibility = checkCompatible(manifest, trust.platformVersion)
    if (!compatibility.ok) {
        if (compatibility.reason === 'incompatible-platform') {
            return refused(
                compatibility.reason,
                `platform ${trust.platformVersion} does not satisfy ${manifest.engines.platform}`,
                extensionId
            )
        }
        return refused(
            compatibility.reason,
            `extension protocol ${String(manifest.engines.protocol)} does not match ${String(EXTENSION_PROTOCOL)}`,
            extensionId
        )
    }

    const computedDigest = manifestDigest(manifest)
    const rawDigest =
        input.manifest === manifest
            ? computedDigest
            : manifestDigest(input.manifest)
    const digest =
        input.digest === computedDigest
            ? computedDigest
            : input.digest === rawDigest
              ? rawDigest
              : null
    if (digest === null) {
        return refused(
            'digest-mismatch',
            'manifest digest does not match canonicalJson(manifest)',
            extensionId
        )
    }

    const rawSignature: unknown = input.signature
    if (typeof rawSignature !== 'object' || rawSignature === null) {
        return refused('unknown-signer', 'missing signature', extensionId)
    }
    const signature = rawSignature as {
        readonly alg?: unknown
        readonly keyId?: unknown
        readonly value?: unknown
    }
    const keyId = signature.keyId
    if (typeof keyId !== 'string' || !Object.hasOwn(trust.keys, keyId)) {
        return refused(
            'unknown-signer',
            `unknown signing key '${typeof keyId === 'string' ? keyId : '?'}'`,
            extensionId
        )
    }
    const publicKeyPem = trust.keys[keyId]
    if (typeof publicKeyPem !== 'string' || publicKeyPem.length === 0) {
        return refused(
            'bad-signature',
            'trusted signer has no public key',
            extensionId
        )
    }

    if (
        signature.alg !== 'ed25519' ||
        typeof signature.value !== 'string' ||
        !ED25519_SIGNATURE_HEX.test(signature.value)
    ) {
        return refused(
            'bad-signature',
            'signature must be an Ed25519 hex value',
            extensionId
        )
    }

    const signatureBytes = Buffer.from(signature.value, 'hex')
    let signatureValid: boolean
    try {
        const publicKey = createPublicKey(publicKeyPem)
        signatureValid = verify(
            null,
            Buffer.from(digest, 'hex'),
            publicKey,
            signatureBytes
        )
    } catch {
        signatureValid = false
    }
    if (!signatureValid) {
        return refused(
            'bad-signature',
            'Ed25519 signature did not verify over the manifest digest',
            extensionId
        )
    }

    const firstSegment = manifest.id.split('.')[0] ?? ''
    if (
        !manifest.id.startsWith(`${manifest.publisher.id}.`) ||
        (firstSegment === FIRST_PARTY_PUBLISHER &&
            manifest.publisher.id !== FIRST_PARTY_PUBLISHER)
    ) {
        return refused(
            'publisher-mismatch',
            `extension id '${manifest.id}' is outside publisher namespace '${manifest.publisher.id}'`,
            extensionId
        )
    }

    if (
        manifest.runs.class === 'in-process' &&
        manifest.publisher.id !== FIRST_PARTY_PUBLISHER
    ) {
        return refused(
            'third-party-not-allowed',
            'in-process extensions are restricted to the first-party publisher',
            extensionId
        )
    }

    if (input.bundle !== undefined) {
        const bundle: unknown = input.bundle
        if (
            typeof bundle !== 'object' ||
            bundle === null ||
            typeof (bundle as BundleReference).digest !== 'string' ||
            !SHA256_HEX.test((bundle as BundleReference).digest) ||
            typeof (bundle as BundleReference).bytes !== 'number' ||
            !Number.isInteger((bundle as BundleReference).bytes) ||
            (bundle as BundleReference).bytes < 0 ||
            (bundle as BundleReference).bytes > MAX_BUNDLE_BYTES
        ) {
            return refused(
                'payload',
                'worker bundle must have a sha256 hex digest and be at most 32 MiB',
                extensionId
            )
        }
    }

    return {
        ok: true,
        manifest,
        digest,
        keyId,
    }
}
