import { createHash } from 'node:crypto'

import type { BuildLogLine } from '@deployer/runtime-contracts/modules/builds'

import { missingBuildDigestReason } from './build-artifact/build-artifact'

import type { BuildArtifactInsert } from './attempt-ledger/attempt-ledger'

/**
 * C05 — build provenance.
 *
 * ── BUILDX FIRST, IN-TOTO OTHERWISE ───────────────────────────────────────
 * When a build actually produced a buildx attestation (a `buildx build`
 * provenance manifest), that is the provenance. The platform's builders run
 * through the Docker Engine API (not buildx), so they produce none; instead of
 * inventing one, the executor writes an HONEST UNSIGNED in-toto statement
 * naming the image + digest, the builder id, the source ref and the build-arg
 * KEYS (never values), and records `attested` only because that document
 * exists. Signing is a separate act (cosign), so the statement says nothing it
 * cannot prove.
 */

export const BUILD_PROVENANCE_PREDICATE_TYPE =
    'https://deployer.dev/provenance/v1'

export const BUILD_PROVENANCE_BUILD_TYPE = 'https://deployer.dev/build/v1'

export type BuildProvenanceInput = {
    readonly image: string
    readonly digest: string
    readonly builder: string
    readonly executionMode: 'local' | 'remote'
    readonly runnerName: string | null
    readonly sourceRef: string | null
    readonly buildArgKeys: readonly string[]
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly startedAt: string | null
    readonly completedAt: string
}

/** `sha256:…` → `{ sha256: '…' }`; anything else is not a digest we can attest. */
export function inTotoSubjectDigest(
    digest: string
): Record<string, string> | null {
    const separator = digest.indexOf(':')
    if (separator === -1) return null
    const algorithm = digest.slice(0, separator).trim().toLowerCase()
    const value = digest.slice(separator + 1).trim()
    if (!/^[a-z0-9]+$/.test(algorithm) || !/^[0-9a-f]{32,}$/i.test(value)) {
        return null
    }
    return { [algorithm]: value }
}

export function buildProvenanceStatement(
    input: BuildProvenanceInput
): Record<string, unknown> | null {
    const subjectDigest = inTotoSubjectDigest(input.digest)
    if (subjectDigest === null) return null
    return {
        _type: 'https://in-toto.io/Statement/v1',
        subject: [{ name: input.image, digest: subjectDigest }],
        predicateType: BUILD_PROVENANCE_PREDICATE_TYPE,
        predicate: {
            builder: {
                id: input.builder,
                executionMode: input.executionMode,
                runner: input.runnerName,
            },
            buildType: BUILD_PROVENANCE_BUILD_TYPE,
            invocation: {
                sourceRef: input.sourceRef,
                // KEYS only: a build arg VALUE is visible in image history and
                // must never be copied into an evidence document.
                buildArgs: [...input.buildArgKeys],
            },
            metadata: {
                deploymentId: input.deploymentId,
                serviceId: input.serviceId,
                startedAt: input.startedAt,
                completedAt: input.completedAt,
            },
        },
    }
}

/** SHA-256 of the canonical JSON text (`JSON.stringify` order is insertion order). */
export function provenanceDocumentSha256(
    document: Record<string, unknown>
): string {
    return createHash('sha256')
        .update(JSON.stringify(document), 'utf8')
        .digest('hex')
}

/** The command an operator runs to attest an image this node could not. */
export function provenanceManualCommand(image: string): string {
    return `cosign attest --predicate provenance.json --type ${BUILD_PROVENANCE_PREDICATE_TYPE} ${image}`
}

/** The command an operator runs to produce the missing SBOM for an image. */
export function sbomManualCommand(image: string): string {
    return `syft ${image} -o spdx-json`
}

// ─── Artifact evidence records ───────────────────────────────────────────────
//
// The ONE mapping from builder evidence to the ledger's sbom/provenance/
// signature columns. It is deliberately strict about what "generated" means:
// a real generator document (`syft`), present at write time. The supply
// chain's `image-inspect` fallback names the image, not its packages, and a
// `generated` status whose document was lost has nothing to store — both are
// the typed `unavailable` + manual command, never an invented inventory.

export type BuildSbomEvidence = {
    readonly status: string
    readonly format: string
    readonly digest: string | null
    readonly generator: string
    readonly packageCount: number
    readonly reason: string | null
} | null

export function buildSbomRecordOf(
    evidence: BuildSbomEvidence,
    image: string,
    document: Record<string, unknown> | null = null
): BuildArtifactInsert['sbom'] {
    if (evidence === null) {
        return unavailableSbom(
            image,
            null,
            'No image supply-chain evidence was produced for this image'
        )
    }
    if (evidence.status === 'skipped') {
        return {
            status: 'skipped',
            format: evidence.format,
            generator: null,
            packageCount: null,
            documentSha256: null,
            reason: evidence.reason ?? 'SBOM generation is off for this build',
            manualCommand: null,
            document: null,
        }
    }
    // Only a real generator document (`syft`) that is present to store is
    // `generated`. The supply chain's `image-inspect` fallback (syft absent
    // or failed) names the image, not its packages, and a `generated` claim
    // whose document was lost has nothing to persist — both are the typed
    // `unavailable` below, with the generator's own reason preserved.
    if (
        evidence.status === 'generated' &&
        evidence.generator !== 'image-inspect' &&
        document !== null
    ) {
        return {
            status: 'generated',
            format: evidence.format,
            generator: evidence.generator,
            packageCount: evidence.packageCount,
            documentSha256: evidence.digest,
            reason: evidence.reason,
            manualCommand: null,
            document,
        }
    }
    return unavailableSbom(image, evidence, null)
}

function unavailableSbom(
    image: string,
    evidence: Exclude<BuildSbomEvidence, null> | null,
    defaultReason: string | null
): BuildArtifactInsert['sbom'] {
    return {
        status: 'unavailable',
        format: evidence?.format ?? null,
        generator: null,
        packageCount: null,
        documentSha256: null,
        reason:
            evidence?.reason ??
            defaultReason ??
            'the SBOM generator did not produce a package inventory',
        manualCommand: sbomManualCommand(image),
        document: null,
    }
}

export type BuildProvenanceRecordInput = {
    readonly image: string
    readonly digest: string | null
    readonly builder: string
    readonly executionMode: 'local' | 'remote'
    readonly runnerName: string | null
    readonly sourceRef: string | null
    readonly buildArgKeys: readonly string[]
    readonly deploymentId: string | null
    readonly serviceId: string | null
    readonly startedAt: string | null
    readonly completedAt: string
}

/**
 * Provenance tied to the digest: no digest (or one that cannot be an in-toto
 * subject) is `missing` with the manual command — a statement is never
 * invented for bytes we cannot name.
 */
export function buildProvenanceRecordOf(
    input: BuildProvenanceRecordInput
): BuildArtifactInsert['provenance'] {
    if (input.digest === null || input.digest.trim() === '') {
        return {
            status: 'missing',
            predicateType: null,
            documentSha256: null,
            builder: input.builder,
            reason: missingBuildDigestReason(input.image),
            manualCommand: provenanceManualCommand(input.image),
            document: null,
        }
    }
    const statement = buildProvenanceStatement({
        ...input,
        digest: input.digest,
    })
    if (statement === null) {
        return {
            status: 'missing',
            predicateType: null,
            documentSha256: null,
            builder: input.builder,
            reason: `The produced digest '${input.digest}' cannot be expressed as an in-toto subject`,
            manualCommand: provenanceManualCommand(input.image),
            document: null,
        }
    }
    return {
        status: 'attested',
        predicateType: BUILD_PROVENANCE_PREDICATE_TYPE,
        documentSha256: provenanceDocumentSha256(statement),
        builder: input.builder,
        reason: null,
        manualCommand: null,
        document: statement,
    }
}

export type BuildSignatureEvidence = {
    readonly status: string
    readonly detail: string | null
} | null

export function buildSignatureRecordOf(
    evidence: BuildSignatureEvidence
): BuildArtifactInsert['signature'] {
    if (evidence === null) return { status: 'skipped', detail: null }
    const status =
        evidence.status === 'verified'
            ? 'verified'
            : evidence.status === 'failed'
              ? 'failed'
              : evidence.status === 'unavailable'
                ? 'unavailable'
                : 'skipped'
    return { status, detail: evidence.detail }
}

/**
 * A persisted chunk's line, re-typed for the SSE contract (which carries the
 * attempt id on every event).
 */
export function buildLogLineOf(
    attemptId: string,
    line: {
        readonly seq: number
        readonly at: string
        readonly stream: string
        readonly text: string
        readonly redactions: number
    }
): BuildLogLine {
    return {
        attemptId,
        seq: line.seq,
        at: line.at,
        stream:
            line.stream === 'stderr'
                ? 'stderr'
                : line.stream === 'stage'
                  ? 'stage'
                  : 'stdout',
        text: line.text,
        redactions: line.redactions,
    }
}
