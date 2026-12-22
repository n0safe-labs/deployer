import { Context, Effect } from 'effect'

import type {
    BackupDestinationsKind,
    BackupDestinationsStatus,
} from '@deployer/bff-contracts/modules/backups/backup-destinations'
import type { BackupDestinationAdapterCredentials } from '@deployer/runtime-contracts/modules/backup-destinations'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The destination read model. It has no credential field: `hasCredential` is
 * derived in SQL from `credentials_sealed IS NOT NULL` without decrypting.
 */
export type BackupDestinationRecord = {
    readonly id: string
    readonly organizationId: string
    readonly name: string
    readonly kind: BackupDestinationsKind
    readonly endpoint: string | null
    readonly region: string | null
    readonly bucket: string | null
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string | null
    readonly mountPath: string | null
    readonly host: string | null
    readonly port: number | null
    readonly username: string | null
    readonly remotePath: string | null
    readonly options: Record<string, unknown>
    readonly hasCredential: boolean
    readonly status: BackupDestinationsStatus
    readonly lastTestedAt: Date | null
    readonly lastTestResult: 'ok' | 'failed' | null
    readonly lastTestReason: string | null
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

/**
 * The internal credential read used only before an adapter test or schedule
 * upload. The envelope is decrypted by the `encryptedText` codec; it never
 * crosses a contract, audit row or error.
 */
export type BackupDestinationCredentialRecord = BackupDestinationRecord & {
    readonly credentials: BackupDestinationAdapterCredentials | null
}

export type BackupDestinationListRecordInput = {
    readonly organizationId: string
    readonly kind?: BackupDestinationsKind
    readonly status?: BackupDestinationsStatus
    readonly limit?: number
}

export type BackupDestinationSafeFields = {
    readonly kind: BackupDestinationsKind
    readonly endpoint: string | null
    readonly region: string | null
    readonly bucket: string | null
    readonly prefix: string | null
    readonly forcePathStyle: boolean
    readonly accessKeyId: string | null
    readonly mountPath: string | null
    readonly host: string | null
    readonly port: number | null
    readonly username: string | null
    readonly remotePath: string | null
    readonly options: Record<string, unknown>
}

export type NewBackupDestinationInput = BackupDestinationSafeFields & {
    readonly organizationId: string
    readonly name: string
    readonly credentials: BackupDestinationAdapterCredentials | null
    readonly createdBy: string | null
}

export type BackupDestinationPatch = {
    readonly name?: string
    readonly kind?: BackupDestinationsKind
    readonly endpoint?: string | null
    readonly region?: string | null
    readonly bucket?: string | null
    readonly prefix?: string | null
    readonly forcePathStyle?: boolean
    readonly accessKeyId?: string | null
    readonly mountPath?: string | null
    readonly host?: string | null
    readonly port?: number | null
    readonly username?: string | null
    readonly remotePath?: string | null
    readonly options?: Record<string, unknown>
    readonly credentials?: BackupDestinationAdapterCredentials | null
    readonly updatedBy: string | null
    readonly resetTest: boolean
}

export type BackupDestinationTestResultPatch = {
    readonly id: string
    readonly organizationId: string
    readonly expectedRowVersion: number
    readonly status: 'ok' | 'failed'
    readonly testedAt: Date
    readonly reason: string | null
    readonly updatedBy: string | null
}

export type BackupScheduleDestinationBindingRecord = {
    readonly scheduleId: string
    readonly organizationId: string
    readonly destinationId: string | null
    readonly updatedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type BackupScheduleDestinationView = {
    readonly binding: BackupScheduleDestinationBindingRecord
    readonly destination: BackupDestinationRecord | null
}

export type BackupScheduleDestinationCredential = {
    readonly binding: BackupScheduleDestinationBindingRecord
    readonly destination: BackupDestinationCredentialRecord | null
}

export type BackupDestinationRepositoryShape = {
    readonly listDestinations: (
        input: BackupDestinationListRecordInput
    ) => Effect.Effect<
        readonly BackupDestinationRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findDestinationById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        BackupDestinationRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findDestinationCredentialById: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        BackupDestinationCredentialRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findDestinationByName: (
        organizationId: string,
        name: string,
        excludeId?: string
    ) => Effect.Effect<
        BackupDestinationRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly insertDestination: (
        input: NewBackupDestinationInput
    ) => Effect.Effect<BackupDestinationRecord, StorageFailure, DatabasePort>
    readonly updateDestination: (input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedRowVersion: number
        readonly patch: BackupDestinationPatch
    }) => Effect.Effect<
        BackupDestinationRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly setDestinationTestResult: (
        input: BackupDestinationTestResultPatch
    ) => Effect.Effect<
        BackupDestinationRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly deleteDestination: (input: {
        readonly id: string
        readonly organizationId: string
        readonly expectedRowVersion?: number
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>

    readonly readScheduleBinding: (
        organizationId: string
    ) => Effect.Effect<
        BackupScheduleDestinationView | null,
        StorageFailure,
        DatabasePort
    >
    readonly readScheduleDestinationCredential: () => Effect.Effect<
        BackupScheduleDestinationCredential | null,
        StorageFailure,
        DatabasePort
    >
    readonly upsertScheduleBinding: (input: {
        readonly organizationId: string
        readonly destinationId: string
        readonly updatedBy: string | null
    }) => Effect.Effect<
        BackupScheduleDestinationView,
        StorageFailure,
        DatabasePort
    >
    readonly clearScheduleBinding: (input: {
        readonly organizationId: string
        readonly updatedBy: string | null
    }) => Effect.Effect<
        BackupScheduleDestinationView | null,
        StorageFailure,
        DatabasePort
    >
}

export class BackupDestinationRepository extends Context.Service<
    BackupDestinationRepository,
    BackupDestinationRepositoryShape
>()('bff/BackupDestinationRepository') {}
