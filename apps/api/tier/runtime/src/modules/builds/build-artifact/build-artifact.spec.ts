import { describe, expect, it } from 'vitest'

import {
    BUILD_PROVENANCE_PREDICATE_TYPE,
    buildProvenanceRecordOf,
    buildProvenanceStatement,
    buildSbomRecordOf,
    buildSignatureRecordOf,
    inTotoSubjectDigest,
    provenanceDocumentSha256,
    provenanceManualCommand,
    sbomManualCommand,
} from '../build-provenance'

import {
    buildArtifactDigestDecision,
    missingBuildDigestReason,
} from './build-artifact'

const IMAGE = 'deployer/web:dep-1-dockerfile'
const DIGEST =
    'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

describe('artifact digest decision', () => {
    it('records a digest when one was read back', () => {
        const decision = buildArtifactDigestDecision({
            image: IMAGE,
            digest: DIGEST,
            requireDigest: true,
        })
        expect(decision).toMatchObject({
            digestState: 'recorded',
            digestFailureReason: null,
            refusal: null,
        })
    })

    it('is a typed finalize failure when a BUILD produced no digest (never a rebuild)', () => {
        const decision = buildArtifactDigestDecision({
            image: IMAGE,
            digest: null,
            requireDigest: true,
        })
        expect(decision.digestState).toBe('missing')
        expect(decision.digestFailureReason).toBe(
            missingBuildDigestReason(IMAGE)
        )
        expect(decision.refusal).not.toBeNull()
        expect(decision.refusal?.reason).toMatch(/NOT rebuilt/)
        expect(decision.refusal?.reason).toMatch(/docker image inspect/)
    })

    it('records a prebuilt/reused image reference as missing WITHOUT failing a build that did not run', () => {
        const decision = buildArtifactDigestDecision({
            image: 'ghcr.io/acme/web:1',
            digest: null,
            requireDigest: false,
        })
        expect(decision.digestState).toBe('missing')
        expect(decision.digestFailureReason).toMatch(/does not identify/)
        expect(decision.refusal).toBeNull()
    })
})

describe('build provenance statement', () => {
    const input = {
        image: IMAGE,
        digest: DIGEST,
        builder: 'nixpacks',
        executionMode: 'local' as const,
        runnerName: null,
        sourceRef: 'abc123',
        buildArgKeys: ['NODE_ENV', 'API_URL'],
        deploymentId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        startedAt: '2026-12-13T10:00:00.000Z',
        completedAt: '2026-12-13T10:01:00.000Z',
    }

    it('names the image and digest, the builder, the ref and the build-arg KEYS only', () => {
        const statement = buildProvenanceStatement(input)
        expect(statement?._type).toBe('https://in-toto.io/Statement/v1')
        expect(statement?.predicateType).toBe(BUILD_PROVENANCE_PREDICATE_TYPE)
        expect(statement?.subject).toEqual([
            {
                name: IMAGE,
                digest: { sha256: DIGEST.slice('sha256:'.length) },
            },
        ])
        const predicate = statement?.predicate as {
            builder: { id: string }
            invocation: { sourceRef: string; buildArgs: string[] }
        }
        expect(predicate.builder.id).toBe('nixpacks')
        expect(predicate.invocation.sourceRef).toBe('abc123')
        expect(predicate.invocation.buildArgs).toEqual(['NODE_ENV', 'API_URL'])
        // KEYS only: no value is ever part of the document.
        expect(JSON.stringify(statement)).not.toContain('production')
    })

    it('is deterministic: the same build produces the same document hash', () => {
        const first = buildProvenanceStatement(input)
        const second = buildProvenanceStatement(input)
        expect(first).not.toBeNull()
        expect(second).not.toBeNull()
        expect(provenanceDocumentSha256(first ?? {})).toBe(
            provenanceDocumentSha256(second ?? {})
        )
        expect(provenanceDocumentSha256(first ?? {})).toMatch(/^[0-9a-f]{64}$/)
    })

    it('refuses to invent a subject for a value that is not a digest', () => {
        expect(inTotoSubjectDigest(IMAGE)).toBeNull()
        expect(
            buildProvenanceStatement({ ...input, digest: 'latest' })
        ).toBeNull()
    })

    it('carries the exact manual commands a missing document needs', () => {
        expect(provenanceManualCommand(IMAGE)).toContain('cosign attest')
        expect(provenanceManualCommand(IMAGE)).toContain(IMAGE)
        expect(sbomManualCommand(IMAGE)).toBe(`syft ${IMAGE} -o spdx-json`)
    })
})

describe('sbom record mapping', () => {
    const syftEvidence = {
        status: 'generated',
        format: 'spdx-json',
        digest: 'a'.repeat(64),
        generator: 'syft',
        packageCount: 42,
        reason: null,
    }

    it('is typed sbom_unavailable (with manual command) when no evidence was produced', () => {
        const record = buildSbomRecordOf(null, IMAGE)
        expect(record).toMatchObject({
            status: 'unavailable',
            generator: null,
            packageCount: null,
            documentSha256: null,
            document: null,
            manualCommand: `syft ${IMAGE} -o spdx-json`,
        })
        expect(record.reason).toMatch(/No image supply-chain evidence/)
    })

    it('never records the image-inspect fallback as a generated SBOM', () => {
        const fallback = {
            ...syftEvidence,
            generator: 'image-inspect',
            packageCount: 0,
            reason: 'syft is not installed',
        }
        const record = buildSbomRecordOf(fallback, IMAGE, { fake: true })
        expect(record.status).toBe('unavailable')
        expect(record.document).toBeNull()
        expect(record.reason).toBe('syft is not installed')
        expect(record.manualCommand).toBe(`syft ${IMAGE} -o spdx-json`)
    })

    it('is unavailable when syft claimed generated but no document arrived to store', () => {
        const record = buildSbomRecordOf(syftEvidence, IMAGE, null)
        expect(record.status).toBe('unavailable')
        expect(record.documentSha256).toBeNull()
        expect(record.manualCommand).toBe(`syft ${IMAGE} -o spdx-json`)
    })

    it('stores a real syft document as generated', () => {
        const document = { spdxVersion: 'SPDX-2.3', packages: [{}] }
        const record = buildSbomRecordOf(syftEvidence, IMAGE, document)
        expect(record).toMatchObject({
            status: 'generated',
            generator: 'syft',
            packageCount: 42,
            documentSha256: 'a'.repeat(64),
            manualCommand: null,
            document,
        })
    })

    it('keeps an explicitly skipped SBOM skipped, without inventing a command', () => {
        const record = buildSbomRecordOf(
            {
                ...syftEvidence,
                status: 'skipped',
                reason: 'SBOM generation is off',
            },
            IMAGE
        )
        expect(record).toMatchObject({
            status: 'skipped',
            document: null,
            manualCommand: null,
        })
    })

    it('maps a failed generator to unavailable, preserving its reason', () => {
        const record = buildSbomRecordOf(
            { ...syftEvidence, status: 'failed', reason: 'syft exited 1' },
            IMAGE,
            { packages: [] }
        )
        expect(record.status).toBe('unavailable')
        expect(record.reason).toBe('syft exited 1')
        expect(record.document).toBeNull()
    })
})

describe('provenance record mapping', () => {
    const base = {
        image: IMAGE,
        builder: 'dockerfile',
        executionMode: 'local' as const,
        runnerName: null,
        sourceRef: 'abc123',
        buildArgKeys: ['NODE_ENV'],
        deploymentId: '11111111-1111-4111-8111-111111111111',
        serviceId: '22222222-2222-4222-8222-222222222222',
        startedAt: '2026-12-13T10:00:00.000Z',
        completedAt: '2026-12-13T10:01:00.000Z',
    }

    it('is a typed missing failure when the digest is absent (never fabricated)', () => {
        const record = buildProvenanceRecordOf({ ...base, digest: null })
        expect(record).toMatchObject({
            status: 'missing',
            predicateType: null,
            documentSha256: null,
            document: null,
        })
        expect(record.reason).toMatch(/NOT rebuilt/)
        expect(record.manualCommand).toContain('cosign attest')
        expect(record.manualCommand).toContain(IMAGE)
    })

    it('is missing when the digest cannot be an in-toto subject', () => {
        const record = buildProvenanceRecordOf({ ...base, digest: 'latest' })
        expect(record.status).toBe('missing')
        expect(record.document).toBeNull()
        expect(record.reason).toMatch(/cannot be expressed/)
    })

    it('attests only the digest it was given, with build-arg keys only', () => {
        const record = buildProvenanceRecordOf({ ...base, digest: DIGEST })
        expect(record.status).toBe('attested')
        expect(record.predicateType).toBe(BUILD_PROVENANCE_PREDICATE_TYPE)
        expect(record.documentSha256).toMatch(/^[0-9a-f]{64}$/)
        expect(record.document?.subject).toEqual([
            { name: IMAGE, digest: { sha256: DIGEST.slice('sha256:'.length) } },
        ])
        expect(JSON.stringify(record.document)).not.toContain('production')
    })

    it('maps signature evidence honestly (no evidence is skipped, not verified)', () => {
        expect(buildSignatureRecordOf(null)).toEqual({
            status: 'skipped',
            detail: null,
        })
        expect(
            buildSignatureRecordOf({
                status: 'unavailable',
                detail: 'cosign absent',
            })
        ).toEqual({ status: 'unavailable', detail: 'cosign absent' })
        expect(
            buildSignatureRecordOf({ status: 'verified', detail: null }).status
        ).toBe('verified')
        expect(
            buildSignatureRecordOf({ status: 'something-else', detail: 'x' })
                .status
        ).toBe('skipped')
    })
})
