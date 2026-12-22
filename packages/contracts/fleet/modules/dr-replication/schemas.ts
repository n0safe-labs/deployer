import z from 'zod/v4'

/**
 * I07 F3 — mesh-replicated DR manifests, shard replicas, repair jobs,
 * restore attestations and Shamir recovery kits.
 *
 * Reads never expose raw secret material: recovery kit views carry only the
 * kit metadata, secret fingerprint and per-share custodian/checksum summaries,
 * and the recover result carries only the fingerprint and collected indexes.
 * `share_sealed` never crosses this contract.
 */

export const DR_MANIFEST_SETTING_PREFIX = 'dr.manifest.' as const
export const DR_REPLICATION_RUNBOOK_PATH =
    'docs/feature-wave/I07-integration.md#dr-replication-manual-recovery' as const
export const DR_RECOVERY_SECRET_MAX_BASE64_LENGTH = 16_384
export const DR_SHARD_DATA_MAX_BASE64_LENGTH = 16_000_000
export const DR_MANIFEST_MAX_SHARDS = 255

export const DR_REPLICATION_ERROR_CODES = {
    manifestSignatureInvalid: 'dr_manifest_signature_invalid',
    manifestNotFound: 'dr_manifest_not_found',
    shardMissing: 'dr_shard_missing',
    shardChecksumMismatch: 'dr_shard_checksum_mismatch',
    peerTransferRefused: 'dr_peer_transfer_refused',
    shardPlacementRefused: 'dr_shard_placement_refused',
    repairSourceUnavailable: 'dr_repair_source_unavailable',
    rosterUnavailable: 'dr_roster_unavailable',
    recoveryKitUnavailable: 'dr_recovery_kit_unavailable',
    recoveryKitInvalid: 'dr_recovery_kit_invalid',
    recoveryThresholdNotMet: 'dr_recovery_threshold_not_met',
    recoveryShareInvalid: 'dr_recovery_share_invalid',
    secretSealUnavailable: 'dr_secret_seal_unavailable',
    restoreAttestationInvalid: 'dr_restore_attestation_invalid',
    storageFailure: 'dr_storage_failure',
} as const

export const drReplicationErrorCodeSchema = z.enum([
    DR_REPLICATION_ERROR_CODES.manifestSignatureInvalid,
    DR_REPLICATION_ERROR_CODES.manifestNotFound,
    DR_REPLICATION_ERROR_CODES.shardMissing,
    DR_REPLICATION_ERROR_CODES.shardChecksumMismatch,
    DR_REPLICATION_ERROR_CODES.peerTransferRefused,
    DR_REPLICATION_ERROR_CODES.shardPlacementRefused,
    DR_REPLICATION_ERROR_CODES.repairSourceUnavailable,
    DR_REPLICATION_ERROR_CODES.rosterUnavailable,
    DR_REPLICATION_ERROR_CODES.recoveryKitUnavailable,
    DR_REPLICATION_ERROR_CODES.recoveryKitInvalid,
    DR_REPLICATION_ERROR_CODES.recoveryThresholdNotMet,
    DR_REPLICATION_ERROR_CODES.recoveryShareInvalid,
    DR_REPLICATION_ERROR_CODES.secretSealUnavailable,
    DR_REPLICATION_ERROR_CODES.restoreAttestationInvalid,
    DR_REPLICATION_ERROR_CODES.storageFailure,
])
export type DrReplicationErrorCode = z.infer<
    typeof drReplicationErrorCodeSchema
>

export const drReplicationErrorPayloadSchema = z.strictObject({
    code: drReplicationErrorCodeSchema,
    reason: z.string().min(1).max(2000),
    dependency: z.string().min(1).max(200).nullable().optional(),
    manualPath: z.string().min(1).max(400).nullable().optional(),
    shardIndex: z.number().int().nonnegative().nullable().optional(),
    peerNodeId: z.string().min(1).max(200).nullable().optional(),
})
export type DrReplicationErrorPayload = z.infer<
    typeof drReplicationErrorPayloadSchema
>

export const drHex64Schema = z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'expected 64 lowercase hex characters')

export const drManifestStatusSchema = z.enum([
    'active',
    'superseded',
    'revoked',
])
export type DrManifestStatus = z.infer<typeof drManifestStatusSchema>

export const drShardStatusSchema = z.enum([
    'pending',
    'stored',
    'missing',
    'corrupt',
    'repairing',
])
export type DrShardStatus = z.infer<typeof drShardStatusSchema>

export const drRepairStatusSchema = z.enum([
    'queued',
    'running',
    'completed',
    'failed',
])
export type DrRepairStatus = z.infer<typeof drRepairStatusSchema>

export const drRestoreStatusSchema = z.enum(['passed', 'failed'])
export type DrRestoreStatus = z.infer<typeof drRestoreStatusSchema>

export const drRecoveryKitStatusSchema = z.enum(['active', 'revoked'])
export type DrRecoveryKitStatus = z.infer<typeof drRecoveryKitStatusSchema>

export const drRecoveryShareStatusSchema = z.enum([
    'active',
    'collected',
    'revoked',
])
export type DrRecoveryShareStatus = z.infer<typeof drRecoveryShareStatusSchema>

export const drManifestShardDescriptorSchema = z.strictObject({
    shardIndex: z.number().int().min(0).max(254),
    totalShards: z.number().int().min(1).max(DR_MANIFEST_MAX_SHARDS),
    checksum: drHex64Schema,
    sizeBytes: z.number().int().nonnegative(),
    path: z.string().trim().min(1).max(1024).optional(),
})
export type DrManifestShardDescriptor = z.infer<
    typeof drManifestShardDescriptorSchema
>

export const drManifestEncryptionSchema = z.strictObject({
    algorithm: z.string().trim().min(1).max(64),
    keyId: z.string().trim().min(1).max(200),
    metadata: z.record(z.string().max(200), z.string().max(500)).optional(),
})
export type DrManifestEncryption = z.infer<typeof drManifestEncryptionSchema>

export const drManifestBodySchema = z
    .strictObject({
        snapshotId: z.string().trim().min(1).max(200),
        sourceNodeId: z.string().trim().min(1).max(200),
        createdAt: z.iso.datetime(),
        expiresAt: z.iso.datetime().optional(),
        encryption: drManifestEncryptionSchema,
        shards: z
            .array(drManifestShardDescriptorSchema)
            .min(1)
            .max(DR_MANIFEST_MAX_SHARDS),
    })
    .superRefine((value, context) => {
        const totalShards = value.shards[0]?.totalShards
        const seen = new Set<number>()
        for (const shard of value.shards) {
            if (shard.totalShards !== totalShards) {
                context.addIssue({
                    code: 'custom',
                    path: ['shards'],
                    message: 'all shards must declare the same totalShards',
                })
                return
            }
            if (shard.shardIndex >= shard.totalShards) {
                context.addIssue({
                    code: 'custom',
                    path: ['shards'],
                    message: 'shardIndex must be less than totalShards',
                })
            }
            if (seen.has(shard.shardIndex)) {
                context.addIssue({
                    code: 'custom',
                    path: ['shards'],
                    message: 'shardIndex values must be unique',
                })
            }
            seen.add(shard.shardIndex)
        }
    })
export type DrManifestBody = z.infer<typeof drManifestBodySchema>

export const drSignedManifestSchema = z.strictObject({
    body: drManifestBodySchema,
    manifestHash: drHex64Schema,
    signature: z.string().min(1).max(2048),
    signerKeyId: z.string().trim().min(1).max(200),
    signerPublicKey: z.string().min(1).max(4096),
})
export type DrSignedManifest = z.infer<typeof drSignedManifestSchema>

export const drManifestShardPublishSchema = z.strictObject({
    shardIndex: z.number().int().min(0).max(254),
    totalShards: z.number().int().min(1).max(DR_MANIFEST_MAX_SHARDS),
    checksum: drHex64Schema,
    sizeBytes: z.number().int().nonnegative(),
    path: z.string().trim().min(1).max(1024).optional(),
    /** Base64 snapshot shard bytes transferred to the selected peers. */
    dataBase64: z.string().min(1).max(DR_SHARD_DATA_MAX_BASE64_LENGTH),
})
export type DrManifestShardPublish = z.infer<
    typeof drManifestShardPublishSchema
>

export const drManifestPublishInputSchema = z
    .strictObject({
        snapshotId: z.string().trim().min(1).max(200),
        sourceNodeId: z.string().trim().min(1).max(200),
        createdAt: z.iso.datetime().optional(),
        expiresAt: z.iso.datetime().optional(),
        encryption: drManifestEncryptionSchema,
        peerNodeIds: z
            .array(z.string().trim().min(1).max(200))
            .min(1)
            .max(DR_MANIFEST_MAX_SHARDS),
        replicationFactor: z.number().int().min(1).max(255).default(2),
        rosterSettingKey: z.string().trim().min(1).max(300).optional(),
        createdBy: z.string().trim().min(1).max(200).nullable().optional(),
        shards: z
            .array(drManifestShardPublishSchema)
            .min(1)
            .max(DR_MANIFEST_MAX_SHARDS),
    })
    .superRefine((value, context) => {
        const totalShards = value.shards[0]?.totalShards
        const seen = new Set<number>()
        for (const shard of value.shards) {
            if (shard.totalShards !== totalShards) {
                context.addIssue({
                    code: 'custom',
                    path: ['shards'],
                    message: 'all shards must declare the same totalShards',
                })
                return
            }
            if (seen.has(shard.shardIndex)) {
                context.addIssue({
                    code: 'custom',
                    path: ['shards'],
                    message: 'shardIndex values must be unique',
                })
            }
            seen.add(shard.shardIndex)
        }
    })
export type DrManifestPublishInput = z.input<
    typeof drManifestPublishInputSchema
>
export type DrManifestPublishInputParsed = z.output<
    typeof drManifestPublishInputSchema
>

export const drManifestViewSchema = z.strictObject({
    id: z.string().min(1),
    snapshotId: z.string().min(1),
    sourceNodeId: z.string().min(1),
    manifest: drSignedManifestSchema,
    manifestHash: drHex64Schema,
    signature: z.string().min(1),
    signerKeyId: z.string().min(1),
    signerPublicKey: z.string().min(1),
    rosterSettingKey: z.string().min(1).nullable(),
    status: drManifestStatusSchema,
    createdBy: z.string().min(1).nullable(),
    rowVersion: z.number().int().min(1),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type DrManifestView = z.infer<typeof drManifestViewSchema>

export const drShardReplicaSchema = z.strictObject({
    id: z.string().min(1),
    manifestId: z.string().min(1),
    shardIndex: z.number().int().min(0).max(254),
    totalShards: z.number().int().min(1).max(DR_MANIFEST_MAX_SHARDS),
    peerNodeId: z.string().min(1).max(200),
    checksum: drHex64Schema,
    sizeBytes: z.number().int().nonnegative(),
    status: drShardStatusSchema,
    attempts: z.number().int().nonnegative(),
    lastVerifiedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type DrShardReplica = z.infer<typeof drShardReplicaSchema>

export const drRepairJobSchema = z.strictObject({
    id: z.string().min(1),
    manifestId: z.string().min(1),
    shardIndex: z.number().int().min(0).max(254),
    sourcePeerId: z.string().min(1).max(200).nullable(),
    targetPeerId: z.string().min(1).max(200),
    status: drRepairStatusSchema,
    attempts: z.number().int().nonnegative(),
    lastError: z.string().max(2000).nullable(),
    rowVersion: z.number().int().min(1),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type DrRepairJob = z.infer<typeof drRepairJobSchema>

export const drManifestPublishResultSchema = z.strictObject({
    manifest: drManifestViewSchema,
    replicas: z.array(drShardReplicaSchema),
})
export type DrManifestPublishResult = z.infer<
    typeof drManifestPublishResultSchema
>

export const drManifestListQuerySchema = z.strictObject({
    status: drManifestStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type DrManifestListQuery = z.input<typeof drManifestListQuerySchema>

export const drManifestGetQuerySchema = z.strictObject({
    manifestId: z.string().trim().min(1).max(200),
})
export type DrManifestGetQuery = z.infer<typeof drManifestGetQuerySchema>

export const drShardRepairInputSchema = z.strictObject({
    manifestId: z.string().trim().min(1).max(200),
})
export type DrShardRepairInput = z.infer<typeof drShardRepairInputSchema>

export const drShardRepairResultSchema = z.strictObject({
    manifestId: z.string().min(1),
    repaired: z.number().int().nonnegative(),
    jobs: z.array(drRepairJobSchema),
    replicas: z.array(drShardReplicaSchema),
})
export type DrShardRepairResult = z.infer<typeof drShardRepairResultSchema>

export const drShardChecksumEntrySchema = z.strictObject({
    shardIndex: z.number().int().min(0).max(254),
    checksum: drHex64Schema,
})
export type DrShardChecksumEntry = z.infer<typeof drShardChecksumEntrySchema>

export const drRestoreAttestationInputSchema = z
    .strictObject({
        manifestId: z.string().trim().min(1).max(200),
        restoreNodeId: z.string().trim().min(1).max(200),
        drillId: z.string().trim().min(1).max(200).nullable().optional(),
        shardChecksums: z
            .array(drShardChecksumEntrySchema)
            .min(1)
            .max(DR_MANIFEST_MAX_SHARDS),
        startedAt: z.iso.datetime(),
        finishedAt: z.iso.datetime(),
        outcome: drRestoreStatusSchema,
    })
    .superRefine((value, context) => {
        const seen = new Set<number>()
        for (const shard of value.shardChecksums) {
            if (seen.has(shard.shardIndex)) {
                context.addIssue({
                    code: 'custom',
                    path: ['shardChecksums'],
                    message: 'shardChecksums indexes must be unique',
                })
            }
            seen.add(shard.shardIndex)
        }
    })
export type DrRestoreAttestationInput = z.infer<
    typeof drRestoreAttestationInputSchema
>

export const drRestoreAttestationSchema = z.strictObject({
    id: z.string().min(1),
    manifestId: z.string().min(1),
    restoreNodeId: z.string().min(1).max(200),
    drillId: z.string().min(1).max(200).nullable(),
    status: drRestoreStatusSchema,
    attestation: z.record(z.string(), z.unknown()),
    attestationHash: drHex64Schema,
    signature: z.string().min(1),
    signerKeyId: z.string().min(1),
    signerPublicKey: z.string().min(1),
    verified: z.boolean(),
    verifiedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
})
export type DrRestoreAttestation = z.infer<typeof drRestoreAttestationSchema>

export const drRestoreAttestationListQuerySchema = z.strictObject({
    manifestId: z.string().trim().min(1).max(200),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type DrRestoreAttestationListQuery = z.input<
    typeof drRestoreAttestationListQuerySchema
>

export const drRecoveryShareSummarySchema = z.strictObject({
    shareIndex: z.number().int().min(0).max(254),
    custodian: z.string().min(1).max(200),
    shareChecksum: drHex64Schema,
    status: drRecoveryShareStatusSchema,
    collectedAt: z.iso.datetime().nullable(),
})
export type DrRecoveryShareSummary = z.infer<
    typeof drRecoveryShareSummarySchema
>

export const drRecoveryKitSchema = z
    .strictObject({
        id: z.string().min(1),
        kitId: z.string().min(1).max(200),
        threshold: z.number().int().min(2).max(255),
        totalShares: z.number().int().min(2).max(255),
        secretFingerprint: drHex64Schema,
        status: drRecoveryKitStatusSchema,
        createdBy: z.string().min(1).max(200).nullable(),
        rowVersion: z.number().int().min(1),
        createdAt: z.iso.datetime(),
        updatedAt: z.iso.datetime(),
        shares: z
            .array(drRecoveryShareSummarySchema)
            .max(DR_MANIFEST_MAX_SHARDS),
    })
    .superRefine((value, context) => {
        if (value.totalShares < value.threshold) {
            context.addIssue({
                code: 'custom',
                path: ['totalShares'],
                message: 'totalShares must be at least threshold',
            })
        }
    })
export type DrRecoveryKit = z.infer<typeof drRecoveryKitSchema>

export const drRecoveryKitCreateInputSchema = z
    .strictObject({
        kitId: z.string().trim().min(1).max(200),
        threshold: z.number().int().min(2).max(255),
        totalShares: z.number().int().min(2).max(255),
        secretBase64: z
            .string()
            .min(1)
            .max(DR_RECOVERY_SECRET_MAX_BASE64_LENGTH)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'expected base64 secret bytes'),
        custodians: z.array(z.string().trim().min(1).max(200)).min(2).max(255),
        createdBy: z.string().trim().min(1).max(200).nullable().optional(),
    })
    .superRefine((value, context) => {
        if (value.totalShares < value.threshold) {
            context.addIssue({
                code: 'custom',
                path: ['totalShares'],
                message: 'totalShares must be at least threshold',
            })
        }
        if (value.custodians.length !== value.totalShares) {
            context.addIssue({
                code: 'custom',
                path: ['custodians'],
                message: 'custodians length must equal totalShares',
            })
        }
    })
export type DrRecoveryKitCreateInput = z.infer<
    typeof drRecoveryKitCreateInputSchema
>

export const drRecoveryKitRecoverInputSchema = z
    .strictObject({
        kitId: z.string().trim().min(1).max(200),
        shareIndexes: z
            .array(z.number().int().min(0).max(254))
            .min(2)
            .max(255)
            .optional(),
    })
    .superRefine((value, context) => {
        if (value.shareIndexes === undefined) return
        if (new Set(value.shareIndexes).size !== value.shareIndexes.length) {
            context.addIssue({
                code: 'custom',
                path: ['shareIndexes'],
                message: 'shareIndexes must be unique',
            })
        }
    })
export type DrRecoveryKitRecoverInput = z.infer<
    typeof drRecoveryKitRecoverInputSchema
>

export const drRecoveryKitRecoverResultSchema = z.strictObject({
    kitId: z.string().min(1).max(200),
    secretFingerprint: drHex64Schema,
    recovered: z.literal(true),
    collectedShareIndexes: z.array(z.number().int().min(0).max(254)),
})
export type DrRecoveryKitRecoverResult = z.infer<
    typeof drRecoveryKitRecoverResultSchema
>

export const drRecoveryKitListQuerySchema = z.strictObject({
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type DrRecoveryKitListQuery = z.input<
    typeof drRecoveryKitListQuerySchema
>

export const drFreshNodeRestoreInputSchema = z
    .strictObject({
        manifestId: z.string().trim().min(1).max(200).optional(),
        snapshotId: z.string().trim().min(1).max(200).optional(),
        restoreNodeId: z.string().trim().min(1).max(200),
        drillId: z.string().trim().min(1).max(200).nullable().optional(),
        sourcePeerIds: z
            .array(z.string().trim().min(1).max(200))
            .max(DR_MANIFEST_MAX_SHARDS)
            .optional(),
        startedAt: z.iso.datetime().optional(),
        requireAttestation: z.boolean().default(true),
    })
    .superRefine((value, context) => {
        if (value.manifestId === undefined && value.snapshotId === undefined) {
            context.addIssue({
                code: 'custom',
                path: ['snapshotId'],
                message: 'manifestId or snapshotId is required',
            })
        }
    })
export type DrFreshNodeRestoreInput = z.input<
    typeof drFreshNodeRestoreInputSchema
>
export type DrFreshNodeRestoreInputParsed = z.output<
    typeof drFreshNodeRestoreInputSchema
>

export const drRestorePlanStepSchema = z.strictObject({
    sequence: z.number().int().nonnegative(),
    key: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    description: z.string().min(1).max(1000),
})
export type DrRestorePlanStep = z.infer<typeof drRestorePlanStepSchema>

export const drRestoreValidationCheckSchema = z.strictObject({
    key: z.string().min(1).max(120),
    description: z.string().min(1).max(1000),
})
export type DrRestoreValidationCheck = z.infer<
    typeof drRestoreValidationCheckSchema
>

export const drFetchedShardSchema = z.strictObject({
    shardIndex: z.number().int().min(0).max(254),
    peerNodeId: z.string().min(1).max(200),
    checksum: drHex64Schema,
    sizeBytes: z.number().int().nonnegative(),
})
export type DrFetchedShard = z.infer<typeof drFetchedShardSchema>

export const drFreshNodeRestoreResultSchema = z.strictObject({
    manifestId: z.string().min(1),
    snapshotId: z.string().min(1),
    manifestHash: drHex64Schema,
    restoreNodeId: z.string().min(1),
    status: z.literal('restored'),
    steps: z.array(drRestorePlanStepSchema),
    checks: z.array(drRestoreValidationCheckSchema),
    fetchedShards: z.array(drFetchedShardSchema),
    attestation: drRestoreAttestationSchema,
})
export type DrFreshNodeRestoreResult = z.infer<
    typeof drFreshNodeRestoreResultSchema
>
