import { Context, Effect } from 'effect'

import {
    createS3Client,
    type S3Client,
    type S3Fetch,
    type S3ListedObject,
    type S3ObjectMetadata,
} from '@deployer/capabilities'
import type { BackupDestinationStatus } from '@deployer/runtime-contracts'
import type { EnvService } from '@deployer/shared/config/env/env.module'

import {
    backupDestinationLabel,
    resolveBackupDestination,
    safeBackupRemoteError,
    verifyRemoteUpload,
    withBackupDestinationHealth,
    type BackupS3Config,
    type RemoteVerification,
} from './backup-destination.rules'

export class BackupDestinationError extends Error {
    constructor(readonly reason: string) {
        super(reason)
        this.name = 'BackupDestinationError'
    }
}

export type BackupUploadResult = {
    readonly destination: string
    readonly objectKey: string
    readonly sizeBytes: number
    readonly etag: string | null
    readonly uploadedAt: string
    readonly verification: RemoteVerification
}

export type BackupDestinationShape = {
    /** Never fails: a missing/misconfigured/unreachable destination is data. */
    readonly status: () => Effect.Effect<BackupDestinationStatus>
    readonly upload: (input: {
        readonly key: string
        readonly body: Uint8Array
        readonly sha256: string
        readonly contentType: string
        readonly metadata?: Readonly<Record<string, string>>
    }) => Effect.Effect<BackupUploadResult, BackupDestinationError>
    readonly download: (
        key: string
    ) => Effect.Effect<Uint8Array | null, BackupDestinationError>
    readonly head: (
        key: string
    ) => Effect.Effect<S3ObjectMetadata | null, BackupDestinationError>
    readonly delete: (
        key: string
    ) => Effect.Effect<boolean, BackupDestinationError>
    readonly list: (
        prefix: string
    ) => Effect.Effect<S3ListedObject[], BackupDestinationError>
}

const HEALTH_TTL_MS = 15_000

/**
 * The S3-compatible half of both backup services.
 *
 * The config is resolved from the environment on every call (it is constant at
 * boot, and a test can swap the source). Health is cached briefly so a list
 * refresh does not issue a HEAD bucket per row. No method logs or returns the
 * access key, the secret key or the session token.
 */
export class BackupDestination extends Context.Service<
    BackupDestination,
    BackupDestinationShape
>()('runtime/BackupDestination') {
    static readonly live = class BackupDestinationImpl implements BackupDestinationShape {
        private client: S3Client | null = null
        private clientKey: string | null = null
        private health: {
            readonly checkedAt: number
            readonly status: BackupDestinationStatus
        } | null = null

        constructor(
            private readonly env: EnvService,
            private readonly http?: S3Fetch,
            private readonly now: () => number = () => Date.now()
        ) {}

        status(): ReturnType<BackupDestinationShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const resolved = resolveBackupDestination(this.env)
                if (resolved.kind !== 'configured') {
                    return resolved.status
                }
                if (
                    this.health !== null &&
                    this.now() - this.health.checkedAt < HEALTH_TTL_MS
                ) {
                    return this.health.status
                }
                const client = this.s3For(resolved.config)
                const health = yield* Effect.tryPromise({
                    try: () => client.checkHealth(),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                }).pipe(
                    Effect.catch((error) =>
                        Effect.succeed({
                            healthy: false as const,
                            reason: error.reason,
                        })
                    )
                )
                const status = withBackupDestinationHealth(
                    resolved.status,
                    health
                )
                this.health = { checkedAt: this.now(), status }
                return status
            })
        }

        upload(
            input: Parameters<BackupDestinationShape['upload']>[0]
        ): ReturnType<BackupDestinationShape['upload']> {
            return Effect.gen({ self: this }, function* () {
                const { config, client } = yield* this.requireClient()
                const object = yield* Effect.tryPromise({
                    try: () =>
                        client.putObject(input.key, input.body, {
                            contentType: input.contentType,
                            sha256: input.sha256,
                            ...(input.metadata === undefined
                                ? {}
                                : { metadata: input.metadata }),
                        }),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
                // Verification is a separate HEAD: a PUT response alone is not
                // proof that the object (and its checksum metadata) exists.
                const head = yield* Effect.tryPromise({
                    try: () => client.headObject(input.key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                }).pipe(Effect.catch(() => Effect.succeed(null)))
                return {
                    destination: backupDestinationLabel(config),
                    objectKey: object.key,
                    sizeBytes: object.sizeBytes ?? input.body.byteLength,
                    etag: object.etag,
                    uploadedAt: new Date(this.now()).toISOString(),
                    verification: verifyRemoteUpload({
                        expectedSizeBytes: input.body.byteLength,
                        expectedSha256: input.sha256,
                        head,
                    }),
                }
            })
        }

        download(key: string): ReturnType<BackupDestinationShape['download']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient()
                return yield* Effect.tryPromise({
                    try: () => client.getObject(key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                }).pipe(Effect.map((object) => object?.body ?? null))
            })
        }

        head(key: string): ReturnType<BackupDestinationShape['head']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient()
                return yield* Effect.tryPromise({
                    try: () => client.headObject(key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
            })
        }

        delete(key: string): ReturnType<BackupDestinationShape['delete']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient()
                return yield* Effect.tryPromise({
                    try: () => client.deleteObject(key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
            })
        }

        list(prefix: string): ReturnType<BackupDestinationShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient()
                return yield* Effect.tryPromise({
                    try: () => client.listObjects(prefix),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
            })
        }

        private requireClient(): Effect.Effect<
            {
                readonly config: BackupS3Config
                readonly client: S3Client
            },
            BackupDestinationError
        > {
            const resolved = resolveBackupDestination(this.env)
            if (resolved.kind !== 'configured') {
                return Effect.fail(
                    new BackupDestinationError(
                        resolved.kind === 'disabled'
                            ? 'The S3-compatible backup destination is not configured'
                            : resolved.reason
                    )
                )
            }
            return Effect.succeed({
                config: resolved.config,
                client: this.s3For(resolved.config),
            })
        }

        private s3For(config: BackupS3Config): S3Client {
            const key = [
                config.endpoint,
                config.region,
                config.bucket,
                config.prefix,
                String(config.forcePathStyle),
                config.credentials.accessKeyId,
                config.credentials.secretAccessKey,
                config.credentials.sessionToken ?? '',
            ].join('\u0000')
            if (this.client !== null && this.clientKey === key) {
                return this.client
            }
            this.client = createS3Client({
                endpoint: config.endpoint,
                region: config.region,
                bucket: config.bucket,
                prefix: config.prefix,
                forcePathStyle: config.forcePathStyle,
                credentials: config.credentials,
                ...(this.http === undefined ? {} : { fetch: this.http }),
            })
            this.clientKey = key
            return this.client
        }
    }
}
