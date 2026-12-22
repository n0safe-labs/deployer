import { randomBytes } from 'node:crypto'

import { Context, Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'

import { PITR_EXTRACT_SCRIPT, safePitrError } from '../../pitr/pitr.rules'

import { PlatformPitrCommandPort } from './platform-pitr-command.port'
import {
    PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
    PLATFORM_PITR_BASE_MANUAL_PATH,
    PLATFORM_PITR_CUTOVER_MANUAL_PATH,
    PLATFORM_PITR_LIST_ARCHIVE_SCRIPT,
    PLATFORM_PITR_WAL_ARCHIVE_PATH,
    parsePlatformPitrArchiveFileListing,
    platformPitrRollbackVolumeName,
    platformPitrScratchVolumeName,
} from './platform-pitr.rules'

import type { PlatformDbConnection } from '../platform-db-backup.rules'
import type {
    PlatformPitrArchiveScanOutcome,
    PlatformPitrCommandResult,
    PlatformPitrCutoverOutcome,
    PlatformPitrScratchOutcome,
} from './platform-pitr.rules'

const COPY_LIVE_TO_BACKUP_SCRIPT =
    'set -e; rm -rf /backup/*; cp -a /live/. /backup/'
const COPY_RECOVERED_TO_LIVE_SCRIPT =
    'set -e; find /var/lib/postgresql/data -mindepth 1 -maxdepth 1 -exec rm -rf {} +; cp -a /recovered/. /var/lib/postgresql/data/'

export type PlatformPitrRecoveryScratchInput = {
    readonly image: string
    readonly archiveVolume: string
    readonly storageKey: string
    readonly checksum: string | null
    readonly targetTime: Date
    readonly connection: PlatformDbConnection
}

export type PlatformPitrCutoverInput = {
    readonly image: string
    readonly scratchVolume: string
    readonly connection: PlatformDbConnection
}

/**
 * Docker adapter: archive inspection, scratch recovery container lifecycle and
 * the confirmed cutover (stop target, keep previous data volume, copy verified
 * scratch data into live volume, restart).
 *
 * All Docker/client failures become typed outcomes; nothing reports success
 * unless the engine operation actually completed.
 */
export type PlatformPitrDockerShape = {
    readonly scanArchive: (input: {
        readonly archiveVolume: string
        readonly image: string
    }) => Effect.Effect<
        PlatformPitrArchiveScanOutcome,
        never,
        DockerEngine | PlatformPitrCommandPort
    >
    readonly readArchiveFile: (input: {
        readonly archiveVolume: string
        readonly image: string
        readonly relativePath: string
    }) => Effect.Effect<
        string | null,
        never,
        DockerEngine | PlatformPitrCommandPort
    >
    readonly prepareRecoveryScratch: (
        input: PlatformPitrRecoveryScratchInput
    ) => Effect.Effect<
        PlatformPitrScratchOutcome,
        never,
        DockerEngine | PlatformPitrCommandPort
    >
    readonly stopRecoveryContainer: (
        containerId: string
    ) => Effect.Effect<void, never, DockerEngine>
    readonly cleanupScratch: (input: {
        readonly scratchVolume: string | null
        readonly recoveryContainerId: string | null
    }) => Effect.Effect<void, never, DockerEngine>
    readonly cutover: (
        input: PlatformPitrCutoverInput
    ) => Effect.Effect<
        PlatformPitrCutoverOutcome,
        never,
        DockerEngine | PlatformPitrCommandPort
    >
}

function safeCause(cause: unknown): string {
    const error = cause instanceof Error ? cause : new Error(String(cause))
    return error.message.trim() === ''
        ? 'the Docker operation failed without a reason'
        : error.message
}

function readRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function readString(value: unknown): string {
    return typeof value === 'string' ? value : ''
}

type ResolvedTarget =
    | {
          readonly ok: true
          readonly containerId: string
          readonly dataVolume: string
      }
    | { readonly ok: false; readonly reason: string }

function containerMatchesConnection(
    info: unknown,
    connection: PlatformDbConnection
): boolean {
    const record = readRecord(info)
    if (record === null) return false
    const names = Array.isArray(record.Names)
        ? record.Names.filter(
              (name): name is string => typeof name === 'string'
          )
        : []
    const normalizedNames = names.map((name) => name.replace(/^\//, ''))
    if (
        normalizedNames.includes(connection.host) ||
        normalizedNames.some(
            (name) =>
                name.includes('global-db') ||
                name.startsWith('deployer-postgres')
        )
    ) {
        return true
    }
    const networkSettings = readRecord(record.NetworkSettings)
    const networks = readRecord(networkSettings?.Networks)
    if (networks === null) return false
    for (const network of Object.values(networks)) {
        const net = readRecord(network)
        if (net === null) continue
        const aliases = Array.isArray(net.Aliases) ? net.Aliases : []
        if (aliases.some((alias) => alias === connection.host)) return true
    }
    return false
}

function targetFromInspect(
    info: unknown,
    connection: PlatformDbConnection
): ResolvedTarget {
    const record = readRecord(info)
    if (record === null) {
        return {
            ok: false,
            reason: `The platform database container '${connection.host}' could not be inspected`,
        }
    }
    const containerId = readString(record.Id)
    if (containerId === '') {
        return {
            ok: false,
            reason: 'The platform database container has no id',
        }
    }
    const mounts = Array.isArray(record.Mounts) ? record.Mounts : []
    const dataMount = mounts
        .map(readRecord)
        .find(
            (mount) =>
                mount !== null &&
                readString(mount.Destination) === '/var/lib/postgresql/data' &&
                readString(mount.Type) === 'volume' &&
                readString(mount.Source) !== ''
        )
    if (dataMount === undefined || dataMount === null) {
        return {
            ok: false,
            reason: 'The platform database container does not mount a named Docker volume at /var/lib/postgresql/data',
        }
    }
    return {
        ok: true,
        containerId,
        dataVolume: readString(dataMount.Source),
    }
}

function resolveTargetContainer(
    docker: DockerEngineShape,
    connection: PlatformDbConnection
): Effect.Effect<ResolvedTarget> {
    return Effect.gen(function* () {
        const direct = yield* docker.containers
            .inspect(connection.host)
            .pipe(Effect.result)
        if (direct._tag === 'Success') {
            return targetFromInspect(direct.success, connection)
        }
        const listed = yield* docker.containers
            .list({ all: true })
            .pipe(Effect.catch(() => Effect.succeed([])))
        const match = listed.find((info) =>
            containerMatchesConnection(info, connection)
        )
        if (match === undefined) {
            return {
                ok: false as const,
                reason: `No Docker container matching the platform database '${connection.host}' on network '${connection.network}' was found`,
            }
        }
        const inspected = yield* docker.containers
            .inspect(match.Id)
            .pipe(Effect.result)
        if (inspected._tag === 'Failure') {
            return {
                ok: false as const,
                reason: `The platform database container '${connection.host}' could not be inspected: ${safeCause(inspected.failure)}`,
            }
        }
        return targetFromInspect(inspected.success, connection)
    }).pipe(
        Effect.catch((cause) =>
            Effect.succeed({
                ok: false as const,
                reason: `The platform database target could not be resolved: ${safeCause(cause)}`,
            })
        )
    )
}

export class PlatformPitrDockerPort extends Context.Service<
    PlatformPitrDockerPort,
    PlatformPitrDockerShape
>()('runtime/PlatformPitrDockerPort') {
    static readonly live = class PlatformPitrDockerImpl implements PlatformPitrDockerShape {
        scanArchive(input: {
            readonly archiveVolume: string
            readonly image: string
        }): Effect.Effect<
            PlatformPitrArchiveScanOutcome,
            never,
            DockerEngine | PlatformPitrCommandPort
        > {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const exists = yield* docker.volumes
                    .inspect(input.archiveVolume)
                    .pipe(
                        Effect.as(true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        ),
                        Effect.catch(() => Effect.succeed(false))
                    )
                if (!exists) {
                    return {
                        ok: false as const,
                        code: 'archive_volume_missing' as const,
                        dependency: 'platform_wal_archive',
                        manualPath: PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
                        reason: `The platform PITR archive volume '${input.archiveVolume}' does not exist on the Docker engine`,
                    }
                }
                const command = yield* PlatformPitrCommandPort
                const listed = yield* command.run({
                    image: input.image,
                    argv: ['sh', '-c', PLATFORM_PITR_LIST_ARCHIVE_SCRIPT],
                    labels: {
                        'deployer.command': 'platform-pitr-archive-scan',
                    },
                    mounts: [
                        {
                            source: input.archiveVolume,
                            target: PLATFORM_PITR_WAL_ARCHIVE_PATH,
                            readOnly: true,
                        },
                    ],
                    networkMode: 'none',
                    namePrefix: 'archive-scan',
                })
                if (listed.exitCode !== 0) {
                    return {
                        ok: false as const,
                        code: 'wal_archive_unavailable' as const,
                        dependency: 'wal_archive',
                        manualPath: PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
                        reason: `The platform PITR archive volume could not be listed: ${listed.output}`,
                    }
                }
                return {
                    ok: true as const,
                    files: parsePlatformPitrArchiveFileListing(listed.output),
                }
            }).pipe(
                Effect.catch((cause) =>
                    Effect.succeed({
                        ok: false as const,
                        code: 'wal_archive_unavailable' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_ARCHIVE_MANUAL_PATH,
                        reason: `The platform PITR archive scan failed: ${safeCause(cause)}`,
                    })
                )
            )
        }

        readArchiveFile(input: {
            readonly archiveVolume: string
            readonly image: string
            readonly relativePath: string
        }): Effect.Effect<
            string | null,
            never,
            DockerEngine | PlatformPitrCommandPort
        > {
            return Effect.gen(function* () {
                const relative = input.relativePath.replace(/^\.?\//, '')
                if (
                    relative === '' ||
                    relative.includes('..') ||
                    relative.startsWith('/')
                ) {
                    return null
                }
                const command = yield* PlatformPitrCommandPort
                const result: PlatformPitrCommandResult = yield* command.run({
                    image: input.image,
                    argv: [
                        'cat',
                        `${PLATFORM_PITR_WAL_ARCHIVE_PATH}/${relative}`,
                    ],
                    labels: {
                        'deployer.command': 'platform-pitr-archive-read',
                    },
                    mounts: [
                        {
                            source: input.archiveVolume,
                            target: PLATFORM_PITR_WAL_ARCHIVE_PATH,
                            readOnly: true,
                        },
                    ],
                    networkMode: 'none',
                    namePrefix: 'archive-read',
                })
                return result.exitCode === 0 ? result.output : null
            }).pipe(Effect.catch(() => Effect.succeed(null)))
        }

        prepareRecoveryScratch(
            input: PlatformPitrRecoveryScratchInput
        ): Effect.Effect<
            PlatformPitrScratchOutcome,
            never,
            DockerEngine | PlatformPitrCommandPort
        > {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const command = yield* PlatformPitrCommandPort
                const token = randomBytes(8).toString('hex')
                const scratchVolume = platformPitrScratchVolumeName(token)
                const password = input.connection.password
                const mountRecovery = (
                    scratch: string,
                    archiveReadOnly: boolean
                ) => [
                    {
                        Type: 'volume' as const,
                        Source: input.archiveVolume,
                        Target: PLATFORM_PITR_WAL_ARCHIVE_PATH,
                        ReadOnly: archiveReadOnly,
                    },
                    {
                        Type: 'volume' as const,
                        Source: scratch,
                        Target: '/var/lib/postgresql/data',
                        ReadOnly: false,
                    },
                ]
                const cleanup = (containerId: string | null) =>
                    Effect.gen(function* () {
                        if (containerId !== null) {
                            yield* docker.containers
                                .remove(containerId)
                                .pipe(Effect.ignore)
                        }
                        yield* docker.volumes
                            .remove(scratchVolume)
                            .pipe(Effect.ignore)
                    })

                const ensured = yield* docker.volumes
                    .ensure(scratchVolume)
                    .pipe(Effect.result)
                if (ensured._tag === 'Failure') {
                    return {
                        ok: false as const,
                        code: 'verification_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The scratch volume '${scratchVolume}' could not be created: ${safeCause(ensured.failure)}`,
                    }
                }

                const extracted = yield* command.run({
                    image: input.image,
                    env: ['PGDATA=/var/lib/postgresql/data'],
                    argv: [
                        'sh',
                        '-c',
                        PITR_EXTRACT_SCRIPT,
                        'platform-pitr-restore',
                        input.storageKey,
                        input.targetTime.toISOString(),
                        input.checksum ?? '',
                    ],
                    labels: {
                        'deployer.command': 'platform-pitr-extract',
                    },
                    mounts: [
                        {
                            source: input.archiveVolume,
                            target: PLATFORM_PITR_WAL_ARCHIVE_PATH,
                            readOnly: true,
                        },
                        {
                            source: scratchVolume,
                            target: '/var/lib/postgresql/data',
                        },
                    ],
                    networkMode: 'none',
                    namePrefix: 'extract',
                })
                if (extracted.exitCode !== 0) {
                    yield* cleanup(null)
                    return {
                        ok: false as const,
                        code: 'base_backup_unavailable' as const,
                        dependency: 'platform_base_backup',
                        manualPath: PLATFORM_PITR_BASE_MANUAL_PATH,
                        reason: `The platform base backup could not be unpacked: ${safePitrError(extracted.output, password)}`,
                    }
                }

                const created = yield* docker.containers
                    .create({
                        Image: input.image,
                        Env: [
                            'PGDATA=/var/lib/postgresql/data',
                            ...(password === ''
                                ? []
                                : [`PGPASSWORD=${password}`]),
                        ],
                        Cmd: ['postgres'],
                        Labels: {
                            'deployer.command': 'platform-pitr-recovery',
                        },
                        Healthcheck: {
                            Test: ['CMD-SHELL', 'pg_isready -h 127.0.0.1'],
                            Interval: 1_000_000_000,
                            Timeout: 5_000_000_000,
                            Retries: 300,
                            StartPeriod: 2_000_000_000,
                        },
                        HostConfig: {
                            AutoRemove: false,
                            NetworkMode: 'none',
                            Mounts: mountRecovery(scratchVolume, true),
                        },
                        Tty: false,
                    })
                    .pipe(Effect.result)
                if (created._tag === 'Failure') {
                    yield* cleanup(null)
                    return {
                        ok: false as const,
                        code: 'verification_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The recovery container could not be created: ${safeCause(created.failure)}`,
                    }
                }
                const recoveryContainerId = created.success.id
                const ready = yield* Effect.gen(function* () {
                    yield* docker.containers.start(recoveryContainerId)
                    return yield* docker.containers.waitForHealth(
                        recoveryContainerId,
                        { maxRetries: 300, retryIntervalMs: 2000 }
                    )
                }).pipe(Effect.result)
                if (ready._tag === 'Failure' || !ready.success) {
                    yield* cleanup(recoveryContainerId)
                    return {
                        ok: false as const,
                        code: 'verification_failed' as const,
                        dependency: null,
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason:
                            ready._tag === 'Failure'
                                ? `The recovery container could not start: ${safePitrError(safeCause(ready.failure), password)}`
                                : 'The recovered platform database never became ready (pg_isready timed out)',
                    }
                }
                return {
                    ok: true as const,
                    scratchVolume,
                    recoveryContainerId,
                }
            }).pipe(
                Effect.catch((cause) =>
                    Effect.succeed({
                        ok: false as const,
                        code: 'verification_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The scratch recovery failed: ${safeCause(cause)}`,
                    })
                )
            )
        }

        stopRecoveryContainer(
            containerId: string
        ): Effect.Effect<void, never, DockerEngine> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                yield* docker.containers.remove(containerId).pipe(Effect.ignore)
            }).pipe(Effect.ignore)
        }

        cleanupScratch(input: {
            readonly scratchVolume: string | null
            readonly recoveryContainerId: string | null
        }): Effect.Effect<void, never, DockerEngine> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                if (input.recoveryContainerId !== null) {
                    yield* docker.containers
                        .remove(input.recoveryContainerId)
                        .pipe(Effect.ignore)
                }
                if (input.scratchVolume !== null) {
                    yield* docker.volumes
                        .remove(input.scratchVolume)
                        .pipe(Effect.ignore)
                }
            }).pipe(Effect.ignore)
        }

        cutover(
            input: PlatformPitrCutoverInput
        ): Effect.Effect<
            PlatformPitrCutoverOutcome,
            never,
            DockerEngine | PlatformPitrCommandPort
        > {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const command = yield* PlatformPitrCommandPort
                const target = yield* resolveTargetContainer(
                    docker,
                    input.connection
                )
                if (!target.ok) {
                    return {
                        ok: false as const,
                        code: 'cutover_target_unavailable' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: target.reason,
                    }
                }
                const token = randomBytes(8).toString('hex')
                const backupVolume = platformPitrRollbackVolumeName(token)
                const ensured = yield* docker.volumes
                    .ensure(backupVolume)
                    .pipe(Effect.result)
                if (ensured._tag === 'Failure') {
                    return {
                        ok: false as const,
                        code: 'cutover_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The rollback volume '${backupVolume}' could not be prepared: ${safeCause(ensured.failure)}`,
                    }
                }
                const stopped = yield* docker.containers
                    .stop(target.containerId)
                    .pipe(Effect.result)
                if (stopped._tag === 'Failure') {
                    return {
                        ok: false as const,
                        code: 'cutover_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The platform database container could not be stopped; the live database was not changed: ${safeCause(stopped.failure)}`,
                    }
                }
                const backupCopy = yield* command.run({
                    image: input.image,
                    argv: ['sh', '-c', COPY_LIVE_TO_BACKUP_SCRIPT],
                    labels: {
                        'deployer.command': 'platform-pitr-cutover-backup',
                    },
                    mounts: [
                        {
                            source: target.dataVolume,
                            target: '/live',
                            readOnly: true,
                        },
                        {
                            source: backupVolume,
                            target: '/backup',
                        },
                    ],
                    networkMode: 'none',
                    namePrefix: 'cutover-backup',
                })
                if (backupCopy.exitCode !== 0) {
                    yield* docker.containers
                        .start(target.containerId)
                        .pipe(Effect.ignore)
                    return {
                        ok: false as const,
                        code: 'cutover_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The live platform data volume could not be preserved; the live database was restarted unchanged: ${safePitrError(backupCopy.output, input.connection.password)}`,
                    }
                }
                const restoreCopy = yield* command.run({
                    image: input.image,
                    argv: ['sh', '-c', COPY_RECOVERED_TO_LIVE_SCRIPT],
                    labels: {
                        'deployer.command': 'platform-pitr-cutover-copy',
                    },
                    mounts: [
                        {
                            source: input.scratchVolume,
                            target: '/recovered',
                            readOnly: true,
                        },
                        {
                            source: target.dataVolume,
                            target: '/var/lib/postgresql/data',
                        },
                    ],
                    networkMode: 'none',
                    namePrefix: 'cutover-copy',
                })
                if (restoreCopy.exitCode !== 0) {
                    // Best effort: put the previous data back before restarting.
                    yield* command.run({
                        image: input.image,
                        argv: ['sh', '-c', COPY_RECOVERED_TO_LIVE_SCRIPT],
                        labels: {
                            'deployer.command': 'platform-pitr-cutover-restore',
                        },
                        mounts: [
                            {
                                source: backupVolume,
                                target: '/recovered',
                                readOnly: true,
                            },
                            {
                                source: target.dataVolume,
                                target: '/var/lib/postgresql/data',
                            },
                        ],
                        networkMode: 'none',
                        namePrefix: 'cutover-restore',
                    })
                    yield* docker.containers
                        .start(target.containerId)
                        .pipe(Effect.ignore)
                    return {
                        ok: false as const,
                        code: 'cutover_failed' as const,
                        dependency: null,
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The verified scratch data could not be copied into the live volume; the previous volume was restored: ${safePitrError(restoreCopy.output, input.connection.password)}`,
                    }
                }
                const started = yield* docker.containers
                    .start(target.containerId)
                    .pipe(Effect.result)
                if (started._tag === 'Failure') {
                    return {
                        ok: false as const,
                        code: 'cutover_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The recovered data was written but the platform database container could not be started: ${safeCause(started.failure)}`,
                    }
                }
                return {
                    ok: true as const,
                    recoveredVolume: input.scratchVolume,
                    previousVolume: backupVolume,
                    targetContainerId: target.containerId,
                }
            }).pipe(
                Effect.catch((cause) =>
                    Effect.succeed({
                        ok: false as const,
                        code: 'cutover_failed' as const,
                        dependency: 'docker',
                        manualPath: PLATFORM_PITR_CUTOVER_MANUAL_PATH,
                        reason: `The platform PITR cutover failed: ${safeCause(cause)}`,
                    })
                )
            )
        }
    }
}
