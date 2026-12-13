/** FEAT-051 — the node's root-filesystem usage, sampled before and after a sweep. */

import { statfs } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import type { DockerCleanupDiskUsage } from '@deployer/runtime-contracts/modules/docker/cleanup'

/**
 * Read the filesystem Docker stores images and volumes on.
 *
 * `statfs` reports reserved blocks too; `bavail` is deliberately used for the
 * free figure, because a policy that promises "free bytes" must describe the
 * bytes a non-root workload can write, not the filesystem's total slack.
 */
async function readRootDisk(): Promise<DockerCleanupDiskUsage | null> {
    try {
        const status = await statfs('/')
        const totalBytes = status.bsize * status.blocks
        const freeBytes = status.bsize * status.bavail
        if (
            !Number.isFinite(totalBytes) ||
            !Number.isFinite(freeBytes) ||
            totalBytes <= 0
        ) {
            return null
        }
        const usedBytes = Math.max(0, totalBytes - freeBytes)
        return {
            totalBytes: Math.floor(totalBytes),
            usedBytes: Math.floor(usedBytes),
            freeBytes: Math.floor(freeBytes),
            usedPercent: Math.min(
                100,
                Math.round((usedBytes / totalBytes) * 10_000) / 100
            ),
        }
    } catch {
        return null
    }
}

export type DockerCleanupDiskShape = {
    /** Null when the host cannot answer; the sweeper then declines scheduled runs. */
    readonly read: () => Effect.Effect<DockerCleanupDiskUsage | null>
}

export class DockerCleanupDisk extends Context.Service<
    DockerCleanupDisk,
    DockerCleanupDiskShape
>()('runtime/DockerCleanupDisk') {
    static readonly live = class DockerCleanupDiskImpl implements DockerCleanupDiskShape {
        read(): Effect.Effect<DockerCleanupDiskUsage | null> {
            return Effect.promise(readRootDisk)
        }
    }
}
