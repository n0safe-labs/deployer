import { sha256Hex } from '@deployer/shared-utils/hash-node'

import type {
    SupplyChainEvidence,
    SupplyChainPolicy,
} from '@deployer/contracts-entities'

/**
 * Supply-chain evidence for a built image (C10).
 *
 * The builder asks two questions after the image exists and before a runner starts it:
 *   1. is there an SBOM, and is it persisted with the image?
 *   2. does cosign verify a signature (and, when present, an SBOM attestation)?
 *
 * The pure half lives here so the decision and the exact CLI arguments are testable. The
 * runtime owns executing the tools and persisting the document; a missing tool is a
 * status, never a silent success.
 */

export const DEFAULT_SUPPLY_CHAIN_POLICY: SupplyChainPolicy = {
    enabled: true,
    sbom: 'optional',
    cosign: 'warn',
    identities: [],
    issuers: [],
}

/** A minimal SPDX document from what the engine knows: honest about having no package inventory. */
export function buildImageSpdxDocument(input: {
    readonly image: string
    readonly digest: string
    readonly created: string
    readonly labels: Readonly<Record<string, string>>
}): Record<string, unknown> {
    const name = input.image.replace(/[@:]/g, '-')
    const namespaceDigest = input.digest.replace(/^sha256:/, '')
    return {
        spdxVersion: 'SPDX-2.3',
        dataLicense: 'CC0-1.0',
        SPDXID: 'SPDXRef-DOCUMENT',
        name: `sbom-${name}`,
        documentNamespace: `https://deployer.local/spdx/${namespaceDigest}`,
        creationInfo: {
            created: input.created,
            creators: ['Tool: deployer-image-inspect'],
        },
        packages: [
            {
                SPDXID: 'SPDXRef-Package-Image',
                name: input.image,
                versionInfo: input.digest,
                downloadLocation: 'NOASSERTION',
                filesAnalyzed: false,
                licenseConcluded: 'NOASSERTION',
                licenseDeclared: 'NOASSERTION',
                copyrightText: 'NOASSERTION',
                externalRefs: [
                    {
                        referenceCategory: 'PACKAGE-MANAGER',
                        referenceType: 'purl',
                        referenceLocator: `pkg:docker/${input.image}@${input.digest}`,
                    },
                ],
                ...(Object.keys(input.labels).length === 0
                    ? {}
                    : {
                          comment: `image labels: ${JSON.stringify(input.labels)}`,
                      }),
            },
        ],
        relationships: [
            {
                spdxElementId: 'SPDXRef-DOCUMENT',
                relationshipType: 'DESCRIBES',
                relatedSpdxElement: 'SPDXRef-Package-Image',
            },
        ],
    }
}

export function sbomDigest(document: unknown): string {
    return sha256Hex(JSON.stringify(document))
}

export function syftArgs(image: string): string[] {
    return [image, '-o', 'spdx-json', '--quiet']
}

export function cosignVerifyArgs(
    image: string,
    policy: SupplyChainPolicy,
    localImage = false
): string[] {
    return [
        'verify',
        ...(localImage ? ['--local-image'] : []),
        image,
        '--output',
        'json',
        ...policy.identities.flatMap((identity) => [
            '--certificate-identity',
            identity,
        ]),
        ...policy.issuers.flatMap((issuer) => [
            '--certificate-oidc-issuer',
            issuer,
        ]),
    ]
}

export function cosignVerifyAttestationArgs(
    image: string,
    policy: SupplyChainPolicy,
    localImage = false
): string[] {
    return [
        'verify-attestation',
        '--type',
        'spdxjson',
        ...(localImage ? ['--local-image'] : []),
        image,
        '--output',
        'json',
        ...policy.identities.flatMap((identity) => [
            '--certificate-identity',
            identity,
        ]),
        ...policy.issuers.flatMap((issuer) => [
            '--certificate-oidc-issuer',
            issuer,
        ]),
    ]
}

export type CosignOutput = {
    readonly ok: boolean
    readonly entries: number
    readonly detail: string | null
}

/** cosign prints a JSON array of payloads; anything else is reported as unreadable, not trusted. */
export function parseCosignOutput(stdout: string): CosignOutput {
    const trimmed = stdout.trim()
    if (trimmed === '') {
        return { ok: false, entries: 0, detail: 'cosign returned no output' }
    }
    try {
        const parsed: unknown = JSON.parse(trimmed)
        const entries = Array.isArray(parsed) ? parsed.length : 1
        return entries === 0
            ? {
                  ok: false,
                  entries: 0,
                  detail: 'cosign returned an empty verification list',
              }
            : { ok: true, entries, detail: null }
    } catch {
        return {
            ok: false,
            entries: 0,
            detail: 'cosign output was not JSON',
        }
    }
}

/** Package count of a syft/SPDX document, or 1 for the image-only fallback. */
export function packageCountOf(document: unknown): number {
    if (
        typeof document === 'object' &&
        document !== null &&
        Array.isArray((document as { packages?: unknown }).packages)
    ) {
        return (document as { packages: unknown[] }).packages.length
    }
    return 1
}

export type SupplyChainRefusal = {
    readonly reason: string
}

/**
 * The policy decision, applied after evidence exists. Returns the refusal reason or null;
 * the caller turns it into its own domain error.
 */
export function supplyChainRefusal(
    policy: SupplyChainPolicy,
    evidence: Pick<SupplyChainEvidence, 'sbom' | 'cosign'>
): string | null {
    if (!policy.enabled) return null
    if (policy.sbom === 'required' && evidence.sbom.status !== 'generated') {
        return `The supply-chain policy requires an SBOM, but none was generated: ${evidence.sbom.reason ?? 'unknown reason'}`
    }
    if (policy.cosign === 'required' && evidence.cosign.status !== 'verified') {
        const detail = evidence.cosign.detail ?? 'no detail'
        const missingBinary =
            evidence.cosign.status === 'unavailable' ||
            /not installed|ENOENT|absent/i.test(detail)
        return (
            `The supply-chain policy requires a verified cosign signature, but verification was ${evidence.cosign.status}: ${detail}. ` +
            (missingBinary
                ? 'Missing dependency: cosign is not installed on the builder node. Manual path: install cosign (https://github.com/sigstore/cosign), sign and attest the image (cosign sign / cosign attest), and retry; or explicitly set builderConfig.supplyChain.cosign to "warn" (pass with a warning) or "off" to opt out.'
                : 'Manual path: fix the signature/attestation (cosign sign / cosign attest) for the configured identities/issuers and retry; or explicitly set builderConfig.supplyChain.cosign to "warn" or "off".')
        )
    }
    return null
}
