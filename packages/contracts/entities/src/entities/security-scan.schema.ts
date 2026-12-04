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
})
export type SecurityScanMetadata = z.output<typeof securityScanMetadataSchema>
