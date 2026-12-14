import { describe, expect, it } from 'vitest'

import type { SupplyChainPolicy } from '@deployer/contracts-entities'

import {
    buildImageSpdxDocument,
    cosignVerifyArgs,
    cosignVerifyAttestationArgs,
    packageCountOf,
    parseCosignOutput,
    sbomDigest,
    supplyChainRefusal,
    syftArgs,
} from './supply-chain'

const policy: SupplyChainPolicy = {
    enabled: true,
    sbom: 'optional',
    cosign: 'warn',
    identities: [],
    issuers: [],
}

const evidence = {
    sbom: {
        status: 'generated' as const,
        format: 'spdx-json',
        digest: 'abc',
        path: '/tmp/a.spdx.json',
        generator: 'syft',
        packageCount: 12,
        reason: null,
    },
    cosign: {
        status: 'verified' as const,
        signature: 'verified' as const,
        attestation: 'verified' as const,
        detail: null,
        checkedAt: '2026-12-09T10:00:00.000Z',
    },
}

describe('supply-chain policy', () => {
    it('requires a generated SBOM when the policy says required', () => {
        expect(
            supplyChainRefusal(
                { ...policy, sbom: 'required' },
                {
                    sbom: {
                        ...evidence.sbom,
                        status: 'failed',
                        reason: 'syft missing',
                    },
                    cosign: evidence.cosign,
                }
            )
        ).toMatch(/requires an SBOM/)
    })

    it('requires verified cosign evidence when the policy says required', () => {
        expect(
            supplyChainRefusal(
                { ...policy, cosign: 'required' },
                {
                    sbom: evidence.sbom,
                    cosign: {
                        ...evidence.cosign,
                        status: 'unavailable',
                        detail: 'cosign is not installed',
                    },
                }
            )
        ).toMatch(/requires a verified cosign signature/)
    })

    it('does not refuse a warn policy', () => {
        expect(
            supplyChainRefusal(policy, {
                sbom: evidence.sbom,
                cosign: { ...evidence.cosign, status: 'failed' },
            })
        ).toBeNull()
    })
})

describe('SPDX fallback', () => {
    it('describes the image even when no package inventory exists', () => {
        const document = buildImageSpdxDocument({
            image: 'deployer/svc:dep-1',
            digest: `sha256:${'a'.repeat(64)}`,
            created: '2026-12-09T10:00:00.000Z',
            labels: { 'deployer.service_id': 'svc-1' },
        })
        expect(document.spdxVersion).toBe('SPDX-2.3')
        expect(packageCountOf(document)).toBe(1)
        expect(sbomDigest(document)).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(document)).toContain(
            'pkg:docker/deployer/svc:dep-1'
        )
    })
})

describe('CLI arguments', () => {
    it('asks syft for SPDX JSON', () => {
        expect(syftArgs('deployer/svc:dep-1')).toEqual([
            'deployer/svc:dep-1',
            '-o',
            'spdx-json',
            '--quiet',
        ])
    })

    it('passes the identity and issuer constraints to both cosign checks', () => {
        const constrained = {
            ...policy,
            identities: [
                'https://github.com/acme/.github/workflows/build.yml@refs/heads/main',
            ],
            issuers: ['https://token.actions.githubusercontent.com'],
        }
        expect(cosignVerifyArgs('img@sha256:abc', constrained)).toEqual([
            'verify',
            'img@sha256:abc',
            '--output',
            'json',
            '--certificate-identity',
            'https://github.com/acme/.github/workflows/build.yml@refs/heads/main',
            '--certificate-oidc-issuer',
            'https://token.actions.githubusercontent.com',
        ])
        expect(
            cosignVerifyAttestationArgs('img@sha256:abc', constrained)
        ).toEqual([
            'verify-attestation',
            '--type',
            'spdxjson',
            'img@sha256:abc',
            '--output',
            'json',
            '--certificate-identity',
            'https://github.com/acme/.github/workflows/build.yml@refs/heads/main',
            '--certificate-oidc-issuer',
            'https://token.actions.githubusercontent.com',
        ])
    })

    it('treats an empty or unreadable cosign payload as unverified', () => {
        expect(parseCosignOutput('')).toMatchObject({ ok: false })
        expect(parseCosignOutput('not json')).toMatchObject({ ok: false })
        expect(parseCosignOutput('[]')).toMatchObject({ ok: false })
        expect(parseCosignOutput('[{"payload":1}]')).toMatchObject({
            ok: true,
            entries: 1,
        })
    })
})
