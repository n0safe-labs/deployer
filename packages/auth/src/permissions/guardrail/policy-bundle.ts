import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import {
    guardrailValidationSummary,
    validateStoredGuardrailPolicy,
    type GuardrailMode,
    type GuardrailPolicyFields,
} from './policy-validation'

/** The purpose label binds a signature to this exact bundle format. */
export const POLICY_BUNDLE_PURPOSE = 'deployer:authz-policy-bundle:v1'
export const POLICY_BUNDLE_VERSION = 1 as const
export const POLICY_BUNDLE_DIGEST_PATTERN = /^[a-f0-9]{64}$/

export interface PolicyBundlePolicy extends GuardrailPolicyFields {
    readonly id: string
}

export interface PolicyBundleInput {
    readonly version?: typeof POLICY_BUNDLE_VERSION
    readonly issuedAt: string
    readonly policies: readonly PolicyBundlePolicy[]
}

export interface PolicyBundlePayload {
    readonly version: typeof POLICY_BUNDLE_VERSION
    readonly issuedAt: string
    readonly policies: readonly PolicyBundlePolicy[]
}

export interface SignedPolicyBundle extends PolicyBundlePayload {
    readonly digest: string
    readonly signature: string
}

export type PolicyBundleVerificationFailureReason =
    | 'malformed'
    | 'digest_mismatch'
    | 'signature_mismatch'
    | 'signing_secret_missing'

export type PolicyBundleVerification =
    | {
          readonly ok: true
          readonly payload: PolicyBundlePayload
          readonly digest: string
      }
    | {
          readonly ok: false
          readonly reason: PolicyBundleVerificationFailureReason
          readonly detail: string
      }

export interface PolicyBundleExplanation {
    readonly version: typeof POLICY_BUNDLE_VERSION
    readonly issuedAt: string
    readonly digest: string
    readonly policyCount: number
    readonly signaturePresent: boolean
    readonly policies: readonly {
        readonly id: string
        readonly mode: GuardrailMode
        readonly effect: GuardrailPolicyFields['effect']
        readonly priority: number
        readonly enabled: boolean
    }[]
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Deterministic JSON: object keys sorted, undefined object fields omitted, arrays in order.
 * Unsupported values throw instead of being silently coerced into a second canonical form.
 */
export function canonicalJson(value: unknown): string {
    if (value === null) return 'null'
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new Error('canonicalJson: non-finite numbers are not allowed')
        }
        return JSON.stringify(value)
    }
    if (typeof value === 'string') return JSON.stringify(value)
    if (Array.isArray(value)) {
        return `[${value
            .map((entry) =>
                entry === undefined ? 'null' : canonicalJson(entry)
            )
            .join(',')}]`
    }
    if (typeof value === 'object') {
        if (!isPlainRecord(value)) {
            throw new Error('canonicalJson: only plain objects are allowed')
        }
        const prototype: unknown = Object.getPrototypeOf(value)
        if (prototype !== Object.prototype && prototype !== null) {
            throw new Error('canonicalJson: only plain objects are allowed')
        }
        const keys = Object.keys(value)
            .filter((key) => value[key] !== undefined)
            .sort()
        return `{${keys
            .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
            .join(',')}}`
    }
    throw new Error(`canonicalJson: unsupported value type ${typeof value}`)
}

function normalizePolicy(raw: unknown): PolicyBundlePolicy {
    if (!isPlainRecord(raw)) {
        throw new Error('policy bundle: policy must be an object')
    }
    const result = validateStoredGuardrailPolicy({
        ...raw,
        builtin: false,
    })
    if (!result.ok) {
        throw new Error(
            `policy bundle: malformed policy (${guardrailValidationSummary(result.issues)})`
        )
    }
    const { builtin: _builtin, ...policy } = result.value
    return policy
}

/** Canonical bundle payload: policies validated and sorted by id so set order never changes the digest. */
export function canonicalPolicyBundle(
    input: PolicyBundleInput
): PolicyBundlePayload {
    const version = input.version ?? POLICY_BUNDLE_VERSION
    if (version !== POLICY_BUNDLE_VERSION) {
        throw new Error('policy bundle: unsupported version')
    }
    if (
        typeof input.issuedAt !== 'string' ||
        input.issuedAt.trim().length === 0 ||
        !Number.isFinite(Date.parse(input.issuedAt))
    ) {
        throw new Error('policy bundle: issuedAt must be an ISO timestamp')
    }
    const seen = new Set<string>()
    const policies = [...input.policies]
        .map((raw) => normalizePolicy(raw))
        .map((policy) => {
            if (seen.has(policy.id)) {
                throw new Error(
                    `policy bundle: duplicate policy id "${policy.id}"`
                )
            }
            seen.add(policy.id)
            return {
                id: policy.id,
                mode: policy.mode,
                effect: policy.effect,
                priority: policy.priority,
                match: policy.match,
                condition: policy.condition,
                requirements: policy.requirements,
                limit: policy.limit,
                enabled: policy.enabled,
            }
        })
        .sort((left, right) => left.id.localeCompare(right.id))

    return {
        version: POLICY_BUNDLE_VERSION,
        issuedAt: input.issuedAt,
        policies,
    }
}

export function policyBundleDigest(payload: PolicyBundlePayload): string {
    return createHash('sha256').update(canonicalJson(payload)).digest('hex')
}

export function policyBundleSigningMessage(digest: string): string {
    return `${POLICY_BUNDLE_PURPOSE}\u0000${digest}`
}

function safeHexEqual(left: string, right: string): boolean {
    if (!POLICY_BUNDLE_DIGEST_PATTERN.test(left)) return false
    if (!POLICY_BUNDLE_DIGEST_PATTERN.test(right)) return false
    const a = Buffer.from(left, 'hex')
    const b = Buffer.from(right, 'hex')
    return a.length === b.length && timingSafeEqual(a, b)
}

/** Sign the canonical payload with an HMAC-SHA256 bound to `POLICY_BUNDLE_PURPOSE`. */
export function signPolicyBundle(
    input: PolicyBundleInput,
    secret: string
): SignedPolicyBundle {
    if (secret.length === 0) {
        throw new Error('policy bundle: signing secret is required')
    }
    const payload = canonicalPolicyBundle(input)
    const digest = policyBundleDigest(payload)
    const signature = createHmac('sha256', secret)
        .update(policyBundleSigningMessage(digest))
        .digest('hex')
    return { ...payload, digest, signature }
}

/** Verify digest and signature in constant time; every malformed/tampered bundle is a typed refusal. */
export function verifyPolicyBundle(
    bundle: unknown,
    secret: string
): PolicyBundleVerification {
    if (!isPlainRecord(bundle)) {
        return {
            ok: false,
            reason: 'malformed',
            detail: 'policy bundle must be an object',
        }
    }
    if (bundle.version !== POLICY_BUNDLE_VERSION) {
        return {
            ok: false,
            reason: 'malformed',
            detail: 'policy bundle version is not supported',
        }
    }
    if (typeof bundle.issuedAt !== 'string') {
        return {
            ok: false,
            reason: 'malformed',
            detail: 'policy bundle issuedAt must be a string',
        }
    }
    if (!Array.isArray(bundle.policies)) {
        return {
            ok: false,
            reason: 'malformed',
            detail: 'policy bundle policies must be an array',
        }
    }
    if (
        typeof bundle.digest !== 'string' ||
        typeof bundle.signature !== 'string'
    ) {
        return {
            ok: false,
            reason: 'malformed',
            detail: 'policy bundle digest and signature must be strings',
        }
    }
    let payload: PolicyBundlePayload
    try {
        payload = canonicalPolicyBundle({
            version: POLICY_BUNDLE_VERSION,
            issuedAt: bundle.issuedAt,
            policies: bundle.policies as readonly PolicyBundlePolicy[],
        })
    } catch (cause) {
        return {
            ok: false,
            reason: 'malformed',
            detail: cause instanceof Error ? cause.message : String(cause),
        }
    }
    const digest = policyBundleDigest(payload)
    if (!safeHexEqual(bundle.digest, digest)) {
        return {
            ok: false,
            reason: 'digest_mismatch',
            detail: 'policy bundle content does not match its digest',
        }
    }
    if (secret.length === 0) {
        return {
            ok: false,
            reason: 'signing_secret_missing',
            detail: 'policy bundle verification requires the signing secret',
        }
    }
    const expected = createHmac('sha256', secret)
        .update(policyBundleSigningMessage(digest))
        .digest('hex')
    if (!safeHexEqual(bundle.signature, expected)) {
        return {
            ok: false,
            reason: 'signature_mismatch',
            detail: 'policy bundle signature is not valid for this platform secret',
        }
    }
    return { ok: true, payload, digest }
}

/** Operator summary: enough to explain what a signed bundle carries without re-parsing every field. */
export function explainPolicyBundle(
    bundle: SignedPolicyBundle
): PolicyBundleExplanation {
    return {
        version: bundle.version,
        issuedAt: bundle.issuedAt,
        digest: bundle.digest,
        policyCount: bundle.policies.length,
        signaturePresent: bundle.signature.length > 0,
        policies: bundle.policies.map((policy) => ({
            id: policy.id,
            mode: policy.mode,
            effect: policy.effect,
            priority: policy.priority,
            enabled: policy.enabled,
        })),
    }
}
