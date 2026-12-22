import { describe, expect, it } from 'vitest'

import {
    POLICY_BUNDLE_PURPOSE,
    canonicalJson,
    canonicalPolicyBundle,
    explainPolicyBundle,
    policyBundleDigest,
    signPolicyBundle,
    verifyPolicyBundle,
    type PolicyBundlePolicy,
} from './policy-bundle'

const SECRET = 'policy-bundle-test-secret'

const policy = (
    id: string,
    overrides: Partial<PolicyBundlePolicy> = {}
): PolicyBundlePolicy => ({
    id,
    mode: 'enforce',
    effect: 'deny',
    priority: 100,
    match: { permission: 'deployment:create' },
    condition: { environmentKind: { _eq: 'production' } },
    requirements: { reason: 'blocked by policy' },
    limit: null,
    enabled: true,
    ...overrides,
})

const input = (
    overrides: Partial<{
        issuedAt: string
        policies: readonly PolicyBundlePolicy[]
    }> = {}
) => ({
    version: 1 as const,
    issuedAt: '2026-12-22T00:00:00.000Z',
    policies: [
        policy('b-policy', {
            effect: 'require',
            requirements: {
                requirements: [
                    { kind: 'step-up', maxAgeSec: 300, methods: ['passkey'] },
                ],
            },
        }),
        policy('a-policy'),
    ],
    ...overrides,
})

describe('canonical policy bundle', () => {
    it('serializes JSON deterministically with sorted keys and stable arrays', () => {
        expect(
            canonicalJson({ b: 1, a: { d: [3, { z: true, y: null }], c: 2 } })
        ).toBe('{"a":{"c":2,"d":[3,{"y":null,"z":true}]},"b":1}')
        expect(canonicalJson({ b: undefined, a: 1 })).toBe('{"a":1}')
        expect(() => canonicalJson({ a: Number.NaN })).toThrow()
    })

    it('canonicalizes policy order and validates policy shape', () => {
        const forward = canonicalPolicyBundle(input())
        const reversed = canonicalPolicyBundle(
            input({ policies: [...input().policies].reverse() })
        )
        expect(forward).toEqual(reversed)
        expect(forward.policies.map((entry) => entry.id)).toEqual([
            'a-policy',
            'b-policy',
        ])
        expect(() =>
            canonicalPolicyBundle(
                input({
                    policies: [
                        {
                            ...policy('a'),
                            priority: -5,
                        },
                    ],
                })
            )
        ).toThrow()
        expect(() =>
            canonicalPolicyBundle(
                input({
                    issuedAt: 'not-a-date',
                })
            )
        ).toThrow()
        expect(() =>
            canonicalPolicyBundle(
                input({
                    policies: [policy('a'), policy('a')],
                })
            )
        ).toThrow()
    })

    it('produces a deterministic sha256 digest and purpose-bound HMAC signature', () => {
        const first = signPolicyBundle(input(), SECRET)
        const second = signPolicyBundle(
            input({ policies: [...input().policies].reverse() }),
            SECRET
        )

        expect(first.digest).toMatch(/^[a-f0-9]{64}$/)
        expect(first.signature).toMatch(/^[a-f0-9]{64}$/)
        expect(second).toEqual(first)
        expect(POLICY_BUNDLE_PURPOSE).toBe('deployer:authz-policy-bundle:v1')

        const otherSecret = signPolicyBundle(input(), 'other-secret')
        expect(otherSecret.digest).toBe(first.digest)
        expect(otherSecret.signature).not.toBe(first.signature)

        const otherTime = signPolicyBundle(
            input({ issuedAt: '2026-12-22T00:00:01.000Z' }),
            SECRET
        )
        expect(otherTime.digest).not.toBe(first.digest)
        expect(otherTime.signature).not.toBe(first.signature)

        expect(() => signPolicyBundle(input(), '')).toThrow()
    })

    it('verifies a valid bundle and rejects tampered policies, digests and signatures', () => {
        const signed = signPolicyBundle(input(), SECRET)
        const verified = verifyPolicyBundle(signed, SECRET)
        expect(verified.ok).toBe(true)
        if (verified.ok) {
            expect(verified.digest).toBe(signed.digest)
            expect(verified.payload.policies).toHaveLength(2)
        }

        const tamperedPolicy = verifyPolicyBundle(
            {
                ...signed,
                policies: signed.policies.map((entry) =>
                    entry.id === 'a-policy'
                        ? { ...entry, mode: 'shadow' as const }
                        : entry
                ),
            },
            SECRET
        )
        expect(tamperedPolicy).toMatchObject({
            ok: false,
            reason: 'digest_mismatch',
        })

        const payload = canonicalPolicyBundle(input())
        const forgedDigest = policyBundleDigest(payload)
        const tamperedSignature = verifyPolicyBundle(
            {
                ...signed,
                digest: forgedDigest,
                signature: 'f'.repeat(64),
            },
            SECRET
        )
        expect(tamperedSignature).toMatchObject({
            ok: false,
            reason: 'signature_mismatch',
        })

        expect(verifyPolicyBundle(signed, 'wrong-secret')).toMatchObject({
            ok: false,
            reason: 'signature_mismatch',
        })
        expect(verifyPolicyBundle(signed, '')).toMatchObject({
            ok: false,
            reason: 'signing_secret_missing',
        })
        expect(
            verifyPolicyBundle({ ...signed, version: 2 }, SECRET)
        ).toMatchObject({ ok: false, reason: 'malformed' })
        expect(verifyPolicyBundle(null, SECRET)).toMatchObject({
            ok: false,
            reason: 'malformed',
        })
    })

    it('explains a signed bundle for an operator', () => {
        const signed = signPolicyBundle(input(), SECRET)
        expect(explainPolicyBundle(signed)).toEqual({
            version: 1,
            issuedAt: '2026-12-22T00:00:00.000Z',
            digest: signed.digest,
            policyCount: 2,
            signaturePresent: true,
            policies: [
                {
                    id: 'a-policy',
                    mode: 'enforce',
                    effect: 'deny',
                    priority: 100,
                    enabled: true,
                },
                {
                    id: 'b-policy',
                    mode: 'enforce',
                    effect: 'require',
                    priority: 100,
                    enabled: true,
                },
            ],
        })
    })
})
