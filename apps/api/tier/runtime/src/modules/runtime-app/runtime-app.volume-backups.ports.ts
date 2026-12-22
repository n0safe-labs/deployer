import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
    access,
    chmod,
    cp,
    lstat,
    mkdir,
    mkdtemp,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    statfs,
    writeFile,
} from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, parse as parsePath, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gzip, gunzip, zstdCompress, zstdDecompress } from 'node:zlib'

import { Context, Effect, Option } from 'effect'
import { and, eq } from 'drizzle-orm'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type {
    RuntimeVolumeBackupCompression,
    RuntimeVolumeBackupDestination,
    RuntimeVolumeBackupProvider,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    BackupDestination,
    type BackupDestinationShape,
} from '../../core/backup/backup-destination/backup-destination.service'
import { RuntimeAppG03Error } from './runtime-app.g03.errors'
import {
    backupConflict,
    backupPrecondition,
    backupUnavailable,
    invalidBackupArgument,
} from './runtime-app.volume-backups.errors'
import {
    DRILL_TARGET_MANUAL_PATH,
    VOLUME_BACKUP_S3_MANUAL_PATH,
    VOLUME_BACKUP_STORE_MANUAL_PATH,
    VOLUME_SOURCE_MANUAL_PATH,
    VOLUME_STATE_MANUAL_PATH,
} from './runtime-app.volume-backups.rules'

const gzipAsync = promisify(gzip)
const gunzipAsync = promisify(gunzip)
const zstdCompressAsync = promisify(zstdCompress)
const zstdDecompressAsync = promisify(zstdDecompress)

export type VolumeBackupArtifactRef = {
    readonly backupId: string
    readonly volumeName: string
    readonly provider: RuntimeVolumeBackupProvider
    readonly destination: RuntimeVolumeBackupDestination
    readonly compression: RuntimeVolumeBackupCompression
    readonly storageLocation: string
    readonly credentialRef: string | null
    readonly checksum: string | null
    readonly manifest: Record<string, unknown>
}

export type VolumeBackupStoreCreateInput = {
    readonly backupId: string
    readonly volumeName: string
    readonly sourcePath: string
    readonly compression: RuntimeVolumeBackupCompression
    readonly destination: RuntimeVolumeBackupDestination
    readonly provider: RuntimeVolumeBackupProvider
}

export type VolumeBackupStoreCreateResult = {
    readonly sizeBytes: number
    readonly checksum: string
    readonly storageLocation: string
    readonly credentialRef: string | null
    readonly manifest: Record<string, unknown>
}

export type VolumeBackupStoreRestoreResult = {
    readonly restoredAt: Date
    readonly restoredFileCount: number
}

export type VolumeBackupStoreDrillResult = {
    readonly checksumVerified: boolean
    readonly manifestValid: boolean
    readonly restoredFileCount: number | null
    readonly message: string
}

export type RuntimeVolumeBackupStoreShape = {
    readonly create: (
        input: VolumeBackupStoreCreateInput
    ) => Effect.Effect<VolumeBackupStoreCreateResult, RuntimeAppG03Error>
    readonly restore: (
        input: VolumeBackupArtifactRef & { readonly targetPath: string }
    ) => Effect.Effect<VolumeBackupStoreRestoreResult, RuntimeAppG03Error>
    readonly drill: (
        input: VolumeBackupArtifactRef
    ) => Effect.Effect<VolumeBackupStoreDrillResult, RuntimeAppG03Error>
    readonly delete: (
        input: VolumeBackupArtifactRef
    ) => Effect.Effect<void, RuntimeAppG03Error>
}

export class RuntimeVolumeBackupStorePort extends Context.Service<
    RuntimeVolumeBackupStorePort,
    RuntimeVolumeBackupStoreShape
>()('runtime/RuntimeVolumeBackupStorePort') {}

export type RuntimeVolumeBackupStoreOptions = {
    readonly baseDir?: string
    readonly env?: Readonly<Record<string, string | undefined>>
}

function extensionFor(compression: RuntimeVolumeBackupCompression): string {
    switch (compression) {
        case 'none':
            return '.tar'
        case 'gzip':
            return '.tar.gz'
        case 'zstd':
            return '.tar.zst'
    }
}

function safeArtifactId(backupId: string): string {
    if (
        backupId.trim() === '' ||
        backupId.includes('/') ||
        backupId.includes('\\') ||
        backupId.includes('\0') ||
        backupId === '.' ||
        backupId === '..'
    ) {
        throw invalidBackupArgument(
            'invalid_backup_id',
            'Volume backup id is invalid'
        )
    }
    return backupId
}

function localLocation(
    backupId: string,
    compression: RuntimeVolumeBackupCompression
): string {
    return `local:volume-backups/${safeArtifactId(backupId)}${extensionFor(compression)}`
}

function s3Key(
    backupId: string,
    compression: RuntimeVolumeBackupCompression
): string {
    return `volume-backups/${safeArtifactId(backupId)}${extensionFor(compression)}`
}

function localFilePath(
    baseDir: string,
    backupId: string,
    compression: RuntimeVolumeBackupCompression
): string {
    return join(
        baseDir,
        `${safeArtifactId(backupId)}${extensionFor(compression)}`
    )
}

function sha256Hex(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex')
}

type TarRunResult = {
    readonly code: number
    readonly stderr: string
    readonly spawnError: boolean
}

function runTar(args: readonly string[]): Promise<TarRunResult> {
    return new Promise((resolvePromise) => {
        let settled = false
        const done = (result: TarRunResult) => {
            if (settled) return
            settled = true
            resolvePromise(result)
        }
        let child: ReturnType<typeof spawn>
        try {
            child = spawn('tar', [...args], {
                stdio: ['ignore', 'ignore', 'pipe'],
            })
        } catch (cause) {
            done({
                code: -1,
                stderr: cause instanceof Error ? cause.message : '',
                spawnError: true,
            })
            return
        }
        let stderr = ''
        child.stderr?.on('data', (chunk: Buffer | string) => {
            stderr += String(chunk)
        })
        child.on('error', (error) => {
            done({ code: -1, stderr: error.message, spawnError: true })
        })
        child.on('close', (code) => {
            done({ code: code ?? -1, stderr, spawnError: false })
        })
    })
}

async function walkStats(
    root: string
): Promise<{ readonly files: number; readonly bytes: number }> {
    let files = 0
    let bytes = 0
    const visit = async (dir: string): Promise<void> => {
        const entries = await readdir(dir, { withFileTypes: true })
        for (const entry of entries) {
            const entryPath = join(dir, entry.name)
            if (entry.isDirectory()) {
                await visit(entryPath)
                continue
            }
            const info = await lstat(entryPath)
            files += 1
            if (info.isFile()) bytes += info.size
        }
    }
    await visit(root)
    return { files, bytes }
}

async function compressBytes(
    raw: Buffer,
    compression: RuntimeVolumeBackupCompression
): Promise<Buffer> {
    if (compression === 'none') return raw
    try {
        if (compression === 'gzip') {
            return await gzipAsync(raw)
        }
        return await zstdCompressAsync(raw)
    } catch {
        throw backupPrecondition(
            'unsupported_compression',
            `Compression '${compression}' is unavailable in this runtime`,
            {
                dependency: 'volume-backup-store',
                manualPath: 'Use compression gzip or none',
            }
        )
    }
}

async function decompressBytes(
    bytes: Buffer,
    compression: RuntimeVolumeBackupCompression
): Promise<Buffer> {
    try {
        if (compression === 'none') return bytes
        if (compression === 'gzip') return await gunzipAsync(bytes)
        return await zstdDecompressAsync(bytes)
    } catch {
        throw backupPrecondition(
            'volume_source_unavailable',
            'The backup artifact could not be decompressed',
            {
                dependency: 'volume-backup-store',
                manualPath: VOLUME_SOURCE_MANUAL_PATH,
            }
        )
    }
}

async function packageSource(
    sourcePath: string,
    compression: RuntimeVolumeBackupCompression
): Promise<{
    readonly bytes: Buffer
    readonly checksum: string
    readonly manifest: Record<string, unknown>
}> {
    let sourceInfo
    try {
        sourceInfo = await stat(sourcePath)
    } catch {
        throw backupPrecondition(
            'volume_source_unavailable',
            'The workload volume mount is unavailable',
            {
                dependency: 'volume-mount',
                manualPath: VOLUME_SOURCE_MANUAL_PATH,
            }
        )
    }
    if (!sourceInfo.isDirectory()) {
        throw backupPrecondition(
            'volume_source_unavailable',
            'The workload volume mount is not a directory',
            {
                dependency: 'volume-mount',
                manualPath: VOLUME_SOURCE_MANUAL_PATH,
            }
        )
    }
    let stats: { readonly files: number; readonly bytes: number }
    try {
        stats = await walkStats(sourcePath)
    } catch {
        throw backupPrecondition(
            'volume_source_unavailable',
            'The workload volume mount could not be read',
            {
                dependency: 'volume-mount',
                manualPath: VOLUME_SOURCE_MANUAL_PATH,
            }
        )
    }
    const workDir = await mkdtemp(join(tmpdir(), 'deployer-volume-pack-'))
    try {
        await chmod(workDir, 0o700)
        const rawTar = join(workDir, 'volume.tar')
        const tarResult = await runTar(['-cf', rawTar, '-C', sourcePath, '.'])
        if (tarResult.spawnError) {
            throw backupPrecondition(
                'volume_backup_store_unavailable',
                'The runtime cannot execute tar to package the volume',
                {
                    dependency: 'tar',
                    manualPath: 'Install tar in the runtime image',
                }
            )
        }
        if (tarResult.code !== 0) {
            throw backupPrecondition(
                'volume_source_unavailable',
                'The workload volume could not be packaged',
                {
                    dependency: 'volume-mount',
                    manualPath: VOLUME_SOURCE_MANUAL_PATH,
                }
            )
        }
        await chmod(rawTar, 0o600)
        const raw = await readFile(rawTar)
        const bytes = await compressBytes(raw, compression)
        const checksum = sha256Hex(bytes)
        return {
            bytes,
            checksum,
            manifest: {
                format: 'tar',
                compression,
                fileCount: stats.files,
                sourceBytes: stats.bytes,
                artifactBytes: bytes.byteLength,
            },
        }
    } finally {
        await rm(workDir, { recursive: true, force: true }).catch(
            () => undefined
        )
    }
}

async function extractArchive(
    bytes: Buffer,
    compression: RuntimeVolumeBackupCompression,
    destination: string
): Promise<{ readonly ok: boolean; readonly fileCount: number }> {
    const raw = await decompressBytes(bytes, compression)
    const workDir = await mkdtemp(join(tmpdir(), 'deployer-volume-extract-'))
    try {
        await chmod(workDir, 0o700)
        const rawTar = join(workDir, 'volume.tar')
        await writeFile(rawTar, raw, { mode: 0o600 })
        await chmod(rawTar, 0o600)
        const result = await runTar(['-xf', rawTar, '-C', destination])
        if (result.code !== 0) {
            return { ok: false, fileCount: 0 }
        }
        const stats = await walkStats(destination)
        return { ok: true, fileCount: stats.files }
    } finally {
        await rm(workDir, { recursive: true, force: true }).catch(
            () => undefined
        )
    }
}

function checksumMatches(
    bytes: Uint8Array,
    artifact: Pick<VolumeBackupArtifactRef, 'checksum'>
): boolean {
    return (
        typeof artifact.checksum === 'string' &&
        artifact.checksum.length > 0 &&
        sha256Hex(bytes) === artifact.checksum
    )
}

function assertChecksum(
    bytes: Uint8Array,
    artifact: Pick<VolumeBackupArtifactRef, 'checksum' | 'backupId'>
): void {
    if (!checksumMatches(bytes, artifact)) {
        throw backupConflict(
            'checksum_mismatch',
            'Backup artifact checksum does not match the recorded checksum',
            {
                backupId: artifact.backupId,
                dependency: 'volume-backup-store',
            }
        )
    }
}

function manifestLooksValid(
    artifact: Pick<VolumeBackupArtifactRef, 'manifest' | 'volumeName'>,
    restoredFileCount: number
): boolean {
    const manifest = artifact.manifest
    if (
        typeof manifest !== 'object' ||
        manifest === null ||
        Array.isArray(manifest)
    ) {
        return false
    }
    if (
        typeof manifest.volumeName === 'string' &&
        manifest.volumeName !== '' &&
        manifest.volumeName !== artifact.volumeName
    ) {
        return false
    }
    if (
        typeof manifest.fileCount === 'number' &&
        manifest.fileCount !== restoredFileCount
    ) {
        return false
    }
    return true
}

function mapUnknownBackupError(
    cause: unknown,
    fallbackReason = 'volume_backup_store_unavailable'
): RuntimeAppG03Error {
    if (cause instanceof RuntimeAppG03Error) return cause
    return backupUnavailable(fallbackReason, 'Volume backup store failed', {
        dependency: 'volume-backup-store',
        manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
    })
}

function isValidBaseDir(baseDir: string): string {
    if (baseDir.trim() === '') {
        throw backupPrecondition(
            'volume_backup_store_unavailable',
            'The volume backup store is not configured',
            {
                dependency: 'volume-backup-store',
                manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
            }
        )
    }
    return resolve(baseDir)
}

async function ensureWritableBaseDir(baseDir: string): Promise<string> {
    const dir = isValidBaseDir(baseDir)
    try {
        await mkdir(dir, { recursive: true, mode: 0o700 })
        await chmod(dir, 0o700)
        const info = await stat(dir)
        if (!info.isDirectory()) throw new Error('not a directory')
        await access(dir, fsConstants.W_OK)
        return dir
    } catch {
        throw backupPrecondition(
            'volume_backup_store_unavailable',
            'The volume backup store directory is unavailable',
            {
                dependency: 'volume-backup-store',
                manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
            }
        )
    }
}

async function checkCapacity(
    baseDir: string,
    requiredBytes: number
): Promise<void> {
    try {
        const stats = await statfs(baseDir)
        const freeBytes = Number(stats.bavail) * Number(stats.bsize)
        if (
            Number.isFinite(freeBytes) &&
            freeBytes >= 0 &&
            requiredBytes > freeBytes
        ) {
            throw backupPrecondition(
                'insufficient_capacity',
                'The backup destination does not have enough free space',
                {
                    requiredBytes,
                    freeBytes,
                    dependency: 'volume-backup-store',
                    manualPath:
                        'Free disk space on the backup destination and retry',
                }
            )
        }
    } catch (cause) {
        if (cause instanceof RuntimeAppG03Error) throw cause
    }
}

export class RuntimeVolumeBackupStoreLive implements RuntimeVolumeBackupStoreShape {
    private readonly options: RuntimeVolumeBackupStoreOptions

    constructor(options: RuntimeVolumeBackupStoreOptions = {}) {
        this.options = options
    }

    private baseDir(): string | undefined {
        if (this.options.baseDir !== undefined) return this.options.baseDir
        if (this.options.env !== undefined) {
            return this.options.env.RUNTIME_APP_VOLUME_BACKUP_DIR
        }
        return process.env.RUNTIME_APP_VOLUME_BACKUP_DIR
    }

    private async requireLocalBaseDir(): Promise<string> {
        const configured = this.baseDir()
        if (configured === undefined) {
            throw backupPrecondition(
                'volume_backup_store_unavailable',
                'The volume backup store is not configured',
                {
                    dependency: 'volume-backup-store',
                    manualPath: VOLUME_BACKUP_STORE_MANUAL_PATH,
                }
            )
        }
        return ensureWritableBaseDir(configured)
    }

    private async readLocalArtifact(
        baseDir: string,
        artifact: VolumeBackupArtifactRef
    ): Promise<Buffer> {
        const file = localFilePath(
            baseDir,
            artifact.backupId,
            artifact.compression
        )
        try {
            return await readFile(file)
        } catch {
            throw backupPrecondition(
                'volume_source_unavailable',
                'The persisted backup artifact is missing from the store',
                {
                    dependency: 'volume-backup-store',
                    manualPath:
                        'Ensure the persisted backup artifact exists in the configured store',
                }
            )
        }
    }

    private createLocal(
        input: VolumeBackupStoreCreateInput
    ): Effect.Effect<VolumeBackupStoreCreateResult, RuntimeAppG03Error> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const baseDir = await this.requireLocalBaseDir()
                const sourcePath = resolve(input.sourcePath)
                const sourceStats = await stat(sourcePath).catch(() => null)
                if (sourceStats === null || !sourceStats.isDirectory()) {
                    throw backupPrecondition(
                        'volume_source_unavailable',
                        'The workload volume mount is unavailable',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                }
                const walked = await walkStats(sourcePath).catch(() => null)
                if (walked === null) {
                    throw backupPrecondition(
                        'volume_source_unavailable',
                        'The workload volume mount could not be read',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                }
                await checkCapacity(baseDir, walked.bytes)
                const packaged = await packageSource(
                    sourcePath,
                    input.compression
                )
                const file = localFilePath(
                    baseDir,
                    input.backupId,
                    input.compression
                )
                const tempFile = `${file}.${process.pid}.${Date.now()}.tmp`
                try {
                    await writeFile(tempFile, packaged.bytes, {
                        mode: 0o600,
                    })
                    await chmod(tempFile, 0o600)
                    await rename(tempFile, file)
                } catch (cause) {
                    await rm(tempFile, { force: true }).catch(() => undefined)
                    throw cause
                }
                return {
                    sizeBytes: packaged.bytes.byteLength,
                    checksum: packaged.checksum,
                    storageLocation: localLocation(
                        input.backupId,
                        input.compression
                    ),
                    credentialRef: null,
                    manifest: packaged.manifest,
                }
            },
            catch: (cause) => mapUnknownBackupError(cause),
        })
    }

    private createS3(
        input: VolumeBackupStoreCreateInput
    ): Effect.Effect<VolumeBackupStoreCreateResult, RuntimeAppG03Error, never> {
        return Effect.gen({ self: this }, function* () {
            const destination = yield* Effect.serviceOption(BackupDestination)
            if (Option.isNone(destination)) {
                return yield* Effect.fail(
                    backupPrecondition(
                        'volume_backup_store_unavailable',
                        'The S3-compatible backup destination is not configured',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                        }
                    )
                )
            }
            const packaged = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await packageSource(
                        input.sourcePath,
                        input.compression
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: (cause) => mapUnknownBackupError(cause),
            })
            const key = s3Key(input.backupId, input.compression)
            const upload = yield* (destination.value as BackupDestinationShape)
                .upload({
                    key,
                    body: packaged.bytes,
                    sha256: packaged.checksum,
                    contentType:
                        input.compression === 'gzip'
                            ? 'application/gzip'
                            : 'application/octet-stream',
                    metadata: {
                        backupId: input.backupId,
                        volumeName: input.volumeName,
                        compression: input.compression,
                    },
                })
                .pipe(
                    Effect.mapError(() =>
                        backupPrecondition(
                            'volume_backup_store_unavailable',
                            'The S3-compatible backup destination is unavailable',
                            {
                                dependency: 'volume-backup-store',
                                manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                            }
                        )
                    )
                )
            return {
                sizeBytes: packaged.bytes.byteLength,
                checksum: packaged.checksum,
                storageLocation: `s3:${key}`,
                credentialRef:
                    upload.destination === undefined
                        ? null
                        : 'backup-destination:primary',
                manifest: packaged.manifest,
            }
        })
    }

    create(
        input: VolumeBackupStoreCreateInput
    ): ReturnType<RuntimeVolumeBackupStoreShape['create']> {
        if (input.destination === 's3') {
            return this.createS3(input)
        }
        return this.createLocal(input)
    }

    private readS3(
        artifact: VolumeBackupArtifactRef
    ): Effect.Effect<Buffer, RuntimeAppG03Error> {
        return Effect.gen(function* () {
            const destination = yield* Effect.serviceOption(BackupDestination)
            if (Option.isNone(destination)) {
                return yield* Effect.fail(
                    backupPrecondition(
                        'volume_backup_store_unavailable',
                        'The S3-compatible backup destination is not configured',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                        }
                    )
                )
            }
            const key = s3Key(artifact.backupId, artifact.compression)
            const bytes = yield* (destination.value as BackupDestinationShape)
                .download(key)
                .pipe(
                    Effect.mapError(() =>
                        backupUnavailable(
                            'volume_backup_store_unavailable',
                            'The S3-compatible backup destination is unavailable',
                            {
                                dependency: 'volume-backup-store',
                                manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                            }
                        )
                    )
                )
            if (bytes === null) {
                return yield* Effect.fail(
                    backupPrecondition(
                        'volume_source_unavailable',
                        'The persisted backup artifact is missing from the store',
                        {
                            dependency: 'volume-backup-store',
                            manualPath:
                                'Ensure the persisted backup artifact exists in the configured store',
                        }
                    )
                )
            }
            return Buffer.from(bytes)
        })
    }

    private restoreLocal(
        input: VolumeBackupArtifactRef & { readonly targetPath: string }
    ): Effect.Effect<VolumeBackupStoreRestoreResult, RuntimeAppG03Error> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const baseDir = await this.requireLocalBaseDir()
                const bytes = await this.readLocalArtifact(baseDir, input)
                assertChecksum(bytes, input)
                const targetPath = resolve(input.targetPath)
                const root = parsePath(targetPath).root
                if (targetPath === root || targetPath === baseDir) {
                    throw backupPrecondition(
                        'volume_source_unavailable',
                        'The restore target path is unsafe',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                }
                const targetInfo = await stat(targetPath).catch(() => null)
                if (targetInfo === null || !targetInfo.isDirectory()) {
                    throw backupPrecondition(
                        'volume_source_unavailable',
                        'The restore target mount is unavailable',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                }
                const parent = dirname(targetPath)
                let staging: string
                try {
                    staging = await mkdtemp(join(parent, '.volume-restore-'))
                    await chmod(staging, 0o700)
                } catch {
                    throw backupPrecondition(
                        'volume_source_unavailable',
                        'The restore target is not writable',
                        {
                            dependency: 'volume-mount',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                }
                try {
                    const extracted = await extractArchive(
                        bytes,
                        input.compression,
                        staging
                    )
                    if (!extracted.ok) {
                        throw backupPrecondition(
                            'volume_source_unavailable',
                            'The backup artifact could not be extracted',
                            {
                                dependency: 'volume-backup-store',
                                manualPath: VOLUME_SOURCE_MANUAL_PATH,
                            }
                        )
                    }
                    const existing = await readdir(targetPath)
                    for (const entry of existing) {
                        await rm(join(targetPath, entry), {
                            recursive: true,
                            force: true,
                        })
                    }
                    const stagedEntries = await readdir(staging)
                    for (const entry of stagedEntries) {
                        const from = join(staging, entry)
                        const to = join(targetPath, entry)
                        try {
                            await rename(from, to)
                        } catch {
                            await cp(from, to, { recursive: true })
                        }
                    }
                    return {
                        restoredAt: new Date(),
                        restoredFileCount: extracted.fileCount,
                    }
                } finally {
                    await rm(staging, { recursive: true, force: true }).catch(
                        () => undefined
                    )
                }
            },
            catch: (cause) => mapUnknownBackupError(cause),
        })
    }

    private restoreS3(
        input: VolumeBackupArtifactRef & { readonly targetPath: string }
    ): Effect.Effect<VolumeBackupStoreRestoreResult, RuntimeAppG03Error> {
        return Effect.gen(function* () {
            const bytes = yield* readS3Effect(input)
            return yield* restoreBytesToTarget(bytes, input, input.targetPath)
        })
    }

    restore(
        input: VolumeBackupArtifactRef & { readonly targetPath: string }
    ): ReturnType<RuntimeVolumeBackupStoreShape['restore']> {
        if (input.destination === 's3') {
            return this.restoreS3(input)
        }
        return this.restoreLocal(input)
    }

    private drillLocal(
        input: VolumeBackupArtifactRef
    ): Effect.Effect<VolumeBackupStoreDrillResult, RuntimeAppG03Error> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const baseDir = await this.requireLocalBaseDir()
                const bytes = await this.readLocalArtifact(baseDir, input)
                assertChecksum(bytes, input)
                let workDir: string
                try {
                    workDir = await mkdtemp(
                        join(tmpdir(), 'deployer-volume-drill-')
                    )
                    await chmod(workDir, 0o700)
                } catch {
                    throw backupPrecondition(
                        'drill_target_unavailable',
                        'The drill target directory is unavailable',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: DRILL_TARGET_MANUAL_PATH,
                        }
                    )
                }
                try {
                    const extracted = await extractArchive(
                        bytes,
                        input.compression,
                        workDir
                    )
                    if (!extracted.ok) {
                        return {
                            checksumVerified: true,
                            manifestValid: false,
                            restoredFileCount: null,
                            message:
                                'The backup archive could not be extracted for the drill',
                        }
                    }
                    const manifestValid = manifestLooksValid(
                        input,
                        extracted.fileCount
                    )
                    return {
                        checksumVerified: true,
                        manifestValid,
                        restoredFileCount: extracted.fileCount,
                        message: manifestValid
                            ? `Restore drill extracted ${String(extracted.fileCount)} files into an isolated directory; the live volume was not touched`
                            : 'The restored archive does not match the recorded backup manifest',
                    }
                } finally {
                    await rm(workDir, { recursive: true, force: true }).catch(
                        () => undefined
                    )
                }
            },
            catch: (cause) => mapUnknownBackupError(cause),
        })
    }

    private drillS3(
        input: VolumeBackupArtifactRef
    ): Effect.Effect<VolumeBackupStoreDrillResult, RuntimeAppG03Error> {
        return Effect.gen(function* () {
            const bytes = yield* readS3Effect(input)
            assertChecksum(bytes, input)
            let workDir: string
            try {
                workDir = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const dir = await mkdtemp(
                            join(tmpdir(), 'deployer-volume-drill-')
                        )
                        await chmod(dir, 0o700)
                        return dir
                    },
                    catch: () =>
                        backupPrecondition(
                            'drill_target_unavailable',
                            'The drill target directory is unavailable',
                            {
                                dependency: 'volume-backup-store',
                                manualPath: DRILL_TARGET_MANUAL_PATH,
                            }
                        ),
                })
            } catch (cause) {
                return yield* Effect.fail(mapUnknownBackupError(cause))
            }
            try {
                const extracted = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await extractArchive(
                            bytes,
                            input.compression,
                            workDir
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) => mapUnknownBackupError(cause),
                })
                if (!extracted.ok) {
                    return {
                        checksumVerified: true,
                        manifestValid: false,
                        restoredFileCount: null,
                        message:
                            'The backup archive could not be extracted for the drill',
                    }
                }
                const manifestValid = manifestLooksValid(
                    input,
                    extracted.fileCount
                )
                return {
                    checksumVerified: true,
                    manifestValid,
                    restoredFileCount: extracted.fileCount,
                    message: manifestValid
                        ? `Restore drill extracted ${String(extracted.fileCount)} files into an isolated directory; the live volume was not touched`
                        : 'The restored archive does not match the recorded backup manifest',
                }
            } finally {
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await rm(workDir, {
                            recursive: true,
                            force: true,
                        }).catch(() => undefined)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: () => undefined,
                }).pipe(Effect.catch(() => Effect.void))
            }
        })
    }

    drill(
        input: VolumeBackupArtifactRef
    ): ReturnType<RuntimeVolumeBackupStoreShape['drill']> {
        if (input.destination === 's3') {
            return this.drillS3(input)
        }
        return this.drillLocal(input)
    }

    delete(
        input: VolumeBackupArtifactRef
    ): ReturnType<RuntimeVolumeBackupStoreShape['delete']> {
        if (input.destination === 's3') {
            return Effect.gen(function* () {
                const destination =
                    yield* Effect.serviceOption(BackupDestination)
                if (Option.isNone(destination)) {
                    return yield* Effect.fail(
                        backupPrecondition(
                            'volume_backup_store_unavailable',
                            'The S3-compatible backup destination is not configured',
                            {
                                dependency: 'volume-backup-store',
                                manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                            }
                        )
                    )
                }
                const key = s3Key(input.backupId, input.compression)
                yield* (destination.value as BackupDestinationShape)
                    .delete(key)
                    .pipe(
                        Effect.mapError(() =>
                            backupUnavailable(
                                'volume_backup_store_unavailable',
                                'The S3-compatible backup destination is unavailable',
                                {
                                    dependency: 'volume-backup-store',
                                    manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                                }
                            )
                        ),
                        Effect.asVoid
                    )
            })
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const baseDir = await this.requireLocalBaseDir()
                const file = localFilePath(
                    baseDir,
                    input.backupId,
                    input.compression
                )
                try {
                    await rm(file, { force: true })
                } catch (cause) {
                    if (
                        typeof cause === 'object' &&
                        cause !== null &&
                        'code' in cause &&
                        (cause as { code?: unknown }).code === 'ENOENT'
                    ) {
                        return
                    }
                    throw backupUnavailable(
                        'volume_backup_store_unavailable',
                        'The backup artifact could not be deleted from the store',
                        {
                            dependency: 'volume-backup-store',
                            manualPath:
                                'Ensure the backup store directory is writable',
                        }
                    )
                }
            },
            catch: (cause) => mapUnknownBackupError(cause),
        })
    }
}

// Helper used by S3 restore/drill; keeps the Effect context of the caller.
function readS3Effect(
    input: VolumeBackupArtifactRef
): Effect.Effect<Buffer, RuntimeAppG03Error> {
    return Effect.gen(function* () {
        const destination = yield* Effect.serviceOption(BackupDestination)
        if (Option.isNone(destination)) {
            return yield* Effect.fail(
                backupPrecondition(
                    'volume_backup_store_unavailable',
                    'The S3-compatible backup destination is not configured',
                    {
                        dependency: 'volume-backup-store',
                        manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                    }
                )
            )
        }
        const key = s3Key(input.backupId, input.compression)
        const bytes = yield* (destination.value as BackupDestinationShape)
            .download(key)
            .pipe(
                Effect.mapError(() =>
                    backupUnavailable(
                        'volume_backup_store_unavailable',
                        'The S3-compatible backup destination is unavailable',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: VOLUME_BACKUP_S3_MANUAL_PATH,
                        }
                    )
                )
            )
        if (bytes === null) {
            return yield* Effect.fail(
                backupPrecondition(
                    'volume_source_unavailable',
                    'The persisted backup artifact is missing from the store',
                    {
                        dependency: 'volume-backup-store',
                        manualPath:
                            'Ensure the persisted backup artifact exists in the configured store',
                    }
                )
            )
        }
        return Buffer.from(bytes)
    })
}

function restoreBytesToTarget(
    bytes: Buffer,
    input: VolumeBackupArtifactRef,
    targetPathRaw: string
): Effect.Effect<VolumeBackupStoreRestoreResult, RuntimeAppG03Error> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            assertChecksum(bytes, input)
            const targetPath = resolve(targetPathRaw)
            const root = parsePath(targetPath).root
            if (targetPath === root) {
                throw backupPrecondition(
                    'volume_source_unavailable',
                    'The restore target path is unsafe',
                    {
                        dependency: 'volume-mount',
                        manualPath: VOLUME_SOURCE_MANUAL_PATH,
                    }
                )
            }
            const targetInfo = await stat(targetPath).catch(() => null)
            if (targetInfo === null || !targetInfo.isDirectory()) {
                throw backupPrecondition(
                    'volume_source_unavailable',
                    'The restore target mount is unavailable',
                    {
                        dependency: 'volume-mount',
                        manualPath: VOLUME_SOURCE_MANUAL_PATH,
                    }
                )
            }
            const staging = await mkdtemp(
                join(dirname(targetPath), '.volume-restore-')
            )
                .then(async (dir) => {
                    await chmod(dir, 0o700)
                    return dir
                })
                .catch(() => null)
            if (staging === null) {
                throw backupPrecondition(
                    'volume_source_unavailable',
                    'The restore target is not writable',
                    {
                        dependency: 'volume-mount',
                        manualPath: VOLUME_SOURCE_MANUAL_PATH,
                    }
                )
            }
            try {
                const extracted = await extractArchive(
                    bytes,
                    input.compression,
                    staging
                )
                if (!extracted.ok) {
                    throw backupPrecondition(
                        'volume_source_unavailable',
                        'The backup artifact could not be extracted',
                        {
                            dependency: 'volume-backup-store',
                            manualPath: VOLUME_SOURCE_MANUAL_PATH,
                        }
                    )
                }
                const existing = await readdir(targetPath)
                for (const entry of existing) {
                    await rm(join(targetPath, entry), {
                        recursive: true,
                        force: true,
                    })
                }
                const stagedEntries = await readdir(staging)
                for (const entry of stagedEntries) {
                    const from = join(staging, entry)
                    const to = join(targetPath, entry)
                    try {
                        await rename(from, to)
                    } catch {
                        await cp(from, to, { recursive: true })
                    }
                }
                return {
                    restoredAt: new Date(),
                    restoredFileCount: extracted.fileCount,
                }
            } finally {
                await rm(staging, { recursive: true, force: true }).catch(
                    () => undefined
                )
            }
        },
        catch: (cause) => mapUnknownBackupError(cause),
    })
}

export type VolumeBackupVolumeState = {
    readonly running: boolean
    readonly mounted: boolean
    readonly deploymentStatus: string | null
}

export type RuntimeVolumeBackupStatePortShape = {
    readonly volumeState: (
        claims: WorkloadAssertionClaims,
        volumeName: string
    ) => Effect.Effect<VolumeBackupVolumeState, RuntimeAppG03Error>
}

export class RuntimeVolumeBackupStatePort extends Context.Service<
    RuntimeVolumeBackupStatePort,
    RuntimeVolumeBackupStatePortShape
>()('runtime/RuntimeVolumeBackupStatePort') {}

const ACTIVE_DEPLOYMENT_STATUSES = new Set([
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
    'success',
])

export class RuntimeVolumeBackupStateLive implements RuntimeVolumeBackupStatePortShape {
    constructor(
        private readonly databaseService?: GlobalDatabaseServiceShape
    ) {}

    volumeState(
        claims: WorkloadAssertionClaims,
        _volumeName: string
    ): ReturnType<RuntimeVolumeBackupStatePortShape['volumeState']> {
        const database = this.databaseService
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                if (database === undefined) {
                    throw backupPrecondition(
                        'volume_state_unavailable',
                        'The deployment state provider is unavailable',
                        {
                            dependency: 'deployment-state',
                            manualPath: VOLUME_STATE_MANUAL_PATH,
                        }
                    )
                }
                const rows = await database.db
                    .select({ status: deployments.status })
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.id, claims.deploymentId),
                            eq(
                                deployments.organizationId,
                                claims.organizationId
                            ),
                            eq(deployments.serviceId, claims.serviceId)
                        )
                    )
                    .limit(1)
                const row = rows[0]
                if (row === undefined) {
                    throw backupPrecondition(
                        'volume_state_unavailable',
                        'The deployment state could not be resolved',
                        {
                            dependency: 'deployment-state',
                            manualPath: VOLUME_STATE_MANUAL_PATH,
                        }
                    )
                }
                const active = ACTIVE_DEPLOYMENT_STATUSES.has(row.status)
                return {
                    running: active,
                    mounted: active,
                    deploymentStatus: row.status,
                }
            },
            catch: (cause) => {
                if (cause instanceof RuntimeAppG03Error) return cause
                return backupPrecondition(
                    'volume_state_unavailable',
                    'The deployment state provider is unavailable',
                    {
                        dependency: 'deployment-state',
                        manualPath: VOLUME_STATE_MANUAL_PATH,
                    }
                )
            },
        })
    }
}
