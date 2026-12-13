import { statfs } from 'node:fs/promises'
import { cpus, release } from 'node:os'

/** The host facts only this node's own OS can report; every field is null when it cannot be read. */
export type HostFacts = {
    kernel: string | null
    cpuModel: string | null
    diskTotalBytes: number | null
}

/**
 * Probe the local host for facts the swarm node record does not carry.
 *
 * Every read is isolated: a failure (or an empty answer) becomes `null` for
 * that field alone, never a fabricated value and never a thrown error, so
 * the caller can mark exactly that field unknown with its own reason.
 */
export async function probeHostFacts(): Promise<HostFacts> {
    let kernel: string | null = null
    try {
        const value = release()
        kernel = value.length > 0 ? value : null
    } catch {
        kernel = null
    }

    let cpuModel: string | null = null
    try {
        const value = cpus()[0]?.model
        cpuModel = value !== undefined && value.length > 0 ? value : null
    } catch {
        cpuModel = null
    }

    let diskTotalBytes: number | null = null
    try {
        const stats = await statfs('/')
        const total = Number(stats.blocks) * Number(stats.bsize)
        diskTotalBytes = Number.isFinite(total) ? total : null
    } catch {
        diskTotalBytes = null
    }

    return { kernel, cpuModel, diskTotalBytes }
}
