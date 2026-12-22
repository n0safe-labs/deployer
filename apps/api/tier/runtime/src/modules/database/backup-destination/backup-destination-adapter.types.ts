import type { S3ClientConfig, S3Fetch } from '@deployer/capabilities'

import type {
    BackupDestinationAdapterCredentials,
    BackupDestinationAdapterKind,
} from '@deployer/runtime-contracts/modules/backup-destinations'

/**
 * The adapter input is the destination row minus the sealed envelope: plain
 * config fields plus the decrypted credential envelope for this one call. It
 * never leaves the runtime process and no result carries a field from it.
 */
export type BackupDestinationAdapterInput = {
    readonly kind: BackupDestinationAdapterKind
    readonly endpoint?: string | null | undefined
    readonly region?: string | null | undefined
    readonly bucket?: string | null | undefined
    readonly prefix?: string | null | undefined
    readonly forcePathStyle?: boolean | undefined
    readonly accessKeyId?: string | null | undefined
    readonly mountPath?: string | null | undefined
    readonly host?: string | null | undefined
    readonly port?: number | null | undefined
    readonly username?: string | null | undefined
    readonly remotePath?: string | null | undefined
    readonly options?: Readonly<Record<string, unknown>> | undefined
    readonly credentials: BackupDestinationAdapterCredentials
}

export type BackupDestinationAdapterOk = {
    readonly status: 'ok'
    readonly latencyMs: number
}

export type BackupDestinationAdapterFailed = {
    readonly status: 'failed'
    readonly reason: string
}

export type BackupDestinationAdapterDependencyMissing = {
    readonly status: 'dependency_missing'
    readonly dependency: string
    readonly manualPath: string
    readonly reason: string
}

export type BackupDestinationAdapterTestResult =
    | BackupDestinationAdapterOk
    | BackupDestinationAdapterFailed
    | BackupDestinationAdapterDependencyMissing

export type BackupDestinationAdapterUploadOk = {
    readonly status: 'ok'
    readonly objectKey: string
    readonly sizeBytes: number
}

export type BackupDestinationAdapterUploadResult =
    | BackupDestinationAdapterUploadOk
    | BackupDestinationAdapterFailed
    | BackupDestinationAdapterDependencyMissing

/** The narrow slice of the capabilities S3 client the adapter uses. */
export type BackupDestinationS3Client = {
    readonly checkHealth: () => Promise<
        | { readonly healthy: true }
        | { readonly healthy: false; readonly reason: string }
    >
    readonly putObject: (
        key: string,
        body: Uint8Array,
        options: {
            readonly contentType?: string
            readonly sha256?: string
        }
    ) => Promise<{
        readonly key: string
        readonly sizeBytes?: number | null
        readonly etag?: string | null
    }>
}

export type BackupDestinationS3ClientFactory = (
    config: S3ClientConfig
) => BackupDestinationS3Client

export type NfsFsProbeResult =
    | { readonly kind: 'ok' }
    | { readonly kind: 'missing' }
    | { readonly kind: 'not-directory' }
    | { readonly kind: 'denied' }
    | { readonly kind: 'failed'; readonly reason: string }

/** Injectable filesystem port so NFS tests need no real mount. */
export type NfsFsPort = {
    readonly probe: (path: string) => Promise<NfsFsProbeResult>
    readonly writeFile: (path: string, data: Uint8Array) => Promise<void>
}

export type SftpSshProbeOutcome =
    | { readonly kind: 'ok' }
    | { readonly kind: 'failed'; readonly reason: string }
    | {
          readonly kind: 'unavailable'
          readonly dependency: string
          readonly manualPath: string
      }

/** Injectable SSH/SFTP port; the live runtime has no ssh2 dependency so it stays null. */
export type SftpSshPort = {
    readonly probe: (input: {
        readonly host: string
        readonly port: number
        readonly username: string
        readonly password: string | null
        readonly privateKey: string | null
        readonly passphrase: string | null
        readonly remotePath: string
        readonly timeoutMs: number
    }) => Promise<SftpSshProbeOutcome>
    readonly upload: (input: {
        readonly host: string
        readonly port: number
        readonly username: string
        readonly password: string | null
        readonly privateKey: string | null
        readonly passphrase: string | null
        readonly remotePath: string
        readonly objectKey: string
        readonly body: Uint8Array
        readonly timeoutMs: number
    }) => Promise<
        | { readonly kind: 'ok' }
        | { readonly kind: 'failed'; readonly reason: string }
        | {
              readonly kind: 'unavailable'
              readonly dependency: string
              readonly manualPath: string
          }
    >
}

export type BackupDestinationAdapterOptions = {
    /** `null` simulates the capabilities package being absent. */
    readonly s3ClientFactory?: BackupDestinationS3ClientFactory | null
    readonly fetch?: S3Fetch
    /** `null` simulates `node:fs/promises` being absent. */
    readonly fs?: NfsFsPort | null
    /** `null` is the live state: `ssh2` is not an installed runtime dependency. */
    readonly ssh?: SftpSshPort | null
    readonly now?: () => number
    readonly timeoutMs?: number
}
