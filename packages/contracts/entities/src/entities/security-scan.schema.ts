import z from 'zod/v4'

/**
 * FEAT-067: the severities an image-scan gate can reason about.
 *
 * The scanner parsers currently emit the first four; `negligible` and `unknown`
 * are accepted so a policy can name them without rejecting a stored row, and so
 * a future scanner adapter can report them without a schema migration.
 */
export const securityScanSeveritySchema = z.enum([
    'critical',
    'high',
    'medium',
    'low',
    'negligible',
    'unknown',
])
export type SecurityScanSeverity = z.output<typeof securityScanSeveritySchema>

/** How many findings each severity contributed. Every severity is present so a count is never guessed. */
export const securityScanSeverityCountsSchema = z.object({
    critical: z.number().int().nonnegative(),
    high: z.number().int().nonnegative(),
    medium: z.number().int().nonnegative(),
    low: z.number().int().nonnegative(),
    negligible: z.number().int().nonnegative(),
    unknown: z.number().int().nonnegative(),
})
export type SecurityScanSeverityCounts = z.output<
    typeof securityScanSeverityCountsSchema
>

export const securityScanStatusSchema = z.enum([
    'blocked',
    'warning',
    'passed',
    'disabled',
])
export type SecurityScanStatus = z.output<typeof securityScanStatusSchema>

/**
 * The service-level policy stored in `builderConfig.securityScan`.
 *
 * Every member has a default so a row written before the field existed, or a
 * partial row written by a hand edit, still parses: scan disabled, block at
 * `high`, and treat an unusable scanner as a failure.
 */
export const securityScanPolicySchema = z
    .object({
        enabled: z.boolean().default(false),
        severityThreshold: securityScanSeveritySchema.default('high'),
        failOnScannerError: z.boolean().default(true),
    })
    .strict()
export type SecurityScanPolicy = z.output<typeof securityScanPolicySchema>

/**
 * What one release recorded about its image scan. Counts and scanner names only:
 * a vulnerability description and a secret value never reach this record.
 */
export const securityScanMetadataSchema = z.object({
    status: securityScanStatusSchema,
    /** When the scan that decided this verdict ran; null when no scan ran. */
    scannedAt: z.string().nullable(),
    threshold: securityScanSeveritySchema,
    counts: securityScanSeverityCountsSchema,
    totalFindings: z.number().int().nonnegative(),
    /** Scanner names only (`trivy`, `grype`, `dive`), never their output. */
    scanners: z.array(z.string()).default([]),
    failOnScannerError: z.boolean(),
    /**
     * Why no scan ran, on a disabled verdict. Distinguishes an opted-out policy
     * from a release that never sealed one; absent on scanned verdicts.
     */
    skipReason: z.string().nullable().optional(),
})
export type SecurityScanMetadata = z.output<typeof securityScanMetadataSchema>

/**
 * C10: the supply-chain policy stored in `builderConfig.supplyChain`.
 *
 * `sbom` controls whether a missing SBOM refuses the release; `cosign` controls a
 * missing or failed signature/attestation. `warn` is the default for signatures so
 * an existing registry without cosign keeps deploying, while `required` is the
 * explicit "refuse before deploy" switch.
 *
 * Config behaviour: an absent `supplyChain` block resolves to the platform default
 * (`enabled: true`, `sbom: 'optional'`, `cosign: 'warn'`), `warn` passes with a
 * warning and records the unavailable/failed evidence, `off` skips verification,
 * and any invalid/unknown value is rejected by this strict schema (never coerced
 * to a weaker mode). With `cosign: 'required'` a missing cosign binary is a typed
 * refusal naming the `cosign` dependency and its manual install/sign path.
 */
export const supplyChainSbomModeSchema = z.enum(['required', 'optional', 'off'])
export const supplyChainCosignModeSchema = z.enum(['required', 'warn', 'off'])
export const supplyChainPolicySchema = z
    .object({
        enabled: z.boolean().default(true),
        sbom: supplyChainSbomModeSchema.default('optional'),
        cosign: supplyChainCosignModeSchema.default('warn'),
        /** Accepted cosign certificate identities; empty accepts any valid signature. */
        identities: z.array(z.string()).default([]),
        /** Accepted cosign OIDC issuers; empty accepts any valid signature. */
        issuers: z.array(z.string()).default([]),
    })
    .strict()
export type SupplyChainPolicy = z.output<typeof supplyChainPolicySchema>

export const supplyChainSbomStatusSchema = z.enum([
    'generated',
    'failed',
    'skipped',
])
export const supplyChainCosignStatusSchema = z.enum([
    'verified',
    'failed',
    'unavailable',
    'skipped',
])

export const supplyChainEvidenceSchema = z.object({
    policy: supplyChainPolicySchema,
    sbom: z.object({
        status: supplyChainSbomStatusSchema,
        format: z.string(),
        /** SHA-256 of the persisted document, not of the image. */
        digest: z.string().nullable(),
        /** Where the document was persisted on the builder node, when it was. */
        path: z.string().nullable(),
        /** `syft` when the tool ran, `image-inspect` for the honest fallback. */
        generator: z.string(),
        packageCount: z.number().int().nonnegative(),
        reason: z.string().nullable(),
    }),
    cosign: z.object({
        status: supplyChainCosignStatusSchema,
        signature: supplyChainCosignStatusSchema,
        attestation: supplyChainCosignStatusSchema,
        detail: z.string().nullable(),
        checkedAt: z.string().nullable(),
    }),
    verifiedAt: z.string(),
})
export type SupplyChainEvidence = z.output<typeof supplyChainEvidenceSchema>
