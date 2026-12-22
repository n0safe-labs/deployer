import { statfs } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import {
    STORAGE_STAT_DEPENDENCY,
    STORAGE_STAT_MANUAL_PATH,
    STORAGE_STAT_UNAVAILABLE_REASON,
    STORAGE_STAT_UNREACHABLE_REASON,
} from './runtime-app.storage-stat.rules'

export type VolumeFreeSpaceStatInput = {
    readonly mountPath: string
    readonly volumeName: string
    readonly staleAfterMs: number
}

export type VolumeFreeSpaceStatValue = {
    readonly status: 'ok' | 'unknown'
    readonly totalBytes?: number | null
    readonly freeBytes?: number | null
    readonly inodesTotal?: number | null
    readonly inodesFree?: number | null
    readonly collectedAt: string | null
    readonly reason?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
}

export type VolumeFreeSpaceStatPortShape = {
    readonly stat: (
        input: VolumeFreeSpaceStatInput
    ) => Effect.Effect<VolumeFreeSpaceStatValue, never>
}

export type StatsFsLike = {
    readonly bsize: number
    readonly blocks: number
    readonly bavail: number
    readonly files: number
    readonly ffree: number
}

export type VolumeFreeSpaceStatPortOptions = {
    readonly now?: () => Date
    readonly statfs?: (path: string) => Promise<StatsFsLike>
}

function unavailableValue(reason: string): VolumeFreeSpaceStatValue {
    return {
        status: 'unknown',
        totalBytes: null,
        freeBytes: null,
        inodesTotal: null,
        inodesFree: null,
        collectedAt: null,
        reason,
        dependency: STORAGE_STAT_DEPENDENCY,
        manualPath: STORAGE_STAT_MANUAL_PATH,
    }
}

function unknownReasonFor(error: unknown): string {
    const code =
        typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : ''
    if (
        [
            'ENOENT',
            'ENOTDIR',
            'EACCES',
            'EPERM',
            'EINVAL',
            'ELOOP',
            'ENAMETOOLONG',
        ].includes(code)
    ) {
        return STORAGE_STAT_UNAVAILABLE_REASON
    }
    return STORAGE_STAT_UNREACHABLE_REASON
}

export class VolumeFreeSpaceStatPort extends Context.Service<
    VolumeFreeSpaceStatPort,
    VolumeFreeSpaceStatPortShape
>()('runtime/VolumeFreeSpaceStatPort') {
    static readonly live = class VolumeFreeSpaceStatPortImpl implements VolumeFreeSpaceStatPortShape {
        private readonly now: () => Date
        private readonly statfsImpl: (path: string) => Promise<StatsFsLike>

        constructor(options: VolumeFreeSpaceStatPortOptions = {}) {
            this.now = options.now ?? (() => new Date())
            this.statfsImpl =
                options.statfs ??
                (async (path) => {
                    const stats = await statfs(path)
                    return {
                        bsize: Number(stats.bsize),
                        blocks: Number(stats.blocks),
                        bavail: Number(stats.bavail),
                        files: Number(stats.files),
                        ffree: Number(stats.ffree),
                    }
                })
        }

        stat(
            input: VolumeFreeSpaceStatInput
        ): ReturnType<VolumeFreeSpaceStatPortShape['stat']> {
            return Effect.gen({ self: this }, function* () {
                const path = input.mountPath.trim()
                if (path === '') {
                    return unavailableValue(STORAGE_STAT_UNAVAILABLE_REASON)
                }
                const result = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await this.statfsImpl(path)
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (error) => unknownReasonFor(error),
                }).pipe(
                    Effect.match({
                        onFailure: (reason) => unavailableValue(reason),
                        onSuccess: (stats) => {
                            const values = [
                                stats.bsize,
                                stats.blocks,
                                stats.bavail,
                                stats.files,
                                stats.ffree,
                            ]
                            if (
                                values.some(
                                    (value) =>
                                        !Number.isFinite(value) || value < 0
                                )
                            ) {
                                return unavailableValue(
                                    STORAGE_STAT_UNAVAILABLE_REASON
                                )
                            }
                            const totalBytes = Math.trunc(
                                stats.blocks * stats.bsize
                            )
                            const freeBytes = Math.trunc(
                                stats.bavail * stats.bsize
                            )
                            if (
                                !Number.isSafeInteger(totalBytes) ||
                                !Number.isSafeInteger(freeBytes) ||
                                totalBytes < 0 ||
                                freeBytes < 0
                            ) {
                                return unavailableValue(
                                    STORAGE_STAT_UNAVAILABLE_REASON
                                )
                            }
                            return {
                                status: 'ok' as const,
                                totalBytes,
                                freeBytes,
                                inodesTotal: Math.trunc(stats.files),
                                inodesFree: Math.trunc(stats.ffree),
                                collectedAt: this.now().toISOString(),
                                reason: null,
                                dependency: null,
                                manualPath: null,
                            }
                        },
                    })
                )
                return result
            })
        }
    }
}
