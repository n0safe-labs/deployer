import z from 'zod/v4'

/**
 * The off-host (S3-compatible) half of a backup, shared by the platform database
 * and service-volume surfaces.
 *
 * `not-configured` is a real state, not an error: the destination is optional and
 * a local-only install keeps working. `failed` records a safe reason. `ok` means
 * the upload was verified with a HEAD (size and SHA-256 metadata); when that
 * verification cannot be made the state is `unverified`, never `ok`.
 */

export const backupRemoteStatusSchema = z.enum([
    'not-configured',
    'ok',
    'unverified',
    'failed',
])
export type BackupRemoteStatus = z.output<typeof backupRemoteStatusSchema>

export const backupRemoteStateSchema = z.object({
    status: backupRemoteStatusSchema,
    /** `s3://bucket/prefix`, never an endpoint with credentials. */
    destination: z.string().nullable(),
    /** The object key of the archive inside the destination. */
    objectKey: z.string().nullable(),
    uploadedAt: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    etag: z.string().nullable(),
    /** A bounded, credential-free sentence when the upload failed. */
    error: z.string().nullable(),
})
export type BackupRemoteState = z.output<typeof backupRemoteStateSchema>

/** An empty remote state, used for a local backup created while S3 was unset. */
export function notConfiguredRemote(): BackupRemoteState {
    return {
        status: 'not-configured',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: null,
    }
}

/**
 * The destination's screen state. `configured` is false for both `disabled` and
 * `misconfigured`; `misconfigured` names the gap so the operator can fix it
 * without exposing any value.
 */
export const backupDestinationStatusSchema = z.object({
    /** Every required env value is present and valid. */
    configured: z.boolean(),
    /** Some S3 env values are present but required ones are missing/invalid. */
    misconfigured: z.boolean(),
    /** Null when not configured, or when the health probe has not run yet. */
    healthy: z.boolean().nullable(),
    endpoint: z.string().nullable(),
    bucket: z.string().nullable(),
    prefix: z.string().nullable(),
    /** A safe explanation of a misconfiguration or an unhealthy destination. */
    reason: z.string().nullable(),
})
export type BackupDestinationStatus = z.output<
    typeof backupDestinationStatusSchema
>
