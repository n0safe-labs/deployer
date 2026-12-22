import { Context, Effect } from 'effect'

import { createS3Client, type S3ClientConfig } from '@deployer/capabilities'

import {
    ADAPTER_TIMEOUT_MS,
    boundReason,
    defaultRegionFor,
    defaultSftpPort,
    dependencyMissing,
    isS3CompatibleKind,
    joinNfsPath,
    joinObjectKey,
    mapNfsProbeResult,
    nfsManualPath,
    s3ManualPath,
    sftpManualPath,
    validateNfsInput,
    validateS3Input,
    validateSftpInput,
    withAdapterTimeout,
} from './backup-destination-adapter.rules'
import { NodeNfsFsPort } from './node-nfs-fs.port'

import type {
    BackupDestinationAdapterDependencyMissing,
    BackupDestinationAdapterInput,
    BackupDestinationAdapterOptions,
    BackupDestinationAdapterTestResult,
    BackupDestinationAdapterUploadResult,
    BackupDestinationS3Client,
    BackupDestinationS3ClientFactory,
} from './backup-destination-adapter.types'

export type BackupDestinationAdapterShape = {
    readonly test: (
        input: BackupDestinationAdapterInput
    ) => Effect.Effect<BackupDestinationAdapterTestResult>
    readonly upload: (input: {
        readonly destination: BackupDestinationAdapterInput
        readonly objectKey: string
        readonly bodyBase64: string
        readonly sha256: string
    }) => Effect.Effect<BackupDestinationAdapterUploadResult>
}

function defaultS3Factory(
    options: BackupDestinationAdapterOptions
): BackupDestinationS3ClientFactory {
    return (config: S3ClientConfig): BackupDestinationS3Client =>
        createS3Client({
            ...config,
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        })
}

/**
 * The runtime side of managed backup destinations (I03 feature 4).
 *
 * ── REAL PROBES, NO FAKE SUCCESS ─────────────────────────────────────────────
 * S3/R2/B2/MinIO use the existing `@deployer/capabilities` SigV4 client (HEAD
 * bucket for test, PUT for upload). NFS probes the configured mount point and
 * writes to it through `node:fs/promises`. SFTP needs an SSH/SFTP client
 * dependency (`ssh2`) that this runtime does not ship; the live port is null, so
 * a probe/upload returns a typed `dependency_missing` naming `ssh2` and the
 * manual `sftp` command. Tests inject fake S3 fetch/factory, filesystem and SSH
 * ports through the constructor options.
 *
 * No method logs or returns a credential, and every failure reason is redacted
 * and bounded before it reaches an answer or ledger row.
 */
export class BackupDestinationAdapter extends Context.Service<
    BackupDestinationAdapter,
    BackupDestinationAdapterShape
>()('runtime/BackupDestinationAdapter') {
    static readonly live = class BackupDestinationAdapterImpl implements BackupDestinationAdapterShape {
        private readonly timeoutMs: number

        constructor(
            private readonly options: BackupDestinationAdapterOptions = {}
        ) {
            this.timeoutMs = options.timeoutMs ?? ADAPTER_TIMEOUT_MS
        }

        test(
            input: BackupDestinationAdapterInput
        ): ReturnType<BackupDestinationAdapterShape['test']> {
            return Effect.promise(() => this.runTest(input))
        }

        upload(
            input: Parameters<BackupDestinationAdapterShape['upload']>[0]
        ): ReturnType<BackupDestinationAdapterShape['upload']> {
            return Effect.promise(() => this.runUpload(input))
        }

        private now(): number {
            return this.options.now?.() ?? Date.now()
        }

        private safeReason(
            input: BackupDestinationAdapterInput,
            value: string
        ): string {
            let safe = value
            for (const secret of [
                input.credentials.secretAccessKey,
                input.credentials.sessionToken,
                input.credentials.password,
                input.credentials.privateKey,
                input.credentials.passphrase,
            ]) {
                if (typeof secret === 'string' && secret.length > 0) {
                    safe = safe.split(secret).join('[redacted]')
                }
            }
            return boundReason(safe)
        }

        private async runTest(
            input: BackupDestinationAdapterInput
        ): Promise<BackupDestinationAdapterTestResult> {
            if (isS3CompatibleKind(input.kind)) return this.testS3(input)
            if (input.kind === 'nfs') return this.testNfs(input)
            return this.testSftp(input)
        }

        private async runUpload(input: {
            readonly destination: BackupDestinationAdapterInput
            readonly objectKey: string
            readonly bodyBase64: string
            readonly sha256: string
        }): Promise<BackupDestinationAdapterUploadResult> {
            if (isS3CompatibleKind(input.destination.kind)) {
                return this.uploadS3(input)
            }
            if (input.destination.kind === 'nfs') return this.uploadNfs(input)
            return this.uploadSftp(input)
        }

        private s3ClientFor(
            input: BackupDestinationAdapterInput
        ):
            | { readonly client: BackupDestinationS3Client }
            | BackupDestinationAdapterDependencyMissing {
            const factory =
                this.options.s3ClientFactory === undefined
                    ? defaultS3Factory(this.options)
                    : this.options.s3ClientFactory
            if (factory === null) {
                return dependencyMissing({
                    dependency: '@deployer/capabilities S3 client',
                    manualPath: s3ManualPath(input),
                    reason: 'The S3-compatible client dependency is not available in this runtime.',
                })
            }
            const config: S3ClientConfig = {
                endpoint: input.endpoint?.trim() ?? '',
                region: input.region?.trim() ?? defaultRegionFor(input.kind),
                bucket: input.bucket?.trim() ?? '',
                credentials: {
                    accessKeyId: input.accessKeyId?.trim() ?? '',
                    secretAccessKey: input.credentials.secretAccessKey ?? '',
                    ...(input.credentials.sessionToken === undefined
                        ? {}
                        : { sessionToken: input.credentials.sessionToken }),
                },
                forcePathStyle: input.forcePathStyle ?? input.kind === 'minio',
                ...(this.options.fetch === undefined
                    ? {}
                    : { fetch: this.options.fetch }),
            }
            return { client: factory(config) }
        }

        private async testS3(
            input: BackupDestinationAdapterInput
        ): Promise<BackupDestinationAdapterTestResult> {
            const invalid = validateS3Input(input)
            if (invalid !== null) return { status: 'failed', reason: invalid }
            const selected = this.s3ClientFor(input)
            if ('status' in selected) return selected
            const startedAt = this.now()
            try {
                const health = await withAdapterTimeout(
                    selected.client.checkHealth(),
                    this.timeoutMs,
                    'S3 connection test'
                )
                if (health.healthy) {
                    return {
                        status: 'ok',
                        latencyMs: Math.max(0, this.now() - startedAt),
                    }
                }
                return {
                    status: 'failed',
                    reason: this.safeReason(input, health.reason),
                }
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: this.safeReason(
                        input,
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
        }

        private async testNfs(
            input: BackupDestinationAdapterInput
        ): Promise<BackupDestinationAdapterTestResult> {
            const invalid = validateNfsInput(input)
            if (invalid !== null) return { status: 'failed', reason: invalid }
            const fs =
                this.options.fs === undefined
                    ? new NodeNfsFsPort()
                    : this.options.fs
            if (fs === null) {
                return dependencyMissing({
                    dependency: 'node:fs/promises',
                    manualPath: nfsManualPath(input),
                    reason: 'The filesystem probe dependency is not available in this runtime.',
                })
            }
            const startedAt = this.now()
            try {
                const probe = await withAdapterTimeout(
                    fs.probe(input.mountPath?.trim() ?? ''),
                    this.timeoutMs,
                    'NFS mount probe'
                )
                return mapNfsProbeResult({
                    probe,
                    destination: input,
                    elapsedMs: Math.max(0, this.now() - startedAt),
                })
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: this.safeReason(
                        input,
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
        }

        private async testSftp(
            input: BackupDestinationAdapterInput
        ): Promise<BackupDestinationAdapterTestResult> {
            const invalid = validateSftpInput(input)
            if (invalid !== null) return { status: 'failed', reason: invalid }
            const ssh = this.options.ssh ?? null
            if (ssh === null) {
                return dependencyMissing({
                    dependency: 'ssh2 (SFTP transport)',
                    manualPath: sftpManualPath(input),
                    reason: 'This runtime has no ssh2/SFTP client dependency; test the destination with sftp manually.',
                })
            }
            const startedAt = this.now()
            try {
                const outcome = await withAdapterTimeout(
                    ssh.probe({
                        host: input.host?.trim() ?? '',
                        port: defaultSftpPort(input.port),
                        username: input.username?.trim() ?? '',
                        password: input.credentials.password ?? null,
                        privateKey: input.credentials.privateKey ?? null,
                        passphrase: input.credentials.passphrase ?? null,
                        remotePath: input.remotePath?.trim() ?? '/',
                        timeoutMs: this.timeoutMs,
                    }),
                    this.timeoutMs,
                    'SFTP connection test'
                )
                if (outcome.kind === 'ok') {
                    return {
                        status: 'ok',
                        latencyMs: Math.max(0, this.now() - startedAt),
                    }
                }
                if (outcome.kind === 'unavailable') {
                    return dependencyMissing({
                        dependency: outcome.dependency,
                        manualPath: outcome.manualPath,
                        reason: 'The SFTP transport dependency is not available in this runtime.',
                    })
                }
                return {
                    status: 'failed',
                    reason: this.safeReason(input, outcome.reason),
                }
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: this.safeReason(
                        input,
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
        }

        private async uploadS3(input: {
            readonly destination: BackupDestinationAdapterInput
            readonly objectKey: string
            readonly bodyBase64: string
            readonly sha256: string
        }): Promise<BackupDestinationAdapterUploadResult> {
            const invalid = validateS3Input(input.destination)
            if (invalid !== null) return { status: 'failed', reason: invalid }
            const selected = this.s3ClientFor(input.destination)
            if ('status' in selected) return selected
            let key: string
            try {
                key = joinObjectKey(input.destination.prefix, input.objectKey)
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: boundReason(
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
            const body = Buffer.from(input.bodyBase64, 'base64')
            if (body.byteLength === 0) {
                return {
                    status: 'failed',
                    reason: 'The archive body is empty.',
                }
            }
            try {
                const written = await withAdapterTimeout(
                    selected.client.putObject(key, body, {
                        contentType: 'application/octet-stream',
                        sha256: input.sha256,
                    }),
                    this.timeoutMs,
                    'S3 upload'
                )
                return {
                    status: 'ok',
                    objectKey: written.key,
                    sizeBytes: written.sizeBytes ?? body.byteLength,
                }
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: this.safeReason(
                        input.destination,
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
        }

        private async uploadNfs(input: {
            readonly destination: BackupDestinationAdapterInput
            readonly objectKey: string
            readonly bodyBase64: string
            readonly sha256: string
        }): Promise<BackupDestinationAdapterUploadResult> {
            const invalid = validateNfsInput(input.destination)
            if (invalid !== null) return { status: 'failed', reason: invalid }
            const fs =
                this.options.fs === undefined
                    ? new NodeNfsFsPort()
                    : this.options.fs
            if (fs === null) {
                return dependencyMissing({
                    dependency: 'node:fs/promises',
                    manualPath: nfsManualPath(input.destination),
                    reason: 'The filesystem write dependency is not available in this runtime.',
                })
            }
            const mountPath = input.destination.mountPath?.trim() ?? ''
            try {
                const probe = await withAdapterTimeout(
                    fs.probe(mountPath),
                    this.timeoutMs,
                    'NFS mount probe'
                )
                if (probe.kind !== 'ok') {
                    const mapped = mapNfsProbeResult({
                        probe,
                        destination: input.destination,
                        elapsedMs: 0,
                    })
                    if (mapped.status === 'dependency_missing') return mapped
                    if (mapped.status === 'failed') {
                        return { status: 'failed', reason: mapped.reason }
                    }
                    return {
                        status: 'failed',
                        reason: 'The NFS mount path is not usable.',
                    }
                }
                const path = joinNfsPath(
                    mountPath,
                    input.destination.remotePath ?? '',
                    input.objectKey
                )
                const body = Buffer.from(input.bodyBase64, 'base64')
                if (body.byteLength === 0) {
                    return {
                        status: 'failed',
                        reason: 'The archive body is empty.',
                    }
                }
                await withAdapterTimeout(
                    fs.writeFile(path, body),
                    this.timeoutMs,
                    'NFS upload'
                )
                return {
                    status: 'ok',
                    objectKey: path,
                    sizeBytes: body.byteLength,
                }
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: this.safeReason(
                        input.destination,
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
        }

        private async uploadSftp(input: {
            readonly destination: BackupDestinationAdapterInput
            readonly objectKey: string
            readonly bodyBase64: string
            readonly sha256: string
        }): Promise<BackupDestinationAdapterUploadResult> {
            const invalid = validateSftpInput(input.destination)
            if (invalid !== null) return { status: 'failed', reason: invalid }
            const ssh = this.options.ssh ?? null
            if (ssh === null) {
                return dependencyMissing({
                    dependency: 'ssh2 (SFTP transport)',
                    manualPath: sftpManualPath(input.destination),
                    reason: 'This runtime has no ssh2/SFTP client dependency; upload the archive with sftp manually.',
                })
            }
            const body = Buffer.from(input.bodyBase64, 'base64')
            if (body.byteLength === 0) {
                return {
                    status: 'failed',
                    reason: 'The archive body is empty.',
                }
            }
            const remotePath = input.destination.remotePath?.trim() ?? '/'
            const target = `${remotePath.replace(/\/+$/, '')}/${input.objectKey.replace(/^\/+/, '')}`
            try {
                const outcome = await withAdapterTimeout(
                    ssh.upload({
                        host: input.destination.host?.trim() ?? '',
                        port: defaultSftpPort(input.destination.port),
                        username: input.destination.username?.trim() ?? '',
                        password:
                            input.destination.credentials.password ?? null,
                        privateKey:
                            input.destination.credentials.privateKey ?? null,
                        passphrase:
                            input.destination.credentials.passphrase ?? null,
                        remotePath,
                        objectKey: input.objectKey,
                        body,
                        timeoutMs: this.timeoutMs,
                    }),
                    this.timeoutMs,
                    'SFTP upload'
                )
                if (outcome.kind === 'ok') {
                    return {
                        status: 'ok',
                        objectKey: target,
                        sizeBytes: body.byteLength,
                    }
                }
                if (outcome.kind === 'unavailable') {
                    return dependencyMissing({
                        dependency: outcome.dependency,
                        manualPath: outcome.manualPath,
                        reason: 'The SFTP transport dependency is not available in this runtime.',
                    })
                }
                return {
                    status: 'failed',
                    reason: this.safeReason(input.destination, outcome.reason),
                }
            } catch (cause) {
                return {
                    status: 'failed',
                    reason: this.safeReason(
                        input.destination,
                        cause instanceof Error ? cause.message : String(cause)
                    ),
                }
            }
        }
    }
}
