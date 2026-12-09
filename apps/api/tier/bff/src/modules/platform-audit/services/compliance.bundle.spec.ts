import { describe, expect, it } from 'vitest'

import {
    buildComplianceBundle,
    canonicalJson,
    COMPLIANCE_ATTESTATION_LABEL,
    COMPLIANCE_BUNDLE_SCHEMA_VERSION,
    COMPLIANCE_BUNDLE_FORMAT_DOC,
    CONTROL_MAP_VERSION,
    UNKEYED_SIGNATURE_CAVEAT,
    sha256Hex,
    signComplianceBundle,
    verifyComplianceBundle,
} from '../domain/compliance.bundle'
import {
    PERIOD_FROM_SENTINEL,
    PERIOD_TO_SENTINEL,
    controlsForBundle,
} from '../domain/compliance.controls'

const FROM = '2026-11-01T00:00:00.000Z'
const TO = '2026-11-30T23:59:59.000Z'
const GENERATED_AT = '2026-12-01T09:00:00.000Z'
const KEY = 'test-signing-key-not-a-real-secret'

/** The fixture is typed as the immutable payload; tamper tests need mutable bytes. */
type MutableBundle = {
    payload: {
        schemaVersion: string
        controlMapVersion: string
        generatedAt: string
        period: { from: string; to: string }
        attestation: string
        controls: {
            evidence: { facts: Record<string, unknown> }[]
        }[]
    }
    payloadHash: string
    signature: string
    signatureAlgorithm: string
    signingKeyId: string | null
}

function tamperedCopy(stored: unknown): MutableBundle {
    return structuredClone(stored) as MutableBundle
}

function builtBundle(keyed = true) {
    const control = controlsForBundle()[0]
    if (control === undefined) throw new Error('the control map is empty')
    return buildComplianceBundle({
        generatedAt: GENERATED_AT,
        period: { from: FROM, to: TO },
        organizationId: 'org-1',
        controls: [
            {
                control,
                evidence: [
                    {
                        selector: {
                            kind: 'audit-count',
                            action: 'deployment-*',
                            from: FROM,
                            to: TO,
                        },
                        observedAt: GENERATED_AT,
                        facts: { available: true, count: 3 },
                        available: true,
                    },
                ],
            },
        ],
        chain: {
            checked: 12,
            ok: true,
            latestCheckpointHash: 'checkpoint-hash',
        },
        keyed,
    })
}

function envelope(keyed = true) {
    const built = builtBundle(keyed)
    const signature = signComplianceBundle(built.payload, keyed ? KEY : null)
    return {
        built,
        envelope: {
            payload: built.payload,
            payloadHash: built.payloadHash,
            signature: signature.signature,
            signatureAlgorithm: signature.algorithm,
            signingKeyId: signature.keyId,
        },
    }
}

describe('canonicalJson', () => {
    it('sorts object keys at every depth and keeps arrays in order', () => {
        expect(
            canonicalJson({
                z: 1,
                a: { d: 4, c: [3, 1, 2] },
                m: true,
            })
        ).toBe('{"a":{"c":[3,1,2],"d":4},"m":true,"z":1}')
    })

    it('is stable when the same object is built with a different key order', () => {
        expect(canonicalJson({ b: 2, a: 1 })).toBe(
            canonicalJson({ a: 1, b: 2 })
        )
    })

    it('omits undefined properties but writes an undefined array entry as null', () => {
        expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}')
        expect(canonicalJson([undefined, 1])).toBe('[null,1]')
    })

    it('preserves ISO strings exactly', () => {
        expect(canonicalJson({ at: FROM })).toBe(`{"at":"${FROM}"}`)
    })

    it('refuses a Date object instead of guessing a format', () => {
        expect(() => canonicalJson({ at: new Date(FROM) })).toThrow(TypeError)
    })
})

describe('buildComplianceBundle', () => {
    it('labels every payload as self-attestation and includes the mandatory caveat', () => {
        const built = builtBundle(true)
        expect(built.payload.attestation).toBe(COMPLIANCE_ATTESTATION_LABEL)
        expect(built.payload.schemaVersion).toBe(
            COMPLIANCE_BUNDLE_SCHEMA_VERSION
        )
        expect(built.payload.controlMapVersion).toBe(CONTROL_MAP_VERSION)
        expect(built.caveats[0]).toContain('self-attestation')
    })

    it('adds the unkeyed caveat BEFORE hashing when no key is configured', () => {
        const built = builtBundle(false)
        expect(built.caveats).toContain(UNKEYED_SIGNATURE_CAVEAT)
        expect(built.payload.caveats).toContain(UNKEYED_SIGNATURE_CAVEAT)
        expect(built.payloadHash).toBe(sha256Hex(canonicalJson(built.payload)))
    })

    it('marks a control with unavailable evidence as not-evidenced', () => {
        const control = controlsForBundle()[0]
        if (control === undefined) throw new Error('the control map is empty')
        const built = buildComplianceBundle({
            generatedAt: GENERATED_AT,
            period: { from: FROM, to: TO },
            organizationId: null,
            controls: [
                {
                    control,
                    evidence: [
                        {
                            selector: {
                                kind: 'audit-count',
                                from: FROM,
                                to: TO,
                            },
                            observedAt: GENERATED_AT,
                            facts: { available: false, reason: 'no table' },
                            available: false,
                        },
                    ],
                },
            ],
            chain: { checked: 0, ok: false, latestCheckpointHash: null },
            keyed: true,
        })
        expect(built.payload.controls[0]?.status).toBe('not-evidenced')
        expect(built.summary.controlsNotEvidenced).toBe(1)
        expect(built.summary.evidenceUnavailable).toBe(1)
    })
})

describe('signComplianceBundle', () => {
    it('is deterministic for the same payload and key', () => {
        const built = builtBundle(true)
        const first = signComplianceBundle(built.payload, KEY)
        const second = signComplianceBundle(built.payload, KEY)
        expect(first).toEqual(second)
        expect(first.algorithm).toBe('hmac-sha256')
        expect(first.keyId).toBe(sha256Hex(KEY).slice(0, 16))
        expect(first.keyId).not.toContain(KEY)
    })

    it('uses the payload hash as the signature when no key is present', () => {
        const built = builtBundle(false)
        expect(signComplianceBundle(built.payload, null)).toEqual({
            signature: built.payloadHash,
            algorithm: 'sha256-unkeyed',
            keyId: null,
        })
    })
})

describe('verifyComplianceBundle', () => {
    it('verifies a correctly signed bundle', () => {
        const { envelope: stored } = envelope(true)
        const result = verifyComplianceBundle(stored, {
            key: KEY,
            now: new Date('2026-12-02T00:00:00.000Z'),
        })
        expect(result.ok).toBe(true)
        expect(result.checks.every((check) => check.ok)).toBe(true)
    })

    it('rejects a tampered control fact', () => {
        const { envelope: stored } = envelope(true)
        const tampered = tamperedCopy(stored)
        const fact = tampered.payload.controls[0]?.evidence[0]?.facts
        if (fact === undefined) throw new Error('the fixture has no facts')
        fact.count = 4
        const result = verifyComplianceBundle(tampered, { key: KEY })
        expect(result.ok).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'payload-hash')?.ok
        ).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'signature')?.ok
        ).toBe(false)
    })

    it('rejects a changed signature', () => {
        const { envelope: stored } = envelope(true)
        const result = verifyComplianceBundle(
            { ...stored, signature: 'a'.repeat(64) },
            { key: KEY }
        )
        expect(result.ok).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'signature')?.ok
        ).toBe(false)
    })

    it('rejects a wrong key', () => {
        const { envelope: stored } = envelope(true)
        const result = verifyComplianceBundle(stored, {
            key: 'a-different-key',
        })
        expect(result.ok).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'signing-key-id')?.ok
        ).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'signature')?.ok
        ).toBe(false)
    })

    it('reports the unkeyed algorithm and verifies its hash-only signature', () => {
        const { envelope: stored } = envelope(false)
        const result = verifyComplianceBundle(stored)
        expect(result.ok).toBe(true)
        expect(stored.signatureAlgorithm).toBe('sha256-unkeyed')
        expect(stored.signingKeyId).toBeNull()
        expect(
            result.checks.some((check) => check.id === 'signature' && check.ok)
        ).toBe(true)
    })

    it('rejects a changed schema version and a wrong attestation label', () => {
        const { envelope: stored } = envelope(true)
        const tampered = tamperedCopy(stored)
        tampered.payload.schemaVersion = 'compliance-evidence/v2'
        tampered.payload.attestation = 'certified'
        const result = verifyComplianceBundle(tampered, { key: KEY })
        expect(result.ok).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'schema-version')?.ok
        ).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'attestation')?.ok
        ).toBe(false)
    })

    it('rejects a period that ends before it starts', () => {
        const { envelope: stored } = envelope(true)
        const tampered = tamperedCopy(stored)
        tampered.payload.period = { from: TO, to: FROM }
        const result = verifyComplianceBundle(tampered, { key: KEY })
        expect(result.ok).toBe(false)
        expect(
            result.checks.find((check) => check.id === 'period-order')?.ok
        ).toBe(false)
    })

    it('fails closed on a malformed bundle instead of throwing', () => {
        const result = verifyComplianceBundle({ payload: null })
        expect(result.ok).toBe(false)
        expect(result.checks[0]?.id).toBe('bundle-shape')
    })
})

describe('COMPLIANCE_BUNDLE_FORMAT_DOC', () => {
    it('documents the canonicalisation and the attestation limit', () => {
        expect(COMPLIANCE_BUNDLE_FORMAT_DOC).toContain('compliance-evidence/v1')
        expect(COMPLIANCE_BUNDLE_FORMAT_DOC).toContain(
            'self-attestation-not-a-certification'
        )
        expect(COMPLIANCE_BUNDLE_FORMAT_DOC).toContain(
            'keys sorted lexicographically'
        )
        expect(COMPLIANCE_BUNDLE_FORMAT_DOC).toContain(
            'signature must equal payloadHash'
        )
    })
})

describe('selector sentinels', () => {
    it('the fixture selectors are the documented sentinels', () => {
        const selector = controlsForBundle()[0]?.evidence[0]
        expect(selector).toMatchObject({
            from: PERIOD_FROM_SENTINEL,
            to: PERIOD_TO_SENTINEL,
        })
    })
})
