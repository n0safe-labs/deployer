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
    type BackupDestinationKind,
    type BackupS3Config,
    type RemoteVerification,
} from './backup-destination.rules'

export { type BackupDestinationKind } from './backup-destination.rules'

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
    /**
     * Never fails: a missing/misconfigured/unreachable destination is data.
     * `kind` selects the independent primary or secondary configuration.
     */
    readonly status: (
        kind?: BackupDestinationKind
    ) => Effect.Effect<BackupDestinationStatus>
    /** The optional replica's own configured/healthy state. */
    readonly secondaryStatus: () => Effect.Effect<BackupDestinationStatus>
    readonly upload: (
        input: {
            readonly key: string
            readonly body: Uint8Array
            readonly sha256: string
            readonly contentType: string
            readonly metadata?: Readonly<Record<string, string>>
        },
        kind?: BackupDestinationKind
    ) => Effect.Effect<BackupUploadResult, BackupDestinationError>
    readonly download: (
        key: string,
        kind?: BackupDestinationKind
    ) => Effect.Effect<Uint8Array | null, BackupDestinationError>
    readonly head: (
        key: string,
        kind?: BackupDestinationKind
    ) => Effect.Effect<S3ObjectMetadata | null, BackupDestinationError>
    readonly delete: (
        key: string,
        kind?: BackupDestinationKind
    ) => Effect.Effect<boolean, BackupDestinationError>
    readonly list: (
        prefix: string,
        kind?: BackupDestinationKind
    ) => Effect.Effect<S3ListedObject[], BackupDestinationError>
}

const HEALTH_TTL_MS = 15_000

/**
 * The S3-compatible half of both backup services.
 *
 * The config is resolved from the environment on every call (it is constant at
 * boot, and a test can swap the source). Health is cached briefly per
 * destination so a list refresh does not issue a HEAD bucket per row. The
 * secondary is independent: a missing or invalid secondary never disables the
 * primary, and each has its own client and health cache. No method logs or
 * returns the access key, the secret key or the session token.
 */
export class BackupDestination extends Context.Service<
    BackupDestination,
    BackupDestinationShape
>()('runtime/BackupDestination') {
    static readonly live = class BackupDestinationImpl implements BackupDestinationShape {
        private readonly clients = new Map<string, S3Client>()
        private readonly health = new Map<
            BackupDestinationKind,
            {
                readonly configKey: string
                readonly checkedAt: number
                readonly status: BackupDestinationStatus
            }
        >()

        constructor(
            private readonly env: EnvService,
            private readonly http?: S3Fetch,
            private readonly now: () => number = () => Date.now()
        ) {}

        status(
            kind: BackupDestinationKind = 'primary'
        ): ReturnType<BackupDestinationShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const resolved = resolveBackupDestination(this.env, kind)
                if (resolved.kind !== 'configured') {
                    return resolved.status
                }
                const configKey = this.configKey(resolved.config)
                const cached = this.health.get(kind)
                if (
                    cached?.configKey === configKey &&
                    this.now() - cached.checkedAt < HEALTH_TTL_MS
                ) {
                    return cached.status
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
                this.health.set(kind, {
                    configKey,
                    checkedAt: this.now(),
                    status,
                })
                return status
            })
        }

        secondaryStatus(): ReturnType<
            BackupDestinationShape['secondaryStatus']
        > {
            return this.status('secondary')
        }

        upload(
            input: Parameters<BackupDestinationShape['upload']>[0],
            kind: BackupDestinationKind = 'primary'
        ): ReturnType<BackupDestinationShape['upload']> {
            return Effect.gen({ self: this }, function* () {
                const { config, client } = yield* this.requireClient(kind)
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

        download(
            key: string,
            kind: BackupDestinationKind = 'primary'
        ): ReturnType<BackupDestinationShape['download']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient(kind)
                return yield* Effect.tryPromise({
                    try: () => client.getObject(key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                }).pipe(Effect.map((object) => object?.body ?? null))
            })
        }

        head(
            key: string,
            kind: BackupDestinationKind = 'primary'
        ): ReturnType<BackupDestinationShape['head']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient(kind)
                return yield* Effect.tryPromise({
                    try: () => client.headObject(key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
            })
        }

        delete(
            key: string,
            kind: BackupDestinationKind = 'primary'
        ): ReturnType<BackupDestinationShape['delete']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient(kind)
                return yield* Effect.tryPromise({
                    try: () => client.deleteObject(key),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
            })
        }

        list(
            prefix: string,
            kind: BackupDestinationKind = 'primary'
        ): ReturnType<BackupDestinationShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const { client } = yield* this.requireClient(kind)
                return yield* Effect.tryPromise({
                    try: () => client.listObjects(prefix),
                    catch: (cause) =>
                        new BackupDestinationError(
                            safeBackupRemoteError(cause)
                        ),
                })
            })
        }

        private requireClient(kind: BackupDestinationKind): Effect.Effect<
            {
                readonly config: BackupS3Config
                readonly client: S3Client
            },
            BackupDestinationError
        > {
            const resolved = resolveBackupDestination(this.env, kind)
            if (resolved.kind !== 'configured') {
                return Effect.fail(
                    new BackupDestinationError(
                        resolved.kind === 'disabled'
                            ? `The ${kind} S3-compatible backup destination is not configured`
                            : resolved.reason
                    )
                )
            }
            return Effect.succeed({
                config: resolved.config,
                client: this.s3For(resolved.config),
            })
        }

        private configKey(config: BackupS3Config): string {
            return [
                config.endpoint,
                config.region,
                config.bucket,
                config.prefix,
                String(config.forcePathStyle),
                config.credentials.accessKeyId,
                config.credentials.secretAccessKey,
                config.credentials.sessionToken ?? '',
            ].join('\u0000')
        }

        private s3For(config: BackupS3Config): S3Client {
            const key = this.configKey(config)
            const existing = this.clients.get(key)
            if (existing !== undefined) return existing
            const client = createS3Client({
                endpoint: config.endpoint,
                region: config.region,
                bucket: config.bucket,
                prefix: config.prefix,
                forcePathStyle: config.forcePathStyle,
                credentials: config.credentials,
                ...(this.http === undefined ? {} : { fetch: this.http }),
            })
            this.clients.set(key, client)
            return client
        }
    }
}
