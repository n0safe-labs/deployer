import { readFile, readdir, statfs } from 'node:fs/promises'
import {
    arch,
    cpus,
    freemem,
    networkInterfaces,
    platform,
    release,
    totalmem,
    version,
} from 'node:os'

/**
 * Real host facts reader. Every method is a thin stdlib call so a spec can
 * replace the reader with a deterministic fake; the collector isolates each
 * failure to its field instead of inventing a zero or a healthy value.
 */
export type HardwareTelemetryCpuEntry = {
    readonly model?: string | undefined
}

export type HardwareTelemetryNetworkEntry = {
    readonly address: string
    readonly mac?: string | undefined
    readonly internal: boolean
}

export type HardwareTelemetryStatFs = {
    readonly blocks: number | bigint
    readonly bsize: number | bigint
    readonly bavail?: number | bigint | undefined
    readonly bfree?: number | bigint | undefined
}

export type HardwareTelemetryReader = {
    readonly cpus: () => readonly HardwareTelemetryCpuEntry[]
    readonly totalmem: () => number
    readonly freemem: () => number
    readonly platform: () => string
    readonly release: () => string
    readonly arch: () => string
    readonly version: () => string
    readonly networkInterfaces: () => Readonly<
        Record<string, readonly HardwareTelemetryNetworkEntry[] | undefined>
    >
    readonly statfs: (path: string) => Promise<HardwareTelemetryStatFs>
    readonly readFile: (path: string) => Promise<string>
    readonly readdir: (path: string) => Promise<readonly string[]>
}

export function createRealHardwareTelemetryReader(): HardwareTelemetryReader {
    return {
        cpus: () => cpus().map((entry) => ({ model: entry.model })),
        totalmem: () => totalmem(),
        freemem: () => freemem(),
        platform: () => platform(),
        release: () => release(),
        arch: () => arch(),
        version: () => version(),
        networkInterfaces: () => networkInterfaces(),
        statfs: async (path) => {
            const stats = await statfs(path)
            return {
                blocks: stats.blocks,
                bsize: stats.bsize,
                bavail: stats.bavail,
                bfree: stats.bfree,
            }
        },
        readFile: (path) => readFile(path, 'utf8'),
        readdir: (path) => readdir(path),
    }
}
