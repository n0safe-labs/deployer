import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Cause, Effect, Result } from 'effect'

import {
    backupRemoteCopyPresent,
    type BackupCopySource,
    type BackupRemoteState,
    type DatabaseBackupExecutionDetail,
} from '@deployer/runtime-contracts'

import { safeBackupRemoteError } from '../../../core/backup/backup-destination/backup-destination.rules'
import {
    BackupDestination,
    type BackupDestinationKind,
} from '../../../core/backup/backup-destination/backup-destination.service'

import { backupChecksum } from './backup.rules'

export type BackupArtifactErrorCode =
    | 'missing'
    | 'unreadable'
    | 'no_checksum'
    | 'checksum_mismatch'
    | 'remote_failed'

export type BackupArtifactLoadError = {
    readonly code: BackupArtifactErrorCode
    readonly reason: string
    readonly artifactSource?: BackupCopySource
    readonly remoteVerified?: boolean | null
}

export type VerifiedBackupArtifact = {
    readonly bytes: Buffer
    readonly source: BackupCopySource
    /** True when every recorded remote copy was downloaded and checksum-verified. */
    readonly remoteVerified: boolean | null
}

type ArtifactExecution = Pick<
    DatabaseBackupExecutionDetail,
    'id' | 'storageKey' | 'checksum' | 'remote' | 'secondary'
>

function reasonOf(cause: unknown): string {
    if (
        typeof cause === 'object' &&
        cause !== null &&
        'reason' in cause &&
        typeof cause.reason === 'string'
    ) {
        return cause.reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

function recordedRemoteCopies(execution: ArtifactExecution): readonly {
    readonly kind: BackupDestinationKind
    readonly state: BackupRemoteState
}[] {
    const copies: {
        readonly kind: BackupDestinationKind
        readonly state: BackupRemoteState
    }[] = []
    if (
        backupRemoteCopyPresent(execution.remote) &&
        execution.remote.objectKey !== null
    ) {
        copies.push({ kind: 'primary', state: execution.remote })
    }
    if (
        backupRemoteCopyPresent(execution.secondary) &&
        execution.secondary.objectKey !== null
    ) {
        copies.push({ kind: 'secondary', state: execution.secondary })
    }
    return copies
}

function loadRemoteCopy(input: {
    readonly execution: ArtifactExecution
    readonly recorded: string
    readonly kind: BackupDestinationKind
    readonly state: BackupRemoteState
}) {
    return Effect.gen(function* () {
        const destination = yield* BackupDestination
        const objectKey = input.state.objectKey
        if (objectKey === null) {
            return yield* Effect.fail({
                code: 'remote_failed' as const,
                reason: `The ${input.kind} remote backup copy for execution "${input.execution.id}" has no object key`,
            })
        }
        const downloaded = yield* destination
            .download(objectKey, input.kind)
            .pipe(
                Effect.map((bytes) => ({ ok: true as const, bytes })),
                Effect.catchCause((cause) =>
                    Effect.succeed({
                        ok: false as const,
                        error: safeBackupRemoteError(Cause.squash(cause)),
                    })
                )
            )
        if (!downloaded.ok) {
            return yield* Effect.fail({
                code: 'remote_failed' as const,
                reason: `The ${input.kind} remote backup copy for execution "${input.execution.id}" could not be downloaded: ${downloaded.error}`,
            })
        }
        if (downloaded.bytes === null) {
            return yield* Effect.fail({
                code: 'remote_failed' as const,
                reason: `The ${input.kind} remote backup copy for execution "${input.execution.id}" was not found at the configured destination`,
            })
        }
        const bytes = Buffer.from(downloaded.bytes)
        const actual = backupChecksum(bytes)
        if (actual !== input.recorded) {
            return yield* Effect.fail({
                code: 'checksum_mismatch' as const,
                reason: `The ${input.kind} remote backup copy for execution "${input.execution.id}" does not match the recorded SHA-256; refusing to use a corrupt archive`,
            })
        }
        return bytes
    })
}

/**
 * Load the encrypted artifact for a drill or restore, proving its SHA-256
 * against the execution row before a caller may decrypt it.
 *
 * A local file is preferred; when it is missing, the recorded primary/secondary
 * offsite copy is downloaded and checksum-verified. For a drill, a present
 * remote copy is ALSO downloaded and verified when the local file exists, so a
 * drill never claims an offsite copy it did not read. When no remote copy is
 * recorded the BackupDestination service is never yielded (local-only installs
 * keep working without the tag being provided). The failure is data, not a
 * thrown defect: callers map it to their typed refusal/drill message.
 */
export function loadVerifiedBackupArtifact(input: {
    readonly root: string
    readonly execution: ArtifactExecution
    readonly verifyRemoteWhenLocalPresent?: boolean
}): Effect.Effect<
    VerifiedBackupArtifact,
    BackupArtifactLoadError,
    BackupDestination
> {
    return Effect.gen(function* () {
        const execution = input.execution
        const recorded = execution.checksum
        if (recorded === null) {
            return yield* Effect.fail({
                code: 'no_checksum' as const,
                reason: 'The execution row has no recorded checksum; the artifact cannot be verified',
            })
        }
        const remoteCopies = recordedRemoteCopies(execution)

        let local: Buffer | null = null
        const storageKey = execution.storageKey
        if (storageKey !== null) {
            const read = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await readFile(join(input.root, storageKey))
                    signal.throwIfAborted()
                    return result
                },
                catch: (cause) => cause,
            }).pipe(Effect.result)
            if (Result.isSuccess(read)) {
                local = read.success
            } else if (
                typeof read.failure === 'object' &&
                read.failure !== null &&
                'code' in read.failure &&
                read.failure.code === 'ENOENT'
            ) {
                local = null
            } else {
                return yield* Effect.fail({
                    code: 'unreadable' as const,
                    reason: `The encrypted artifact could not be read: ${reasonOf(read.failure)}`,
                })
            }
        }

        if (local !== null) {
            const actual = backupChecksum(local)
            if (actual !== recorded) {
                return yield* Effect.fail({
                    code: 'checksum_mismatch' as const,
                    reason: `The artifact checksum does not match the recorded SHA-256 (recorded ${recorded}, found ${actual}); refusing to use a corrupt archive`,
                    artifactSource: 'local' as const,
                    remoteVerified: null,
                })
            }
            if (
                input.verifyRemoteWhenLocalPresent === true &&
                remoteCopies.length > 0
            ) {
                for (const copy of remoteCopies) {
                    const verified = yield* loadRemoteCopy({
                        execution,
                        recorded,
                        kind: copy.kind,
                        state: copy.state,
                    }).pipe(Effect.result)
                    if (Result.isFailure(verified)) {
                        return yield* Effect.fail({
                            ...verified.failure,
                            artifactSource: 'local' as const,
                            remoteVerified: false,
                        })
                    }
                }
                return {
                    bytes: local,
                    source: 'local' as const,
                    remoteVerified: true,
                }
            }
            return {
                bytes: local,
                source: 'local' as const,
                remoteVerified: null,
            }
        }

        if (remoteCopies.length > 0) {
            const failures: BackupArtifactLoadError[] = []
            for (const copy of remoteCopies) {
                const loaded = yield* loadRemoteCopy({
                    execution,
                    recorded,
                    kind: copy.kind,
                    state: copy.state,
                }).pipe(Effect.result)
                if (Result.isSuccess(loaded)) {
                    return {
                        bytes: loaded.success,
                        source: copy.kind,
                        remoteVerified: true,
                    }
                }
                failures.push(loaded.failure)
            }
            const last = failures[failures.length - 1]
            return yield* Effect.fail({
                code:
                    last?.code === 'checksum_mismatch'
                        ? ('checksum_mismatch' as const)
                        : ('remote_failed' as const),
                reason: failures.map((failure) => failure.reason).join('; '),
                remoteVerified: false,
            })
        }

        return yield* Effect.fail({
            code: 'missing' as const,
            reason: `The encrypted artifact for backup execution "${execution.id}" is missing from local storage and no verified offsite destination copy is recorded; configure BACKUP_S3_* or restore the local artifact.`,
            remoteVerified: null,
        })
    })
}
