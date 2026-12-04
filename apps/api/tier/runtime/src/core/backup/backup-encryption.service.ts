import { Context, Effect } from 'effect'

import type {
    BackupEncryptionState,
    BackupEncryptionStatus,
} from '@deployer/runtime-contracts'

import {
    decryptBackupArchive,
    encryptBackupArchive,
    resolveBackupEncryption,
    type BackupEncryptionEnvSource,
    type BackupEncryptionResolution,
    type EncryptedBackupArchive,
} from './backup-encryption.rules'

/**
 * The encryption decision and the two operations over it.
 *
 * The environment is resolved on every call (constant at boot, swappable in a
 * spec). A configured-but-invalid key is NOT a license to write plaintext:
 * `encrypt` fails, and the backup fails before its archive reaches the backup
 * volume.
 */
export class BackupEncryptionError extends Error {
    constructor(
        readonly reason: string,
        readonly missingKey = false
    ) {
        super(reason)
        this.name = 'BackupEncryptionError'
    }
}

/** The sidecar fields the decrypt path needs; the API exposes a subset. */
export type BackupArchiveEncryption = {
    readonly state: BackupEncryptionState
    readonly nonceBase64: string | null
    readonly tagBase64: string | null
    readonly plaintextSha256: string | null
}

export type BackupEncryptionShape = {
    /** Never fails: absent means legacy plaintext, invalid is named data. */
    readonly resolution: () => Effect.Effect<BackupEncryptionResolution>
    readonly status: () => Effect.Effect<BackupEncryptionStatus>
    /** Refuses when no usable key is configured; never returns plaintext. */
    readonly encrypt: (
        plaintext: Uint8Array
    ) => Effect.Effect<EncryptedBackupArchive, BackupEncryptionError>
    /** Decrypts an `encrypted` sidecar; an `unencrypted` one passes through. */
    readonly decrypt: (
        archive: BackupArchiveEncryption,
        ciphertext: Uint8Array
    ) => Effect.Effect<Uint8Array, BackupEncryptionError>
}

export class BackupEncryption extends Context.Service<
    BackupEncryption,
    BackupEncryptionShape
>()('runtime/BackupEncryption') {
    static readonly live = class BackupEncryptionImpl implements BackupEncryptionShape {
        constructor(private readonly env: BackupEncryptionEnvSource) {}

        resolution(): ReturnType<BackupEncryptionShape['resolution']> {
            return Effect.sync(() => resolveBackupEncryption(this.env))
        }

        status(): ReturnType<BackupEncryptionShape['status']> {
            return Effect.sync(() => resolveBackupEncryption(this.env).status)
        }

        encrypt(
            plaintext: Uint8Array
        ): ReturnType<BackupEncryptionShape['encrypt']> {
            return Effect.gen({ self: this }, function* () {
                const resolution = resolveBackupEncryption(this.env)
                if (resolution.kind === 'disabled') {
                    return yield* Effect.fail(
                        new BackupEncryptionError(
                            'Backup encryption is not configured; refusing to write an unencrypted archive'
                        )
                    )
                }
                if (resolution.kind === 'misconfigured') {
                    return yield* Effect.fail(
                        new BackupEncryptionError(resolution.reason)
                    )
                }
                return yield* Effect.try({
                    try: () => encryptBackupArchive({ plaintext, resolution }),
                    catch: () =>
                        new BackupEncryptionError(
                            'The archive could not be encrypted; the backup was not written'
                        ),
                })
            })
        }

        decrypt(
            archive: BackupArchiveEncryption,
            ciphertext: Uint8Array
        ): ReturnType<BackupEncryptionShape['decrypt']> {
            return Effect.gen({ self: this }, function* () {
                const result = decryptBackupArchive({
                    state: archive.state,
                    ciphertext,
                    nonceBase64: archive.nonceBase64,
                    tagBase64: archive.tagBase64,
                    plaintextSha256: archive.plaintextSha256,
                    resolution: resolveBackupEncryption(this.env),
                })
                if (!result.ok) {
                    return yield* Effect.fail(
                        new BackupEncryptionError(
                            result.reason,
                            result.missingKey
                        )
                    )
                }
                return result.plaintext
            })
        }
    }
}
