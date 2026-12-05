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

/** A copy counts as present when the destination accepted it (verified or not). */
export function backupRemoteCopyPresent(state: BackupRemoteState): boolean {
    return state.status === 'ok' || state.status === 'unverified'
}

/** Which copy a row was read from or restored from. */
export const backupCopySourceSchema = z.enum(['local', 'primary', 'secondary'])
export type BackupCopySource = z.output<typeof backupCopySourceSchema>

/**
 * Cross-copy counts for a list response. They tell the operator how many
 * archives exist only on the node, only at a destination, or in both places;
 * a retention decision that would delete the last copy is refused, so these
 * numbers are the audit trail for that safety rule.
 */
export const backupCopyCountsSchema = z.object({
    total: z.number().int().nonnegative(),
    /** Rows whose local sidecar is authoritative. */
    local: z.number().int().nonnegative(),
    /** Archives whose primary copy is present (verified or unverified). */
    primary: z.number().int().nonnegative(),
    /** Archives whose secondary copy is present (verified or unverified). */
    secondary: z.number().int().nonnegative(),
    /** Local rows with neither destination copy. */
    localOnly: z.number().int().nonnegative(),
    /** Rows with only the primary destination copy and no local copy. */
    primaryOnly: z.number().int().nonnegative(),
    /** Rows with only the secondary destination copy and no local copy. */
    secondaryOnly: z.number().int().nonnegative(),
    /** Rows with both destination copies and no local copy. */
    bothRemote: z.number().int().nonnegative(),
    /** Rows whose local archive/sidecar is gone (any destination copy). */
    remoteOnly: z.number().int().nonnegative(),
})
export type BackupCopyCounts = z.output<typeof backupCopyCountsSchema>

/** Pure projection used by both backup families' list responses. */
export function countBackupCopies(
    backups: readonly {
        readonly id?: string
        readonly source: 'local' | 'remote'
        readonly sourceDestination?: 'primary' | 'secondary' | null
        readonly remote: BackupRemoteState
        readonly secondary: BackupRemoteState
    }[],
    observed?: {
        readonly primary: ReadonlySet<string>
        readonly secondary: ReadonlySet<string>
    }
): BackupCopyCounts {
    const counts: BackupCopyCounts = {
        total: backups.length,
        local: 0,
        primary: 0,
        secondary: 0,
        localOnly: 0,
        primaryOnly: 0,
        secondaryOnly: 0,
        bothRemote: 0,
        remoteOnly: 0,
    }
    for (const backup of backups) {
        const local = backup.source === 'local'
        const id = backup.id
        // A local sidecar states which copies exist. A remote-only row is
        // counted from where it was actually observed, not from the stale
        // copy fields in the sidecar it was uploaded with.
        const primary = local
            ? backupRemoteCopyPresent(backup.remote)
            : observed !== undefined && id !== undefined
              ? observed.primary.has(id)
              : backupRemoteCopyPresent(backup.remote) ||
                backup.sourceDestination === 'primary'
        const secondary = local
            ? backupRemoteCopyPresent(backup.secondary)
            : observed !== undefined && id !== undefined
              ? observed.secondary.has(id)
              : backupRemoteCopyPresent(backup.secondary) ||
                backup.sourceDestination === 'secondary'
        if (local) counts.local += 1
        else counts.remoteOnly += 1
        if (primary) counts.primary += 1
        if (secondary) counts.secondary += 1
        if (local && !primary && !secondary) counts.localOnly += 1
        if (!local && primary && !secondary) counts.primaryOnly += 1
        if (!local && !primary && secondary) counts.secondaryOnly += 1
        if (!local && primary && secondary) counts.bothRemote += 1
    }
    return counts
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

/**
 * Encryption-at-rest state of one archive.
 *
 * The sidecar holds the nonce, tag and KDF/format version; the API exposes only
 * what a screen needs. `unencrypted` is a real state: a backup created before
 * `BACKUP_ENCRYPTION_KEY` was configured, or while it was absent, is still
 * listed and restorable (`status: 'unencrypted'`).
 */
export const backupEncryptionStateSchema = z.object({
    status: z.enum(['encrypted', 'unencrypted']),
    /** `aes-256-gcm` when encrypted, null for a legacy plaintext archive. */
    algorithm: z.literal('aes-256-gcm').nullable(),
    /** Archive encryption format version; null when unencrypted. */
    version: z.number().int().positive().nullable(),
    /** Key generation marker; null when unencrypted. */
    keyVersion: z.number().int().positive().nullable(),
    /** Non-null when the key was derived (KDF) rather than supplied raw. */
    kdfVersion: z.number().int().positive().nullable(),
})
export type BackupEncryptionState = z.output<typeof backupEncryptionStateSchema>

/** The archive is encrypted with the named algorithm and key generation. */
export function encryptedBackupState(input: {
    readonly version: number
    readonly keyVersion: number
    readonly kdfVersion: number | null
}): BackupEncryptionState {
    return {
        status: 'encrypted',
        algorithm: 'aes-256-gcm',
        version: input.version,
        keyVersion: input.keyVersion,
        kdfVersion: input.kdfVersion,
    }
}

/** A legacy/plaintext archive, or one created while no key was configured. */
export function unencryptedBackupState(): BackupEncryptionState {
    return {
        status: 'unencrypted',
        algorithm: null,
        version: null,
        keyVersion: null,
        kdfVersion: null,
    }
}

export const backupEncryptionStatusSchema = z.object({
    /** New archives will be encrypted when true. */
    configured: z.boolean(),
    /** The encryption variables are present but invalid. Backups refuse rather than write plaintext. */
    misconfigured: z.boolean(),
    algorithm: z.literal('aes-256-gcm').nullable(),
    /** A safe explanation; never contains key material. */
    reason: z.string().nullable(),
    /** The version new archives use; variants of the status shape omit it. */
    activeKeyVersion: z.number().int().positive().optional(),
    /** Every version this runtime can decrypt; variants of the status shape omit it. */
    keyVersions: z.array(z.number().int().positive()).optional(),
})
export type BackupEncryptionStatus = z.output<
    typeof backupEncryptionStatusSchema
>

export const backupDrillStatusSchema = z.enum(['passed', 'failed'])
export type BackupDrillStatus = z.output<typeof backupDrillStatusSchema>

/**
 * One manual restore drill. A drill restores a real archive into a scratch
 * database or volume, verifies it, and removes the scratch object. It never
 * touches the live database or the source volume.
 */
export const backupDrillResultSchema = z.object({
    status: backupDrillStatusSchema,
    kind: z.enum(['database', 'volume']),
    startedAt: z.string(),
    finishedAt: z.string(),
    durationMs: z.number().int().nonnegative(),
    /** The generated scratch database/volume name, for the operator's audit. */
    scratchName: z.string().nullable(),
    /** Public-schema table count read from the scratch database (database drills). */
    tableCount: z.number().int().nonnegative().nullable(),
    /** Files counted in the scratch target volume (volume drills). */
    fileCount: z.number().int().nonnegative().nullable(),
    /** A safe sentence: success summary or the redacted failure. */
    message: z.string(),
})
export type BackupDrillResult = z.output<typeof backupDrillResultSchema>
