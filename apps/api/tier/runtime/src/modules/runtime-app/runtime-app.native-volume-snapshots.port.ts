import { Context, Effect } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { NativeVolumeSnapshotError } from './runtime-app.native-volume-snapshots.errors'
import {
    RuntimeAppNativeVolumeSnapshotsService,
    type RuntimeNativeVolumeSnapshotRequirements,
} from './runtime-app.native-volume-snapshots.service'

export { NativeVolumeSnapshotError }

export type NativeVolumeSnapshotProvider = 'kubernetes' | 'nomad'

export type NativeVolumeSnapshotRequest = {
    readonly claims: WorkloadAssertionClaims
    readonly volumeName: string
    readonly provider: NativeVolumeSnapshotProvider
    readonly idempotencyKey?: string
    readonly snapshotRef?: string
    readonly snapshotClass?: string
    readonly targetVolumeName?: string
    readonly confirm?: boolean
}

export type NativeVolumeSnapshotRefusal = {
    readonly code: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly message: string
}

export type NativeVolumeSnapshotOutcome = {
    readonly operationId?: string
    readonly status: 'ready' | 'pending' | 'failed' | 'refused'
    readonly externalNamespace?: string | null
    readonly externalName?: string | null
    readonly externalUid?: string | null
    readonly artifactRef?: string | null
    readonly sizeBytes?: number
    readonly checksum?: string | null
    readonly refusal?: NativeVolumeSnapshotRefusal | null
    readonly message?: string
}

type NativeVolumeSnapshotPortRequirements =
    | RuntimeAppNativeVolumeSnapshotsService
    | RuntimeNativeVolumeSnapshotRequirements

export type NativeVolumeSnapshotPortShape = {
    readonly backup: (
        input: NativeVolumeSnapshotRequest
    ) => Effect.Effect<
        NativeVolumeSnapshotOutcome,
        NativeVolumeSnapshotError,
        NativeVolumeSnapshotPortRequirements
    >
    readonly restore: (
        input: NativeVolumeSnapshotRequest
    ) => Effect.Effect<
        NativeVolumeSnapshotOutcome,
        NativeVolumeSnapshotError,
        NativeVolumeSnapshotPortRequirements
    >
    readonly delete: (
        input: NativeVolumeSnapshotRequest
    ) => Effect.Effect<
        NativeVolumeSnapshotOutcome,
        NativeVolumeSnapshotError,
        NativeVolumeSnapshotPortRequirements
    >
}

function toNativeError(error: unknown): NativeVolumeSnapshotError {
    if (error instanceof NativeVolumeSnapshotError) return error
    const record =
        typeof error === 'object' && error !== null
            ? (error as Record<string, unknown>)
            : {}
    const reason =
        typeof record['message'] === 'string' && record['message'].trim() !== ''
            ? record['message']
            : 'Volume snapshot operation failed'
    const code =
        typeof record['code'] === 'string' && record['code'].trim() !== ''
            ? record['code']
            : 'volume_snapshot_failed'
    const statusCode =
        typeof record['statusCode'] === 'number' ? record['statusCode'] : 503
    const details =
        typeof record['details'] === 'object' && record['details'] !== null
            ? (record['details'] as Record<string, unknown>)
            : {}
    return new NativeVolumeSnapshotError(code, reason, statusCode, details)
}

export class NativeVolumeSnapshotPort extends Context.Service<
    NativeVolumeSnapshotPort,
    NativeVolumeSnapshotPortShape
>()('runtime/NativeVolumeSnapshotPort') {
    static readonly live = class NativeVolumeSnapshotPortImpl implements NativeVolumeSnapshotPortShape {
        backup(
            input: NativeVolumeSnapshotRequest
        ): ReturnType<NativeVolumeSnapshotPortShape['backup']> {
            return Effect.gen(function* () {
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                return yield* service
                    .backup(input)
                    .pipe(Effect.mapError(toNativeError))
            })
        }

        restore(
            input: NativeVolumeSnapshotRequest
        ): ReturnType<NativeVolumeSnapshotPortShape['restore']> {
            return Effect.gen(function* () {
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                return yield* service
                    .restore(input)
                    .pipe(Effect.mapError(toNativeError))
            })
        }

        delete(
            input: NativeVolumeSnapshotRequest
        ): ReturnType<NativeVolumeSnapshotPortShape['delete']> {
            return Effect.gen(function* () {
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                return yield* service
                    .delete(input)
                    .pipe(Effect.mapError(toNativeError))
            })
        }
    }
}
