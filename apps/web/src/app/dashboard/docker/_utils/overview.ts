/**
 * Derivations for the engine landing. Pure: the bands pass contract rows in and
 * render what comes back, so ordering rules are testable without React.
 */

import type { DockerContainer, DockerImage } from '@deployer/contracts-entities'

/** The one list read the landing makes, shared by the prefetch and the view. */
export const DOCKER_OVERVIEW_LIST_INPUT = {
    query: {
        limit: 100,
        offset: 0,
        sortBy: undefined,
        sortDirection: undefined,
        filter: {},
    },
} as const

/** Images the pressure band sums; same window as the list read above. */
export const DOCKER_OVERVIEW_IMAGES_INPUT = {
    query: {
        limit: 100,
        offset: 0,
    },
} as const

export type AttentionTone = 'err' | 'warn'

export interface AttentionRow {
    id: string
    name: string
    status: DockerContainer['status']
    health: DockerContainer['health']
    /** Why the row is here, from a real field. */
    reason: string
    tone: AttentionTone
}

/**
 * Rank = severity, not recency: a dead container outranks a restarting one even
 * when the latter moved more recently.
 */
const ATTENTION_RANK: Record<AttentionTone, number> = { err: 0, warn: 1 }

function attentionReason(
    container: DockerContainer
): { reason: string; tone: AttentionTone } | null {
    if (container.status === 'dead')
        return { reason: 'The engine reports it dead', tone: 'err' }
    if (container.health === 'unhealthy')
        return { reason: 'Failing its health check', tone: 'err' }
    if (
        container.status === 'exited' &&
        container.managedBy === 'deployment_service'
    )
        return { reason: 'A deployment container is down', tone: 'err' }
    if (container.status === 'restarting')
        return { reason: 'Restarting now', tone: 'warn' }
    if (container.restartCount > 0)
        return {
            reason: `Restarted ${String(container.restartCount)}×`,
            tone: 'warn',
        }
    return null
}

/** The ≤`limit` containers that will page someone tonight, worst first. */
export function deriveAttention(
    containers: readonly DockerContainer[],
    limit = 5
): AttentionRow[] {
    return containers
        .map((container) => {
            const found = attentionReason(container)
            return found === null
                ? null
                : {
                      id: container.id,
                      name: container.name,
                      status: container.status,
                      health: container.health,
                      reason: found.reason,
                      tone: found.tone,
                  }
        })
        .filter((row): row is AttentionRow => row !== null)
        .sort(
            (a, b) =>
                ATTENTION_RANK[a.tone] - ATTENTION_RANK[b.tone] ||
                a.name.localeCompare(b.name)
        )
        .slice(0, limit)
}

export interface WorkloadRow {
    id: string
    name: string
    status: DockerContainer['status']
    health: DockerContainer['health']
    cpuPercent: number | null
    memoryPercent: number | null
    restartCount: number
}

/**
 * Top `limit` live containers by CPU, then memory. Nulls sort last and stay
 * null: the band renders `—` with a reason rather than `0 %` (the normalizer
 * does not collect these yet).
 */
export function deriveWorkloads(
    containers: readonly DockerContainer[],
    limit = 5
): WorkloadRow[] {
    const order = (value: number | null): number =>
        value ?? Number.NEGATIVE_INFINITY
    return containers
        .filter(
            (container) =>
                container.status !== 'exited' && container.status !== 'dead'
        )
        .map((container) => ({
            id: container.id,
            name: container.name,
            status: container.status,
            health: container.health,
            cpuPercent: container.cpuPercent,
            memoryPercent: container.memoryPercent,
            restartCount: container.restartCount,
        }))
        .sort(
            (a, b) =>
                order(b.cpuPercent) - order(a.cpuPercent) ||
                order(b.memoryPercent) - order(a.memoryPercent) ||
                a.name.localeCompare(b.name)
        )
        .slice(0, limit)
}

export interface ImagePressure {
    /** Total images the engine reports, not the loaded window. */
    total: number
    loaded: number
    /** Sum of the sizes that are known; a lower bound when `unknownSizes > 0`. */
    knownBytes: number
    unknownSizes: number
    danglingCount: number
    danglingBytes: number
    /** The window is smaller than the inventory: the sum is a lower bound. */
    truncated: boolean
}

/** Untagged images are the only reclaimable set the API can prove without `df`. */
export function summarizeImages(
    images: readonly DockerImage[],
    total = images.length
): ImagePressure {
    let knownBytes = 0
    let unknownSizes = 0
    let danglingCount = 0
    let danglingBytes = 0
    for (const image of images) {
        if (image.sizeBytes === null) {
            unknownSizes += 1
        } else {
            knownBytes += image.sizeBytes
            if (image.tag === null) danglingBytes += image.sizeBytes
        }
        if (image.tag === null) danglingCount += 1
    }
    return {
        total,
        loaded: images.length,
        knownBytes,
        unknownSizes,
        danglingCount,
        danglingBytes,
        truncated: total > images.length,
    }
}
