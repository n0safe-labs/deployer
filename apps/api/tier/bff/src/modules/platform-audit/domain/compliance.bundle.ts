import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import {
    CONTROL_MAP_VERSION,
    type ControlDefinition,
    type ControlFramework,
    type EvidenceSelector,
} from './compliance.controls'

/**
 * The signed compliance evidence document and its OFFLINE verifier (`B07`).
 *
 * ── WHAT A BUNDLE PROVES, AND WHAT IT DOES NOT ──────────────────────────────
 * A bundle proves that the facts it contains are the facts the platform wrote
 * at `generatedAt`, and (when keyed) that the writer held the signing key. It
 * does NOT prove the facts are true, complete for every control a framework
 * asks, or that a third party audited them. Every payload therefore carries
 * `attestation: 'self-attestation-not-a-certification'`; the verifier treats a
 * different label as a failed check, and a reader is never left to infer it.
 *
 * ── WHY CANONICAL JSON IS NOT `JSON.stringify` ──────────────────────────────
 * Object key order is not part of JSON, but it IS part of a byte string. Two
 * writers serializing the same bundle with a different insertion order would
 * produce different hashes, and a verifier would report tampering where there
 * is none. {@link canonicalJson} sorts every object's keys lexicographically at
 * every depth; arrays keep their order, because a list of controls is ordered
 * by the control map.
 *
 * ── WHY THE PAYLOAD HASH IS ALWAYS PRESENT ──────────────────────────────────
 * The unkeyed mode is not "no integrity": `signature = payloadHash` and the
 * algorithm says `sha256-unkeyed`. That detects edits, but it cannot prove WHO
 * wrote the bundle (anyone can recompute it). The caveat spelling that out is
 * added while BUILDING the payload, so it is covered by the signature rather
 * than appended to a stored record afterwards.
 */

export { CONTROL_MAP_VERSION }

/** The format string recorded in every payload and row. Bump only for a breaking shape change. */
export const COMPLIANCE_BUNDLE_SCHEMA_VERSION = 'compliance-evidence/v1'

/** The honest label every returned/persisted bundle carries. */
export const COMPLIANCE_ATTESTATION_LABEL =
    'self-attestation-not-a-certification' as const

/** Always present: a bundle is evidence gathered by the platform itself. */
export const SELF_ATTESTATION_CAVEAT =
    'This bundle is self-attestation evidence produced by the platform. It is not an audit opinion and not a certification.'

/** Added when no signing key is configured; covered by the hash because it is in the payload. */
export const UNKEYED_SIGNATURE_CAVEAT =
    'This bundle is unkeyed (sha256-unkeyed). The hash proves integrity, not authorship: anyone who can rewrite the payload can recompute the hash.'

export type ComplianceControlStatus = 'satisfied' | 'partial' | 'not-evidenced'

/** Free-form FACTS only; a selector's descriptor is reported next to them. */
export type ComplianceEvidenceFact = Readonly<Record<string, unknown>>

/** One resolved selector, exactly as the payload stores it. */
export type ComplianceEvidenceEntry = {
    readonly selector: EvidenceSelector
    readonly observedAt: string
    readonly facts: ComplianceEvidenceFact
}

export type ComplianceBundleControl = {
    readonly id: string
    readonly framework: ControlFramework
    readonly title: string
    readonly requirement: string
    readonly status: ComplianceControlStatus
    readonly evidence: readonly ComplianceEvidenceEntry[]
}

export type ComplianceBundleTotals = {
    readonly controls: number
    readonly satisfied: number
    readonly partial: number
    readonly notEvidenced: number
    readonly evidence: number
    readonly evidenceUnavailable: number
}

export type ComplianceBundleChain = {
    /** How many audit rows the chain walk inspected. */
    readonly checked: number
    /** True only when the walk found no broken hash or link. */
    readonly ok: boolean
    /** The newest retention checkpoint hash, when one exists. */
    readonly latestCheckpointHash: string | null
}

export type ComplianceBundlePayload = {
    readonly schemaVersion: typeof COMPLIANCE_BUNDLE_SCHEMA_VERSION
    readonly controlMapVersion: string
    readonly generatedAt: string
    readonly period: {
        readonly from: string
        readonly to: string
    }
    readonly organizationId: string | null
    readonly attestation: typeof COMPLIANCE_ATTESTATION_LABEL
    readonly controls: readonly ComplianceBundleControl[]
    readonly totals: ComplianceBundleTotals
    readonly chain: ComplianceBundleChain
    readonly caveats: readonly string[]
}

export type ComplianceBundleSummary = {
    readonly controlsTotal: number
    readonly controlsSatisfied: number
    readonly controlsPartial: number
    readonly controlsNotEvidenced: number
    readonly evidenceItems: number
    readonly evidenceUnavailable: number
    readonly chainOk: boolean
}

/**
 * A selector the service has already resolved.
 *
 * `available: false` means the source could not be read at all; `complete:
 * false` means it was readable only in part. Both make the enclosing control
 * at most `partial`, and neither is allowed to disappear from the payload.
 */
export type ResolvedControlEvidence = {
    readonly selector: EvidenceSelector
    readonly observedAt: Date | string
    readonly facts: ComplianceEvidenceFact
    readonly available: boolean
    readonly complete?: boolean
}

export type ControlEvidenceInput = {
    readonly control: ControlDefinition
    readonly evidence: readonly ResolvedControlEvidence[]
}

export type BuildComplianceBundleInput = {
    readonly generatedAt: Date | string
    readonly period: {
        readonly from: Date | string
        readonly to: Date | string
    }
    readonly organizationId: string | null
    readonly controls: readonly ControlEvidenceInput[]
    readonly chain: ComplianceBundleChain
    /** False adds {@link UNKEYED_SIGNATURE_CAVEAT} BEFORE the payload is hashed. */
    readonly keyed: boolean
    readonly caveats?: readonly string[]
}

export type BuiltComplianceBundle = {
    readonly payload: ComplianceBundlePayload
    readonly summary: ComplianceBundleSummary
    readonly caveats: readonly string[]
    readonly payloadHash: string
}

export type ComplianceSignatureAlgorithm = 'hmac-sha256' | 'sha256-unkeyed'

export type ComplianceBundleSignature = {
    readonly signature: string
    readonly algorithm: ComplianceSignatureAlgorithm
    /** SHA-256(key).slice(0, 16); never the key itself. */
    readonly keyId: string | null
}

function isoOf(value: Date | string, field: string): string {
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) {
        throw new TypeError(`${field} must be a valid date or ISO string`)
    }
    return date.toISOString()
}

/** Lowercase hex SHA-256 of a UTF-8 string. */
export function sha256Hex(text: string): string {
    return createHash('sha256').update(text, 'utf8').digest('hex')
}

function encodeCanonical(
    value: unknown,
    seen: Set<object>
): string | undefined {
    if (value === null) return 'null'
    switch (typeof value) {
        case 'string':
            return JSON.stringify(value)
        case 'number':
            if (!Number.isFinite(value)) {
                throw new TypeError(
                    'canonicalJson cannot encode a non-finite number'
                )
            }
            return JSON.stringify(value)
        case 'boolean':
            return value ? 'true' : 'false'
        case 'bigint':
            throw new TypeError('canonicalJson cannot encode a bigint')
        case 'undefined':
        case 'function':
        case 'symbol':
            return undefined
        case 'object':
            break
        default: {
            throw new TypeError(`canonicalJson cannot encode a ${typeof value}`)
        }
    }

    const object = value
    if (object instanceof Date) {
        throw new TypeError(
            'canonicalJson needs ISO strings, not Date objects; convert before hashing'
        )
    }
    if (seen.has(object)) {
        throw new TypeError('canonicalJson cannot encode a circular structure')
    }
    seen.add(object)
    try {
        if (Array.isArray(object)) {
            const items = object.map(
                (item) => encodeCanonical(item, seen) ?? 'null'
            )
            return `[${items.join(',')}]`
        }
        const record = object as Record<string, unknown>
        const parts: string[] = []
        // Lexicographic at EVERY depth, not just the root. `sort()` is
        // UTF-16-code-unit order, which is deterministic across engines.
        for (const key of Object.keys(record).sort()) {
            const encoded = encodeCanonical(record[key], seen)
            if (encoded === undefined) continue
            parts.push(`${JSON.stringify(key)}:${encoded}`)
        }
        return `{${parts.join(',')}}`
    } finally {
        seen.delete(object)
    }
}

/**
 * Deterministic JSON: sorted object keys, ordered arrays, `undefined`
 * properties omitted, `undefined` array entries written as `null` (JSON's own
 * array rule). Throws rather than guessing for values JSON cannot represent.
 */
export function canonicalJson(value: unknown): string {
    const encoded = encodeCanonical(value, new Set())
    if (encoded === undefined) {
        throw new TypeError('canonicalJson needs a JSON value, not undefined')
    }
    return encoded
}

function statusOf(
    evidence: readonly ResolvedControlEvidence[]
): ComplianceControlStatus {
    if (evidence.length === 0) return 'not-evidenced'
    if (evidence.every((entry) => !entry.available)) return 'not-evidenced'
    if (
        evidence.some((entry) => !entry.available || entry.complete === false)
    ) {
        return 'partial'
    }
    return 'satisfied'
}

function dedupeCaveats(caveats: readonly string[]): readonly string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const caveat of caveats) {
        const trimmed = caveat.trim()
        if (trimmed === '' || seen.has(trimmed)) continue
        seen.add(trimmed)
        result.push(trimmed)
    }
    return result
}

/**
 * Build the payload, its summary and its hash.
 *
 * The returned `payloadHash` is what `signComplianceBundle` signs; the caller
 * must persist the SAME payload it hashed (a re-build with a different
 * `generatedAt` is a different document and will not verify).
 */
export function buildComplianceBundle(
    input: BuildComplianceBundleInput
): BuiltComplianceBundle {
    const generatedAt = isoOf(input.generatedAt, 'generatedAt')
    const from = isoOf(input.period.from, 'period.from')
    const to = isoOf(input.period.to, 'period.to')
    if (new Date(from).getTime() > new Date(to).getTime()) {
        throw new TypeError('period.from must not be after period.to')
    }

    const controls: ComplianceBundleControl[] = input.controls.map(
        ({ control, evidence }) => ({
            id: control.id,
            framework: control.framework,
            title: control.title,
            requirement: control.requirement,
            status: statusOf(evidence),
            evidence: evidence.map((entry) => ({
                selector: entry.selector,
                observedAt: isoOf(entry.observedAt, 'evidence.observedAt'),
                facts: entry.facts,
            })),
        })
    )

    const totals: ComplianceBundleTotals = {
        controls: controls.length,
        satisfied: controls.filter((c) => c.status === 'satisfied').length,
        partial: controls.filter((c) => c.status === 'partial').length,
        notEvidenced: controls.filter((c) => c.status === 'not-evidenced')
            .length,
        evidence: controls.reduce((sum, c) => sum + c.evidence.length, 0),
        evidenceUnavailable: input.controls.reduce(
            (sum, group) =>
                sum + group.evidence.filter((entry) => !entry.available).length,
            0
        ),
    }

    const caveats = dedupeCaveats([
        SELF_ATTESTATION_CAVEAT,
        ...(input.keyed ? [] : [UNKEYED_SIGNATURE_CAVEAT]),
        ...(input.caveats ?? []),
    ])

    const payload: ComplianceBundlePayload = {
        schemaVersion: COMPLIANCE_BUNDLE_SCHEMA_VERSION,
        controlMapVersion: CONTROL_MAP_VERSION,
        generatedAt,
        period: { from, to },
        organizationId: input.organizationId,
        attestation: COMPLIANCE_ATTESTATION_LABEL,
        controls,
        totals,
        chain: input.chain,
        caveats,
    }

    const summary: ComplianceBundleSummary = {
        controlsTotal: totals.controls,
        controlsSatisfied: totals.satisfied,
        controlsPartial: totals.partial,
        controlsNotEvidenced: totals.notEvidenced,
        evidenceItems: totals.evidence,
        evidenceUnavailable: totals.evidenceUnavailable,
        chainOk: input.chain.ok,
    }

    return {
        payload,
        summary,
        caveats,
        payloadHash: sha256Hex(canonicalJson(payload)),
    }
}

/**
 * Sign the canonical payload.
 *
 * Never returns the key. The key id is a truncated SHA-256 of the key, which
 * lets a verifier select a key from a key ring without the bundle revealing
 * which secret was used beyond a comparison token.
 */
export function signComplianceBundle(
    payload: unknown,
    key: string | null
): ComplianceBundleSignature {
    const canonical = canonicalJson(payload)
    const payloadHash = sha256Hex(canonical)
    if (key === null || key === '') {
        return {
            signature: payloadHash,
            algorithm: 'sha256-unkeyed',
            keyId: null,
        }
    }
    return {
        signature: createHmac('sha256', key)
            .update(canonical, 'utf8')
            .digest('hex'),
        algorithm: 'hmac-sha256',
        keyId: sha256Hex(key).slice(0, 16),
    }
}

export type ComplianceVerificationCheck = {
    readonly id: string
    readonly ok: boolean
    readonly detail: string
}

export type ComplianceVerification = {
    readonly ok: boolean
    readonly checks: readonly ComplianceVerificationCheck[]
}

export type ComplianceVerificationOptions = {
    /** Required to verify an `hmac-sha256` bundle. */
    readonly key?: string | null
    /** When supplied, also rejects a `generatedAt` in the future. */
    readonly now?: Date
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isIso(value: unknown): value is string {
    if (typeof value !== 'string') return false
    const date = new Date(value)
    return !Number.isNaN(date.getTime())
}

function equalHex(left: string, right: string): boolean {
    const hex = /^[0-9a-f]+$/i
    if (left.length !== right.length || !hex.test(left) || !hex.test(right)) {
        // A non-hex or length-mismatched value can never be a valid signature;
        // comparing as strings keeps the failure honest without a throw.
        return left === right
    }
    return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

const PAYLOAD_SHAPE_CHECKS = [
    'schema version is a string',
    'control map version is a string',
    'generatedAt is a valid ISO instant',
    'period.from and period.to are valid ISO instants',
    'attestation names self-attestation',
    'controls is an array of control records with evidence arrays',
] as const

function payloadShapeOk(payload: Record<string, unknown>): boolean {
    if (typeof payload.schemaVersion !== 'string') return false
    if (typeof payload.controlMapVersion !== 'string') return false
    if (!isIso(payload.generatedAt)) return false
    const period = payload.period
    if (!isRecord(period) || !isIso(period.from) || !isIso(period.to)) {
        return false
    }
    if (payload.attestation !== COMPLIANCE_ATTESTATION_LABEL) return false
    const controls = payload.controls
    if (!Array.isArray(controls)) return false
    for (const control of controls) {
        if (!isRecord(control)) return false
        if (typeof control.id !== 'string') return false
        if (control.framework !== 'SOC2' && control.framework !== 'GDPR') {
            return false
        }
        if (typeof control.title !== 'string') return false
        if (typeof control.requirement !== 'string') return false
        if (
            control.status !== 'satisfied' &&
            control.status !== 'partial' &&
            control.status !== 'not-evidenced'
        ) {
            return false
        }
        const evidence = control.evidence
        if (!Array.isArray(evidence)) return false
        for (const entry of evidence) {
            if (!isRecord(entry)) return false
            if (!isRecord(entry.selector)) return false
            if (!isIso(entry.observedAt)) return false
            if (!isRecord(entry.facts)) return false
        }
    }
    return true
}

/**
 * Verify a stored bundle OFFLINE: no database, no network, no clock unless the
 * caller supplies `now`.
 *
 * The checks are independent and every one is reported, so a failure names
 * what is wrong instead of saying "invalid". A malformed input is a failed
 * check, never an exception: this function is also the thing a third party
 * runs against a file someone emailed them.
 */
export function verifyComplianceBundle(
    bundle: unknown,
    options: ComplianceVerificationOptions = {}
): ComplianceVerification {
    const checks: ComplianceVerificationCheck[] = []
    const add = (id: string, ok: boolean, detail: string): void => {
        checks.push({ id, ok, detail })
    }

    add(
        'bundle-shape',
        isRecord(bundle) &&
            isRecord(bundle.payload) &&
            typeof bundle.payloadHash === 'string' &&
            typeof bundle.signature === 'string' &&
            typeof bundle.signatureAlgorithm === 'string',
        `A bundle needs payload, payloadHash, signature and signatureAlgorithm. Expected: ${PAYLOAD_SHAPE_CHECKS.join('; ')}.`
    )

    if (!isRecord(bundle) || !isRecord(bundle.payload)) {
        return { ok: false, checks }
    }

    const payload = bundle.payload
    const payloadHash =
        typeof bundle.payloadHash === 'string' ? bundle.payloadHash : ''
    const signature =
        typeof bundle.signature === 'string' ? bundle.signature : ''
    const algorithm = bundle.signatureAlgorithm

    add(
        'payload-shape',
        payloadShapeOk(payload),
        'The payload must match the documented compliance-evidence/v1 shape.'
    )

    let canonical: string | null = null
    try {
        canonical = canonicalJson(payload)
        add(
            'canonical-payload',
            true,
            'The payload canonicalises deterministically.'
        )
    } catch (error) {
        add(
            'canonical-payload',
            false,
            `The payload cannot be canonicalised: ${
                error instanceof Error ? error.message : String(error)
            }`
        )
    }

    add(
        'schema-version',
        payload.schemaVersion === COMPLIANCE_BUNDLE_SCHEMA_VERSION,
        `Expected ${COMPLIANCE_BUNDLE_SCHEMA_VERSION}.`
    )
    add(
        'control-map-version',
        payload.controlMapVersion === CONTROL_MAP_VERSION,
        `Expected ${CONTROL_MAP_VERSION}.`
    )
    add(
        'attestation',
        payload.attestation === COMPLIANCE_ATTESTATION_LABEL,
        `A bundle must be labelled ${COMPLIANCE_ATTESTATION_LABEL}.`
    )

    const periodValue = isRecord(payload.period) ? payload.period : null
    const periodOk =
        periodValue !== null && isIso(periodValue.from) && isIso(periodValue.to)
    if (periodValue === null || !periodOk) {
        add(
            'period-order',
            false,
            'period.from and period.to must be ISO instants.'
        )
    } else {
        add(
            'period-order',
            new Date(periodValue.from as string).getTime() <=
                new Date(periodValue.to as string).getTime(),
            'period.from must not be after period.to.'
        )
    }

    const generatedAtOk = isIso(payload.generatedAt)
    if (!generatedAtOk || periodValue === null || !periodOk) {
        add(
            'generated-at-after-period',
            false,
            'generatedAt and period.to must both be ISO instants.'
        )
    } else {
        add(
            'generated-at-after-period',
            new Date(payload.generatedAt as string).getTime() >=
                new Date(periodValue.to as string).getTime(),
            'generatedAt must not be before the end of the period it claims to cover.'
        )
    }

    const computed = canonical === null ? null : sha256Hex(canonical)
    add(
        'payload-hash',
        computed !== null && equalHex(computed, payloadHash),
        computed === null
            ? 'Cannot recompute a hash for a payload that does not canonicalise.'
            : 'payloadHash must equal SHA-256(canonicalJson(payload)).'
    )

    const algorithmOk =
        algorithm === 'hmac-sha256' || algorithm === 'sha256-unkeyed'
    add(
        'signature-algorithm',
        algorithmOk,
        'signatureAlgorithm must be hmac-sha256 or sha256-unkeyed.'
    )

    const key =
        options.key === undefined || options.key === null || options.key === ''
            ? null
            : options.key

    if (algorithm === 'hmac-sha256' && key !== null && canonical !== null) {
        const keyId = sha256Hex(key).slice(0, 16)
        add(
            'signing-key-id',
            bundle.signingKeyId === keyId,
            `The bundle must name key id ${keyId} for the supplied key.`
        )
    }

    if (canonical === null) {
        add(
            'signature',
            false,
            'Cannot verify a signature over an uncanonicalisable payload.'
        )
    } else if (algorithm === 'hmac-sha256') {
        if (key === null) {
            add(
                'signature',
                false,
                'This bundle is HMAC-signed; verification needs the signing key.'
            )
        } else {
            const expected = createHmac('sha256', key)
                .update(canonical, 'utf8')
                .digest('hex')
            add(
                'signature',
                equalHex(expected, signature),
                'signature must equal HMAC-SHA256(key, canonicalJson(payload)).'
            )
        }
    } else if (algorithm === 'sha256-unkeyed') {
        add(
            'signature',
            computed !== null && equalHex(computed, signature),
            'An unkeyed bundle signature must equal the payload hash.'
        )
    } else {
        add('signature', false, 'Unknown signature algorithm.')
    }

    if (options.now !== undefined) {
        add(
            'generated-at-not-future',
            generatedAtOk &&
                new Date(payload.generatedAt as string).getTime() <=
                    options.now.getTime(),
            'generatedAt must not be after the verification instant.'
        )
    }

    return { ok: checks.every((check) => check.ok), checks }
}

/**
 * The documented wire format. A third party reimplementing verification must
 * be able to do it from this string plus the stored payload; it deliberately
 * names the exact serialization rule rather than saying "JSON".
 */
export const COMPLIANCE_BUNDLE_FORMAT_DOC = `Compliance evidence bundle format: compliance-evidence/v1

STORED ENVELOPE (the row this platform persists, and what an export contains):
{
  "payload": <payload>,
  "payloadHash": "<lowercase hex sha256>",
  "signature": "<lowercase hex>",
  "signatureAlgorithm": "hmac-sha256" | "sha256-unkeyed",
  "signingKeyId": "<16 hex chars>" | null
}

PAYLOAD:
{
  "schemaVersion": "compliance-evidence/v1",
  "controlMapVersion": "compliance-control-map/v1",
  "generatedAt": "<ISO-8601 instant>",
  "period": { "from": "<ISO-8601>", "to": "<ISO-8601>" },
  "organizationId": "<string>" | null,
  "attestation": "self-attestation-not-a-certification",
  "controls": [
    {
      "id": "SOC2-CC6.1",
      "framework": "SOC2" | "GDPR",
      "title": "<string>",
      "requirement": "<one sentence>",
      "status": "satisfied" | "partial" | "not-evidenced",
      "evidence": [
        {
          "selector": { "kind": "<selector kind>", ...descriptor },
          "observedAt": "<ISO-8601 instant>",
          "facts": { ...resolved facts, including "available" }
        }
      ]
    }
  ],
  "totals": {
    "controls": <int>, "satisfied": <int>, "partial": <int>,
    "notEvidenced": <int>, "evidence": <int>, "evidenceUnavailable": <int>
  },
  "chain": {
    "checked": <int>,
    "ok": <boolean>,
    "latestCheckpointHash": "<string>" | null
  },
  "caveats": ["<string>", ...]
}

CANONICALISATION:
1. Serialize JSON with object keys sorted lexicographically (UTF-16 code
   units) at every depth. Arrays keep their order.
2. Omit object properties whose value is undefined. An undefined array entry
   is written as null. Numbers must be finite; booleans and null are literal.
3. Do not include whitespace between tokens.

VERIFICATION (no network, no database):
1. Recompute canonical(payload). Recompute payloadHash =
   lowercaseHex(sha256(UTF-8(canonical))). Compare to the envelope.
2. If signatureAlgorithm is "sha256-unkeyed": signature must equal payloadHash.
   This proves integrity only, never authorship.
3. If signatureAlgorithm is "hmac-sha256": compute
   lowercaseHex(HMAC-SHA256(key, UTF-8(canonical))) and compare in constant
   time. The key is not in the bundle; signingKeyId is
   lowercaseHex(sha256(UTF-8(key))).slice(0, 16), used to select a key.
4. Require schemaVersion "compliance-evidence/v1", controlMapVersion
   "compliance-control-map/v1" (or a newer map the verifier knows), and
   attestation "self-attestation-not-a-certification".
5. Require period.from <= period.to and generatedAt >= period.to.
6. A reader MUST treat the bundle as self-attestation evidence, not as an
   audit opinion or a certification.`
